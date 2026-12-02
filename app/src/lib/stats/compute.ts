// The /stats counting pipeline, free of Next.js: the API route (lib/stats/load.ts, which adds caching) and the
// snapshot script (scripts/stats-snapshot.mjs) both run THIS code, so there is one way to count.
//
// Rate limits: every call goes through a throttle (6 req/s on a keyed RPC, 2 req/s on public devnet) with back-off on
// 429. OrbitFlare's free devnet node keeps no transaction history ("Transaction history is not available from this
// node"), so history reads go to public devnet (or a keyed history RPC) and everything else to the main RPC.

import type { Rpc } from "../chainRead.ts";
import type { PmMarket, Rule } from "../decode.ts";
import { MUSDC_MINT } from "../trade/constants.ts";
import { aggregate, type MarketScan, type Stats, type StatsMarket } from "./aggregate.ts";
import { createThrottle, mapPool, RateLimitedError, withRetry } from "./fallback.ts";
import { parseTx, type RawTx, type TxSummary } from "./parse.ts";

/** Our resolver's authority PDA: the pm-AMM creator of every Nearcast market, so it receives the creator fee. */
export const AUTHORITY_PDA = "DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj";
/** Newest signatures read per market. */
export const SIGNATURE_CAP = 300;
/** A market is final this long after end_ts (no swap can land after end_ts). */
export const FINAL_AFTER_S = 3600;
export const PUBLIC_DEVNET = "https://api.devnet.solana.com";
const MARKET_CONCURRENCY = 4;
const TX_CONCURRENCY = 3;

const HISTORY_METHODS = new Set(["getSignaturesForAddress", "getTransaction"]);

/** Thrown when a refresh runs out of its time budget; the caller keeps serving what it has. */
export class DeadlineError extends Error {
  constructor() {
    super("stats refresh ran out of time");
    this.name = "DeadlineError";
  }
}

export class NotYetAvailable extends Error {}

/**
 * A throttled, retrying JSON-RPC caller for /stats. `rpcUrl` / `historyUrl` come from the caller's env (they may
 * carry an API key, so they never appear in an error). `deadline()` (ms since epoch) stops new calls once passed.
 */
export function createStatsRpc(opts: {
  rpcUrl?: string;
  historyUrl?: string;
  keyedThrottle?: () => Promise<void>;
  publicThrottle?: () => Promise<void>;
  deadline?: () => number;
  /** Back-off on 429. The offline snapshot script waits longer than the API route can. */
  retry?: { tries: number; baseMs: number };
  /** Also back off and retry on timeouts and dropped connections (the offline script; the API route has a deadline). */
  retryNetworkErrors?: boolean;
}): Rpc {
  const keyedThrottle = opts.keyedThrottle ?? createThrottle(6);
  const publicThrottle = opts.publicThrottle ?? createThrottle(2);
  const deadline = opts.deadline ?? (() => Infinity);
  const route = (method: string) => {
    const keyedUrl = HISTORY_METHODS.has(method) ? opts.historyUrl : opts.rpcUrl;
    const url = keyedUrl || PUBLIC_DEVNET;
    // Devnet only: pm-AMM mainnet shares the program id and holds real money.
    if (/mainnet/i.test(url)) throw new Error("Refusing a mainnet RPC endpoint");
    return { url, keyed: Boolean(keyedUrl) };
  };
  return async <T>(method: string, params: unknown[]): Promise<T> => {
    const { url, keyed } = route(method);
    return withRetry(async () => {
      await (keyed ? keyedThrottle : publicThrottle)();
      const left = deadline() - Date.now();
      if (left <= 0) throw new DeadlineError();
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          cache: "no-store",
          signal: AbortSignal.timeout(Math.min(15_000, left)),
        });
      } catch (e) {
        if (opts.retryNetworkErrors) throw new RateLimitedError(method);
        throw e;
      }
      // Never put the URL in an error: it may carry an API key.
      if (res.status === 429) throw new RateLimitedError(method);
      if (!res.ok) throw new Error(`RPC ${method} failed with HTTP ${res.status}`);
      const body = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
      if (body.error?.code === 429 || /rate limit|too many/i.test(body.error?.message ?? "")) throw new RateLimitedError(method);
      if (body.error) throw new Error(`RPC ${method} error: ${body.error.message ?? "unknown"}`);
      return body.result as T;
    }, opts.retry ?? { tries: 4, baseMs: 2000 });
  };
}

/** One transaction, parsed. Throws NotYetAvailable while the node hasn't indexed it. */
export async function fetchTx(rpc: Rpc, sig: string): Promise<TxSummary> {
  const raw = await rpc<RawTx | null>("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  if (!raw) throw new NotYetAvailable(sig);
  return parseTx(raw, AUTHORITY_PDA);
}

/** A market's newest SIGNATURE_CAP signatures, each successful one parsed. `strict` fails on a not-yet-indexed tx. */
export async function scanMarket(rpc: Rpc, market: string, strict: boolean, getTx: (sig: string) => Promise<TxSummary> = (s) => fetchTx(rpc, s)): Promise<MarketScan> {
  const sigs = await rpc<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [market, { limit: SIGNATURE_CAP, commitment: "confirmed" }]);
  const ok = sigs.filter((s) => s.err === null); // failed transactions never count
  const parsed = await mapPool(ok, TX_CONCURRENCY, async (s) => {
    try {
      return await getTx(s.signature);
    } catch (e) {
      if (strict || !(e instanceof NotYetAvailable)) throw e;
      return null;
    }
  });
  const txs = parsed.filter((t): t is TxSummary => t !== null);
  return { market, signatures: sigs.length, capped: sigs.length >= SIGNATURE_CAP, txs };
}

/** mUSDC held by the authority PDA (its half of the swap fee). */
export async function authorityFees(rpc: Rpc): Promise<number> {
  const res = await rpc<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>(
    "getTokenAccountsByOwner",
    [AUTHORITY_PDA, { mint: MUSDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }],
  );
  return res.value.reduce((t, a) => t + Number(a.account.data.parsed.info.tokenAmount.amount), 0);
}

export function toStatsMarkets(markets: readonly { rule: Rule; pm: PmMarket | null }[]): StatsMarket[] {
  return markets.map((m) => ({
    pmMarket: m.rule.pmMarket,
    city: m.rule.city,
    latE2: m.rule.latE2,
    lonE2: m.rule.lonE2,
    status: m.rule.status,
    endTs: m.rule.endTs,
    name: m.pm?.name ?? null,
  }));
}

/** True once a market's trades can no longer change. */
export const isFinal = (m: StatsMarket, nowS: number) => nowS > m.endTs + FINAL_AFTER_S;

/**
 * Scans every market (a few at a time; the first error that survives the retries stops the run), reads the fee
 * balance and adds it all up. `scan` lets the server put a cache in front of scanMarket.
 */
export async function computeStats(input: {
  rpc: Rpc;
  markets: readonly StatsMarket[];
  team: ReadonlySet<string>;
  nowS: number;
  scan?: (m: StatsMarket, final: boolean) => Promise<MarketScan>;
}): Promise<Stats> {
  const { rpc, markets, team, nowS } = input;
  const scan = input.scan ?? ((m, final) => scanMarket(rpc, m.pmMarket, final));
  const scans = await mapPool(markets, MARKET_CONCURRENCY, (m) => scan(m, isFinal(m, nowS)));
  const feesMicro = await authorityFees(rpc);
  return aggregate({ markets, scans, feesMicro, team, nowS, computedAt: Date.now(), cap: SIGNATURE_CAP });
}
