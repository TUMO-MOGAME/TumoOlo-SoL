// Server-only: reads /stats from devnet. The RPC URL (it may carry an API key) never leaves the server.
//
// Rate limits (OrbitFlare free tier: 10 req/s): every call goes through one throttle (6 req/s on
// SOLANA_RPC_URL, 2 req/s on the stricter public devnet fallback) with back-off on 429,
// and the work is cached in layers so a refresh only reads what is new:
// - each transaction, once parsed, is cached for good (a confirmed transaction never changes);
// - a market that stopped trading over an hour ago is scanned once and cached for good (pm-AMM refuses swaps after end_ts);
// - open markets are re-scanned at most every 5 minutes, newest signatures first, capped at SIGNATURE_CAP;
// - the whole result is cached for 5 minutes, and when a refresh fails the last good numbers are served, marked stale.

import "server-only";
import { unstable_cache } from "next/cache";
import { TEAM_ADDRESSES } from "@/content/teamWallets";
import { getMarkets } from "@/lib/chain";
import { MUSDC_MINT } from "@/lib/trade/constants";
import { aggregate, type MarketScan, type Stats, type StatsMarket } from "./aggregate";
import { createLastGood, createThrottle, mapPool, RateLimitedError, withRetry, type Served } from "./fallback";
import { parseTx, type RawTx, type TxSummary } from "./parse";

/** Our resolver's authority PDA: the pm-AMM creator of every Nearcast market, so it receives the creator fee. */
export const AUTHORITY_PDA = "DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj";
/** Newest signatures read per market. */
export const SIGNATURE_CAP = 300;
const REFRESH_SECONDS = 300;
/** A market is final this long after end_ts (no swap can land after end_ts). */
const FINAL_AFTER_S = 3600;

const PUBLIC_DEVNET = "https://api.devnet.solana.com";
const keyedThrottle = createThrottle(6);
const publicThrottle = createThrottle(2);
const MARKET_CONCURRENCY = 4;
const TX_CONCURRENCY = 3;

// OrbitFlare's free devnet node keeps no transaction history ("Transaction history is not available from this node"),
// so history reads go to public devnet (or STATS_HISTORY_RPC_URL) at the public rate; everything else uses SOLANA_RPC_URL.
const HISTORY_METHODS = new Set(["getSignaturesForAddress", "getTransaction"]);

function route(method: string): { url: string; keyed: boolean } {
  const history = HISTORY_METHODS.has(method);
  const keyedUrl = history ? process.env.STATS_HISTORY_RPC_URL : process.env.SOLANA_RPC_URL;
  const url = keyedUrl || PUBLIC_DEVNET;
  if (/mainnet/i.test(url)) throw new Error("Refusing a mainnet RPC endpoint");
  return { url, keyed: Boolean(keyedUrl) };
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const { url, keyed } = route(method);
  return withRetry(async () => {
    await (keyed ? keyedThrottle : publicThrottle)();
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    // Never put the URL in an error: it may carry an API key.
    if (res.status === 429) throw new RateLimitedError(method);
    if (!res.ok) throw new Error(`RPC ${method} failed with HTTP ${res.status}`);
    const body = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
    if (body.error?.code === 429 || /rate limit|too many/i.test(body.error?.message ?? "")) throw new RateLimitedError(method);
    if (body.error) throw new Error(`RPC ${method} error: ${body.error.message ?? "unknown"}`);
    return body.result as T;
  }, { tries: 4, baseMs: 2000 });
}

class NotYetAvailable extends Error {}

/** One transaction, parsed. Cached for good: confirmed transactions don't change. */
const parsedTx = unstable_cache(
  async (sig: string): Promise<TxSummary> => {
    const raw = await rpc<RawTx | null>("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
    if (!raw) throw new NotYetAvailable(sig); // not indexed yet: don't cache, try again next time
    return parseTx(raw, AUTHORITY_PDA);
  },
  ["nearcast-stats-tx-v1"],
  { revalidate: false },
);

async function scanMarket(market: string, strict: boolean): Promise<MarketScan> {
  const sigs = await rpc<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [market, { limit: SIGNATURE_CAP, commitment: "confirmed" }]);
  const ok = sigs.filter((s) => s.err === null); // failed transactions never count
  const parsed = await mapPool(ok, TX_CONCURRENCY, async (s) => {
    try {
      return await parsedTx(s.signature);
    } catch (e) {
      if (strict || !(e instanceof NotYetAvailable)) throw e;
      return null;
    }
  });
  const txs = parsed.filter((t): t is TxSummary => t !== null);
  return { market, signatures: sigs.length, capped: sigs.length >= SIGNATURE_CAP, txs };
}

/** Markets that can still trade: re-scanned at most every 5 minutes. */
const scanLiveMarket = unstable_cache((market: string) => scanMarket(market, false), ["nearcast-stats-live-v1"], { revalidate: REFRESH_SECONDS });
/** Markets past end_ts + 1 h: their trades are final, so scan once. */
const scanFinalMarket = unstable_cache((market: string) => scanMarket(market, true), ["nearcast-stats-final-v1"], { revalidate: false });

async function authorityFees(): Promise<number> {
  const res = await rpc<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>(
    "getTokenAccountsByOwner",
    [AUTHORITY_PDA, { mint: MUSDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }],
  );
  return res.value.reduce((t, a) => t + Number(a.account.data.parsed.info.tokenAmount.amount), 0);
}

async function computeStats(): Promise<Stats> {
  const { markets, source, nowS } = await getMarkets();
  if (source === "offline") throw new Error("devnet markets unavailable");
  const live = markets.filter((m) => !m.example);
  const statsMarkets: StatsMarket[] = live.map((m) => ({
    pmMarket: m.rule.pmMarket,
    city: m.rule.city,
    latE2: m.rule.latE2,
    lonE2: m.rule.lonE2,
    status: m.rule.status,
    endTs: m.rule.endTs,
    name: m.pm?.name ?? null,
  }));
  // A few markets at a time; the shared throttle keeps the request rate under the limit, and the first error that
  // survives the retries stops the run (each market finished so far stays cached, so the next run resumes).
  const scans = await mapPool(statsMarkets, MARKET_CONCURRENCY, (m) =>
    nowS > m.endTs + FINAL_AFTER_S ? scanFinalMarket(m.pmMarket) : scanLiveMarket(m.pmMarket),
  );
  const feesMicro = await authorityFees();
  return aggregate({ markets: statsMarkets, scans, feesMicro, team: TEAM_ADDRESSES, nowS, computedAt: Date.now(), cap: SIGNATURE_CAP });
}

const cachedStats = unstable_cache(computeStats, ["nearcast-stats-v1"], { revalidate: REFRESH_SECONDS, tags: ["stats"] });
const lastGood = createLastGood<Stats>();

/** The stats, or the last good ones (stale) when devnet is rate-limiting or down. */
export function getStats(): Promise<Served<Stats>> {
  return lastGood.serve(async () => {
    try {
      return await cachedStats();
    } catch (e) {
      const message = e instanceof Error ? e.message : "unknown error";
      console.error("[stats] refresh failed:", message);
      // chain.ts reports a 429 as a plain error; name it so the page can say "rate limited".
      throw /\b429\b/.test(message) && !(e instanceof RateLimitedError) ? new RateLimitedError("getProgramAccounts") : e;
    }
  });
}
