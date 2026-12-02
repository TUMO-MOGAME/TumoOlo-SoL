"use client";

// One wallet session for the whole app (header pill, trade panel, positions), as a tiny external store: no React
// context, so the layout needs no provider. Three ways in:
//   1. wallet-standard extensions (Phantom, Solflare, Backpack…): they sign in their own window.
//   2. a burner: "Test wallet on this device, test money only". A keypair kept in localStorage, funded by the faucet.
//   3. (slot) Phantom's embedded wallet (@phantom/react-sdk, Google/Apple login). It needs an appId from Phantom
//      Portal, which we don't have yet. When it lands, add an `embedded` kind next to `standard` with the same
//      `signTransaction` contract; nothing else in the app changes.
// The user ALWAYS signs: extensions prompt them, and the burner key never leaves their browser. The voice agent can
// only prefill a ticket (see lib/tradeTicket.ts), never call sign().
// Heavy code (@solana/web3.js) is only imported when a transaction is signed.

import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { Transaction } from "@solana/web3.js";
import { base58Encode } from "../base58.ts";
import { MIN_SOL_LAMPORTS } from "../trade/constants.ts";
import { BURNER_STORAGE_KEY, decodeBurner, encodeBurner } from "./burnerFormat.ts";
import { requestTestMoney } from "./faucet.ts";
import { fetchWalletBalances, tryAirdrop } from "./rpcLite.ts";

export const SESSION_KEY = "nearcast:wallet:v1";
const DEVNET_CHAIN = "solana:devnet";
const SIGN_FEATURE = "solana:signTransaction";

export type WalletKind = "standard" | "burner";
export type FundingState =
  | { status: "idle" }
  | { status: "requesting" }
  | { status: "funded"; usdc: number; sol: number }
  | { status: "rateLimited"; retryAfterS?: number }
  | { status: "failed" };

export type DetectedWallet = { name: string; icon: string };

export type WalletState = {
  status: "idle" | "connecting" | "ready" | "error";
  kind: WalletKind | null;
  address: string | null;
  walletName: string | null;
  sol: bigint | null;
  usdc: bigint | null;
  /** True when the wallet can't pay network fees yet (no devnet SOL). */
  needsSol: boolean;
  funding: FundingState;
  error: "rejected" | "noDevnet" | "failed" | null;
  detected: DetectedWallet[];
};

const initial: WalletState = {
  status: "idle",
  kind: null,
  address: null,
  walletName: null,
  sol: null,
  usdc: null,
  needsSol: false,
  funding: { status: "idle" },
  error: null,
  detected: [],
};

let state: WalletState = initial;
const listeners = new Set<() => void>();
let standardWallet: Wallet | null = null;
let standardAccount: WalletAccount | null = null;
let burnerSecret: Uint8Array | null = null;
let started = false;

function set(patch: Partial<WalletState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getSnapshot = () => state;
export const getServerSnapshot = () => initial;

// ---- storage (every access guarded: private windows and blocked storage throw) ----

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the session just won't survive a reload.
  }
}

// ---- wallet-standard discovery ----

type ConnectFeature = { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }> };
type DisconnectFeature = { disconnect(): Promise<void> };
type SignFeature = { signTransaction(...inputs: { account: WalletAccount; transaction: Uint8Array; chain?: string }[]): Promise<{ signedTransaction: Uint8Array }[]> };
type EventsFeature = { on(event: "change", cb: (p: { accounts?: readonly WalletAccount[] }) => void): () => void };

const feature = <T>(w: Wallet, name: string) => (w.features as Record<string, unknown>)[name] as T | undefined;

/** Solana wallets that can sign a transaction for devnet. */
function usable(w: Wallet): boolean {
  return Boolean(feature(w, "standard:connect") && feature(w, SIGN_FEATURE)) && w.chains.some((c) => c === DEVNET_CHAIN || c.startsWith("solana:"));
}

function detectedWallets(): Wallet[] {
  return getWallets()
    .get()
    .filter(usable);
}

function refreshDetected() {
  set({ detected: detectedWallets().map((w) => ({ name: w.name, icon: w.icon })) });
}

/** Starts discovery and restores a saved session. Safe to call many times. */
export function startWallets() {
  if (started || typeof window === "undefined") return;
  started = true;
  const api = getWallets();
  refreshDetected();
  api.on("register", () => {
    refreshDetected();
    void restore();
  });
  api.on("unregister", refreshDetected);
  void restore();
}

let restoring = false;
async function restore() {
  if (state.address || restoring) return;
  const saved = read(SESSION_KEY);
  if (!saved) return;
  let session: { kind?: string; name?: string } = {};
  try {
    session = JSON.parse(saved);
  } catch {
    return;
  }
  restoring = true;
  try {
    if (session.kind === "burner") {
      const b = decodeBurner(read(BURNER_STORAGE_KEY));
      if (b) await adoptBurner(b.secretKey, false);
    } else if (session.kind === "standard" && session.name) {
      const w = detectedWallets().find((x) => x.name === session.name);
      if (w) await connectStandard(w.name, true);
    }
  } finally {
    restoring = false;
  }
}

// ---- connect / disconnect ----

