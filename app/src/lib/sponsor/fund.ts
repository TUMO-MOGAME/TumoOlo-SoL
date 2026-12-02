// Fee sponsor for test wallets. Public devnet airdrops are closed and the pm-AMM faucet's SOL reserve can run dry,
// so a brand-new burner wallet can't pay network fees. This sends it a small, fixed amount of devnet SOL from a
// dedicated sponsor key (SPONSOR_SECRET_KEY, server-only), once per wallet, rate-limited per IP.
// Pure logic with injected chain calls, so tests cover every refusal without a network.

import type { RateLimiter } from "../agent/rateLimit.ts";

/** What each new test wallet gets: enough for ~3 trades' fees and token-account rent (a first trade costs ~0.003 SOL). */
export const SPONSOR_LAMPORTS = 10_000_000; // 0.01 SOL
/** Wallets that already hold this much SOL don't need sponsoring. */
export const ALREADY_FUNDED_LAMPORTS = 3_000_000;
/** The sponsor stops paying out below this balance, so it always keeps enough for its own fees. */
export const SPONSOR_FLOOR_LAMPORTS = 50_000_000; // 0.05 SOL
export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export type SponsorDeps = {
  genesisHash(): Promise<string>;
  balance(address: string): Promise<number>;
  sponsorAddress(): string;
  transfer(to: string, lamports: number): Promise<string>;
};

export type SponsorResult = { status: number; body: Record<string, string | number>; headers: Record<string, string> };

const NO_STORE = { "cache-control": "no-store" };
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function handleSponsorRequest({
  configured,
  wallet,
  ip,
  secFetchSite,
  limiter,
  funded,
  deps,
}: {
  configured: boolean;
  wallet: unknown;
  ip: string;
  secFetchSite?: string | null;
  limiter: RateLimiter;
  /** Wallets this server instance already sponsored. */
  funded: Set<string>;
  deps: SponsorDeps;
}): Promise<SponsorResult> {
  if (!configured) return { status: 503, body: { error: "not_configured" }, headers: NO_STORE };
  if (secFetchSite && secFetchSite !== "same-origin") return { status: 403, body: { error: "forbidden" }, headers: NO_STORE };
  if (typeof wallet !== "string" || !BASE58.test(wallet)) {
    return { status: 400, body: { error: "bad_wallet" }, headers: NO_STORE };
  }
  if (funded.has(wallet)) return { status: 409, body: { error: "already_sponsored" }, headers: NO_STORE };
  const limit = limiter.take(ip);
  if (!limit.ok) {
    return { status: 429, body: { error: "rate_limited" }, headers: { ...NO_STORE, "retry-after": String(limit.retryAfterS) } };
  }
  try {
    // Devnet only: the same program ids exist on mainnet, where SOL is real money.
    if ((await deps.genesisHash()) !== DEVNET_GENESIS) {
      console.error("[sponsor] refusing: RPC is not devnet");
      return { status: 503, body: { error: "not_devnet" }, headers: NO_STORE };
    }
    if ((await deps.balance(wallet)) >= ALREADY_FUNDED_LAMPORTS) {
      funded.add(wallet);
      return { status: 409, body: { error: "already_has_sol" }, headers: NO_STORE };
    }
    if ((await deps.balance(deps.sponsorAddress())) < SPONSOR_FLOOR_LAMPORTS + SPONSOR_LAMPORTS) {
      console.error("[sponsor] sponsor wallet is below its floor; top it up at faucet.solana.com");
      return { status: 503, body: { error: "sponsor_empty" }, headers: NO_STORE };
    }
    funded.add(wallet); // before sending, so a burst of requests for one wallet pays out once
    const signature = await deps.transfer(wallet, SPONSOR_LAMPORTS);
    return { status: 200, body: { signature, lamports: SPONSOR_LAMPORTS }, headers: NO_STORE };
  } catch (e) {
    funded.delete(wallet);
    console.error(`[sponsor] failed: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`);
    return { status: 502, body: { error: "sponsor_failed" }, headers: NO_STORE };
  }
}

/** Parses SPONSOR_SECRET_KEY: a Solana CLI keypair file's JSON array of 64 numbers. Returns null if absent or malformed. */
export function parseSponsorKey(raw: string | undefined): Uint8Array | null {
  if (!raw) return null;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length !== 64 || !arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return null;
    return Uint8Array.from(arr);
  } catch {
    return null;
  }
}
