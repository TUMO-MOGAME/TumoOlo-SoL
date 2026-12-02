// Server-only: serves /stats. The RPC URL (it may carry an API key) never leaves the server.
//
// A cold count needs ~300 RPC calls, which on Vercel (shared IPs, public devnet's rate limit, a per-invocation time
// limit, no shared memory between invocations) may never finish. So the answer never waits on devnet:
// 1. this instance's own live numbers, if it has any newer than the snapshot;
// 2. otherwise the committed snapshot (src/content/stats-snapshot.json, from scripts/stats-snapshot.mjs), marked stale;
// 3. a 503 only if there is no snapshot and a live count fails.
// A live refresh (only with a keyed history RPC, see LIVE_REFRESH) runs after the response (next/server `after`),
// capped at REFRESH_BUDGET_MS. Its work is cached in layers (lib/stats/compute.ts does the counting), so short
// attempts build on each other:
// - each parsed transaction is cached for good (a confirmed transaction never changes);
// - a market that stopped trading over an hour ago is scanned once and cached for good;
// - open markets are re-scanned at most every 5 minutes; the whole result is cached for 5 minutes.

import "server-only";
import { unstable_cache } from "next/cache";
import snapshotJson from "@/content/stats-snapshot.json";
import { TEAM_ADDRESSES } from "@/content/teamWallets";
import { getMarkets } from "@/lib/chain";
import type { Stats } from "./aggregate";
import { computeStats, createStatsRpc, DeadlineError, fetchTx, scanMarket, toStatsMarkets } from "./compute";
import { createLastGood, createThrottle, RateLimitedError, type Served } from "./fallback";
import { chooseServed, parseSnapshot, type ServedStats } from "./snapshot";

export { AUTHORITY_PDA, SIGNATURE_CAP } from "./compute";

const REFRESH_SECONDS = 300;
/** A live refresh gives up after this long; the snapshot keeps being served meanwhile. */
export const REFRESH_BUDGET_MS = 40_000;
/** After a failed refresh, wait this long before trying again on this instance. */
const RETRY_AFTER_MS = 60_000;

/**
 * A live count is only tried when it can plausibly finish: with a keyed history RPC (STATS_HISTORY_RPC_URL), or when
 * STATS_LIVE_REFRESH=1 forces it. On public devnet alone (2 req/s, shared Vercel IPs) a cold count needs ~300 calls
 * and, measured locally on 2 Dec, 40 s attempts never converge, so the snapshot is served without trying.
 */
const LIVE_REFRESH = Boolean(process.env.STATS_HISTORY_RPC_URL) || process.env.STATS_LIVE_REFRESH === "1";

const SNAPSHOT = parseSnapshot(snapshotJson);
if (!SNAPSHOT) console.error("[stats] the bundled snapshot is missing or malformed");

let deadlineAt = Infinity;
const rpc = createStatsRpc({
  rpcUrl: process.env.SOLANA_RPC_URL,
  historyUrl: process.env.STATS_HISTORY_RPC_URL,
  keyedThrottle: createThrottle(6),
  publicThrottle: createThrottle(2),
  deadline: () => deadlineAt,
});

/** One transaction, parsed. Cached for good; a not-yet-indexed one throws, so it isn't cached. */
const parsedTx = unstable_cache((sig: string) => fetchTx(rpc, sig), ["nearcast-stats-tx-v1"], { revalidate: false });
const scanLiveMarket = unstable_cache((market: string) => scanMarket(rpc, market, false, parsedTx), ["nearcast-stats-live-v1"], { revalidate: REFRESH_SECONDS });
const scanFinalMarket = unstable_cache((market: string) => scanMarket(rpc, market, true, parsedTx), ["nearcast-stats-final-v1"], { revalidate: false });

async function countLive(): Promise<Stats> {
  const { markets, source, nowS } = await getMarkets();
  if (source === "offline") throw new Error("devnet markets unavailable");
  return computeStats({
    rpc,
    markets: toStatsMarkets(markets.filter((m) => !m.example)),
    team: TEAM_ADDRESSES,
    nowS,
    scan: (m, final) => (final ? scanFinalMarket(m.pmMarket) : scanLiveMarket(m.pmMarket)),
  });
}

const cachedStats = unstable_cache(countLive, ["nearcast-stats-v1"], { revalidate: REFRESH_SECONDS, tags: ["stats"] });
const lastGood = createLastGood<Stats>();
let latest: Served<Stats> | null = null;
let inflight: Promise<void> | null = null;
let lastAttempt = 0;

function refresh(): Promise<void> {
  inflight ??= (async () => {
    lastAttempt = Date.now();
    deadlineAt = lastAttempt + REFRESH_BUDGET_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new DeadlineError()), REFRESH_BUDGET_MS + 1_000);
    });
    try {
      latest = await Promise.race([
        lastGood.serve(async () => {
          try {
            return await cachedStats();
          } catch (e) {
            const message = e instanceof Error ? e.message : "unknown error";
            console.error("[stats] refresh failed:", message);
            // chain.ts reports a 429 as a plain error; name it so the page can say "rate limited".
            throw /\b429\b/.test(message) && !(e instanceof RateLimitedError) ? new RateLimitedError("getProgramAccounts") : e;
          }
        }),
        budget,
      ]);
    } catch {
      console.error("[stats] refresh ran out of time; serving what we have");
      latest = { value: lastGood.last, stale: lastGood.last !== null, error: "unavailable" };
    } finally {
      clearTimeout(timer);
      deadlineAt = Infinity;
      inflight = null;
    }
  })();
  return inflight;
}

function needsRefresh(now: number): boolean {
  if (!LIVE_REFRESH || inflight) return false;
  const fresh = latest?.value && !latest.stale && now - latest.value.computedAt < REFRESH_SECONDS * 1000;
  return !fresh && now - lastAttempt >= RETRY_AFTER_MS;
}

/**
 * The stats to serve now. Starts a capped live refresh when one is due and hands it to `background` (the route
 * passes `after`), so the response doesn't wait for devnet. Only with no snapshot and no live numbers does it wait,
 * at most REFRESH_BUDGET_MS.
 */
export async function getStats(background: (task: () => Promise<void>) => void): Promise<ServedStats> {
  const snapshot = SNAPSHOT;
  // With no snapshot and live counting off, still try once per RETRY_AFTER_MS rather than answer 503 forever.
  if (needsRefresh(Date.now()) || (!snapshot && !latest?.value && !inflight && Date.now() - lastAttempt >= RETRY_AFTER_MS)) {
    const task = refresh();
    if (!snapshot && !latest?.value) await task;
    else background(() => task);
  }
  return chooseServed(latest, snapshot);
}