export async function connectStandard(name: string, silent = false): Promise<void> {
  const w = detectedWallets().find((x) => x.name === name);
  if (!w) return;
  set({ status: "connecting", error: null });
  try {
    const { accounts } = await feature<ConnectFeature>(w, "standard:connect")!.connect(silent ? { silent: true } : undefined);
    const account = accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) ?? accounts[0];
    if (!account) {
      set({ status: silent ? "idle" : "error", error: silent ? null : "rejected" });
      return;
    }
    standardWallet = w;
    standardAccount = account;
    burnerSecret = null;
    feature<EventsFeature>(w, "standard:events")?.on("change", ({ accounts: next }) => {
      if (standardWallet !== w || !next) return;
      const a = next[0];
      if (!a) return void disconnect();
      standardAccount = a;
      set({ address: a.address });
      void refreshBalances();
    });
    write(SESSION_KEY, JSON.stringify({ kind: "standard", name: w.name }));
    set({ status: "ready", kind: "standard", address: account.address, walletName: w.name, funding: { status: "idle" }, error: null });
    await refreshBalances();
  } catch {
    set({ status: silent ? "idle" : "error", error: silent ? null : "rejected" });
  }
}

/** Uses (or creates) this device's test wallet, and funds it from the faucet when it's new or empty. */
export async function startBurner(): Promise<void> {
  set({ status: "connecting", error: null });
  const saved = decodeBurner(read(BURNER_STORAGE_KEY));
  if (saved) return adoptBurner(saved.secretKey, true);
  const { Keypair } = await import("@solana/web3.js");
  const kp = Keypair.generate();
  write(BURNER_STORAGE_KEY, encodeBurner(kp.secretKey, Date.now()));
  return adoptBurner(kp.secretKey, true);
}

async function adoptBurner(secret: Uint8Array, autoFund: boolean) {
  burnerSecret = secret;
  standardWallet = null;
  standardAccount = null;
  // Solana's 64-byte secret key ends with the 32-byte public key, so no crypto is needed to show the address.
  const address = base58Encode(secret.subarray(32));
  write(SESSION_KEY, JSON.stringify({ kind: "burner" }));
  set({ status: "ready", kind: "burner", address, walletName: null, funding: { status: "idle" }, error: null });
  await refreshBalances();
  if (autoFund && (state.usdc ?? BigInt(0)) < BigInt(10_000_000)) await getTestMoney();
}

export async function disconnect(): Promise<void> {
  const w = standardWallet;
  standardWallet = null;
  standardAccount = null;
  burnerSecret = null;
  write(SESSION_KEY, null);
  set({ ...initial, detected: state.detected });
  try {
    if (w) await feature<DisconnectFeature>(w, "standard:disconnect")?.disconnect();
  } catch {
    // The wallet may already be gone.
  }
}

/** Deletes this device's test wallet (its test money is lost). */
export async function forgetBurner(): Promise<void> {
  write(BURNER_STORAGE_KEY, null);
  await disconnect();
}

// ---- balances and test money ----

export async function refreshBalances(): Promise<void> {
  const address = state.address;
  if (!address) return;
  try {
    const b = await fetchWalletBalances(address);
    if (state.address !== address) return;
    set({ sol: b.sol, usdc: b.usdc, needsSol: b.sol < BigInt(MIN_SOL_LAMPORTS) });
  } catch {
    // Keep the last known balances; the next refresh will try again.
  }
}

/**
 * Asks the pm-AMM faucet for 1,000 test mUSDC (and a little devnet SOL, which it adds only when its own reserve
 * allows). If the wallet still has no SOL, tries a devnet airdrop too (public devnet has closed it, so this is a
 * best effort); the UI then explains how to get SOL.
 */
export async function getTestMoney(): Promise<void> {
  const address = state.address;
  if (!address) return;
  set({ funding: { status: "requesting" } });
  const r = await requestTestMoney(address);
  if (r.ok) set({ funding: { status: "funded", usdc: r.usdc, sol: r.sol } });
  else if (r.reason === "rateLimited") set({ funding: { status: "rateLimited", retryAfterS: r.retryAfterS } });
  else set({ funding: { status: "failed" } });
  // The faucet confirms before answering; give the RPC a moment to catch up.
  await new Promise((res) => setTimeout(res, 1_500));
  await refreshBalances();
  // Test wallets with no SOL for fees: ask Nearcast's sponsor (0.01 devnet SOL, once per wallet).
  if (state.address === address && state.needsSol && state.kind === "burner") {
    try {
      const res = await fetch("/api/burner/fund", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: address }),
      });
      if (res.ok) {
        await new Promise((r) => setTimeout(r, 1_500));
        await refreshBalances();
      }
    } catch {
      // Fall through to the airdrop attempt and the "get SOL" help text.
    }
  }
  if (state.address === address && state.needsSol) {
    if (await tryAirdrop(address, 20_000_000)) {
      await new Promise((res) => setTimeout(res, 3_000));
      await refreshBalances();
    }
  }
}

// ---- signing (always the user's own wallet) ----

export class SignRejected extends Error {
  name = "SignRejected";
}

/** Signs a legacy transaction with the connected wallet and returns the wire bytes. */
export async function signTransaction(tx: Transaction): Promise<Uint8Array> {
  if (burnerSecret) {
    const { Keypair } = await import("@solana/web3.js");
    tx.sign(Keypair.fromSecretKey(burnerSecret));
    return tx.serialize();
  }
  if (standardWallet && standardAccount) {
    const sign = feature<SignFeature>(standardWallet, SIGN_FEATURE);
    if (!sign) throw new Error("This wallet can't sign Solana transactions");
    const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    try {
      const [out] = await sign.signTransaction({ account: standardAccount, transaction: bytes, chain: DEVNET_CHAIN });
      return out.signedTransaction;
    } catch (e) {
      throw new SignRejected(e instanceof Error ? e.message : "rejected");
    }
  }
  throw new Error("No wallet connected");
}
