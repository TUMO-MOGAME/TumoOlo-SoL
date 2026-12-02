// Builds, quotes and sends pm-AMM trades. Shared by the browser (trade panel) and scripts/e2e-trade.mts, so the
// devnet end-to-end run exercises this exact code. Signing is NOT done here: the caller passes the user's own signer
// (their wallet extension, or the burner keypair that lives only in their browser).

import { Buffer } from "buffer";
import { ComputeBudgetProgram, Connection, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { MUSDC_MINT, PROTOCOL_DAO, REDEEM_COMPUTE_UNITS, SWAP_COMPUTE_UNITS } from "./constants.ts";
import { decodePmMarket, type PmMarket } from "../decode.ts";
import type { Direction } from "./math.ts";
import { ata, claimWinningsIx, noMintOf, redeemPairIx, swapIx, yesMintOf } from "./pmAmmIx.ts";

/** A signer that turns an unsigned legacy transaction into signed wire bytes. */
export type SignFn = (tx: Transaction) => Promise<Uint8Array>;

const B0 = BigInt(0);

/** Idempotent ATA creates for everything a swap touches (no-ops when they already exist). */
function ataIxs(owner: PublicKey, market: PublicKey, creator: PublicKey, payer: PublicKey): TransactionInstruction[] {
  const usdc = new PublicKey(MUSDC_MINT);
  const make = (mint: PublicKey, who: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(payer, ata(mint, who), who, mint);
  const out = [make(usdc, owner), make(yesMintOf(market), owner), make(noMintOf(market), owner), make(usdc, new PublicKey(PROTOCOL_DAO))];
  if (!creator.equals(owner)) out.push(make(usdc, creator));
  return out;
}

/** The full swap transaction: compute budget, idempotent ATAs (paid by `payer`, default the owner), swap. */
export function buildSwapTx(p: { owner: PublicKey; market: PublicKey; creator: PublicKey; direction: Direction; amountIn: bigint; minOutput: bigint; payer?: PublicKey }): Transaction {
  return new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: SWAP_COMPUTE_UNITS }),
    ...ataIxs(p.owner, p.market, p.creator, p.payer ?? p.owner),
    swapIx({ signer: p.owner, market: p.market, creator: p.creator, direction: p.direction, amountIn: p.amountIn, minOutput: p.minOutput }),
  );
}

/** Claim after resolution (ATAs created if missing, as the SDK does). */
export function buildClaimTx(p: { owner: PublicKey; market: PublicKey }): Transaction {
  const usdc = new PublicKey(MUSDC_MINT);
  const make = (mint: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(p.owner, ata(mint, p.owner), p.owner, mint);
  return new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: SWAP_COMPUTE_UNITS }),
    make(yesMintOf(p.market)),
    make(noMintOf(p.market)),
    make(usdc),
    claimWinningsIx({ signer: p.owner, market: p.market }),
  );
}

/** Redeem `amount` YES+NO pairs for `amount` mUSDC (the mUSDC ATA is created if missing, as the SDK does). */
export function buildRedeemPairTx(p: { owner: PublicKey; market: PublicKey; amount: bigint; payer?: PublicKey }): Transaction {
  const usdc = new PublicKey(MUSDC_MINT);
  const payer = p.payer ?? p.owner;
  const make = (mint: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(payer, ata(mint, p.owner), p.owner, mint);
  return new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: REDEEM_COMPUTE_UNITS }),
    make(yesMintOf(p.market)),
    make(noMintOf(p.market)),
    make(usdc),
    redeemPairIx({ signer: p.owner, market: p.market, amount: p.amount }),
  );
}

/**
 * Simulates the exact redeem transaction and returns the mUSDC the owner's account would gain. Throws QuoteError
 * when the program would refuse it, so nothing is sent that is known to fail. `simPayer` as in simulateQuote.
 */
export async function simulateRedeemPair(conn: Connection, p: { owner: PublicKey; market: PublicKey; amount: bigint; simPayer?: PublicKey }): Promise<bigint> {
  const out = ata(new PublicKey(MUSDC_MINT), p.owner);
  const pre = await tokenAmount(conn, out);
  const payer = p.simPayer ?? p.owner;
  const tx = buildRedeemPairTx({ owner: p.owner, market: p.market, amount: p.amount, payer });
  tx.feePayer = payer;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  const sim = await conn.simulateTransaction(tx, undefined, [out]);
  if (sim.value.err) throw new QuoteError(JSON.stringify(sim.value.err), sim.value.logs ?? []);
  const acc = sim.value.accounts?.[0];
  if (!acc) throw new QuoteError("no account in simulation result");
  return tokenAmountFromData(Buffer.from(acc.data[0], "base64")) - pre;
}

/** The token account that receives a swap's output. */
export function outputAccount(owner: PublicKey, market: PublicKey, direction: Direction): PublicKey {
  if (direction === "usdcToYes") return ata(yesMintOf(market), owner);
  if (direction === "usdcToNo") return ata(noMintOf(market), owner);
  return ata(new PublicKey(MUSDC_MINT), owner);
}

/** Reads an SPL token account's amount (u64 at offset 64) from raw account bytes. */
export function tokenAmountFromData(data: Uint8Array): bigint {
  if (data.length < 72) return B0;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

async function tokenAmount(conn: Connection, account: PublicKey): Promise<bigint> {
  const info = await conn.getAccountInfo(account, "confirmed");
  return info ? tokenAmountFromData(info.data) : B0;
}

export class QuoteError extends Error {
  logs: string[];
  constructor(message: string, logs: string[] = []) {
    super(message);
    this.logs = logs;
  }
}

/**
 * The real quote: simulate the exact swap with minOutput 0 and read how much the output token account gains.
 * Unlike the SDK's float maths this includes the accrual that runs before each swap (pm-AMM app's use-swap-quote).
 * The owner must hold the input tokens. Simulation skips signature checks but still charges fees and ATA rent, so a
 * wallet with no SOL yet can pass `simPayer`: any funded system account (we use the market's creator, our SOL-funded
 * authority PDA). That account only pays inside the simulation; nothing is signed or sent.
 */
export type SimQuote = { outRaw: bigint; /** The market as it would be right after the trade (for "price after"). */ marketAfter: PmMarket | null };

export async function simulateQuote(conn: Connection, p: { owner: PublicKey; market: PublicKey; creator: PublicKey; direction: Direction; amountIn: bigint; simPayer?: PublicKey }): Promise<SimQuote> {
  const out = outputAccount(p.owner, p.market, p.direction);
  const pre = await tokenAmount(conn, out);
  const payer = p.simPayer ?? p.owner;
  const tx = buildSwapTx({ owner: p.owner, market: p.market, creator: p.creator, direction: p.direction, amountIn: p.amountIn, minOutput: B0, payer });
  tx.feePayer = payer;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  const sim = await conn.simulateTransaction(tx, undefined, [out, p.market]);
  if (sim.value.err) throw new QuoteError(JSON.stringify(sim.value.err), sim.value.logs ?? []);
  const acc = sim.value.accounts?.[0];
  if (!acc) throw new QuoteError("no account in simulation result");
  const post = tokenAmountFromData(Buffer.from(acc.data[0], "base64"));
  let marketAfter: PmMarket | null = null;
  const m = sim.value.accounts?.[1];
  if (m) {
    try {
      marketAfter = decodePmMarket(p.market.toBase58(), Buffer.from(m.data[0], "base64"));
    } catch {
      marketAfter = null;
    }
  }
  return { outRaw: post - pre, marketAfter };
}

/** Signs with the caller's signer, sends, and waits for "confirmed" by polling (no websocket needed). */
export async function signAndSend(conn: Connection, tx: Transaction, feePayer: PublicKey, sign: SignFn, onSent?: (sig: string) => void): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.feePayer = feePayer;
  tx.recentBlockhash = blockhash;
  const signed = await sign(tx);
  const sig = await conn.sendRawTransaction(signed, { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 });
  onSent?.(sig);
  await confirm(conn, sig, lastValidBlockHeight);
  return sig;
}

export async function confirm(conn: Connection, sig: string, lastValidBlockHeight: number): Promise<void> {
  for (let i = 0; i < 90; i++) {
    const { value } = await conn.getSignatureStatuses([sig]);
    const st = value[0];
    if (st?.err) throw new TxFailed(sig, JSON.stringify(st.err));
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return;
    if (i % 5 === 4 && (await conn.getBlockHeight("confirmed")) > lastValidBlockHeight) throw new TxFailed(sig, "expired");
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new TxFailed(sig, "timeout");
}

export class TxFailed extends Error {
  signature: string;
  constructor(signature: string, why: string) {
    super(`Transaction ${signature} failed: ${why}`);
    this.signature = signature;
  }
}

export type Holdings = { sol: bigint; usdc: bigint; yes: bigint; no: bigint };

/** SOL, mUSDC and this market's YES/NO balances for an owner, in one RPC call. */
export async function readHoldings(conn: Connection, owner: PublicKey, market: PublicKey | null): Promise<Holdings> {
  const keys = [owner, ata(new PublicKey(MUSDC_MINT), owner)];
  if (market) keys.push(ata(yesMintOf(market), owner), ata(noMintOf(market), owner));
  const infos = await conn.getMultipleAccountsInfo(keys, "confirmed");
  const amt = (i: number) => (infos[i] ? tokenAmountFromData(infos[i]!.data) : B0);
  return { sol: BigInt(infos[0]?.lamports ?? 0), usdc: amt(1), yes: market ? amt(2) : B0, no: market ? amt(3) : B0 };
}
