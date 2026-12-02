// The committed /stats snapshot (src/content/stats-snapshot.json, written by scripts/stats-snapshot.mjs) and the
// serve order: this instance's own live numbers if it has any newer than the snapshot, otherwise the snapshot
// (marked stale, with its time), and a 503 only when neither exists. Pure, so tests/stats.test.mjs covers it.

import type { Stats } from "./aggregate.ts";
import type { Served } from "./fallback.ts";

export type StatsSnapshot = {
  source: "snapshot";
  /** When the snapshot was counted (ISO 8601), the same instant as stats.computedAt. */
  computedAt: string;
  stats: Stats;
};

/** What /api/stats returns. `source` says where `value` came from. */
export type ServedStats = Served<Stats> & { source: "live" | "snapshot" | null };

export function makeSnapshot(stats: Stats): StatsSnapshot {
  return { source: "snapshot", computedAt: new Date(stats.computedAt).toISOString(), stats };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0;

const COUNTS: Record<string, string[]> = {
  markets: ["created", "open", "awaiting", "settled", "fallback", "cities", "countries"],
  trades: ["total", "external", "team"],
  wallets: ["total", "external", "team"],
  volume: ["totalMicro", "externalMicro"],
  seeding: ["deposits", "usdcMicro", "teamDeposits"],
  scan: ["marketsScanned", "signatures", "cappedMarkets", "cap"],
};

/** Returns the snapshot if it has the full Stats shape and consistent totals, otherwise null. */
export function parseSnapshot(x: unknown): StatsSnapshot | null {
  if (!isObj(x) || x.source !== "snapshot" || typeof x.computedAt !== "string" || !isObj(x.stats)) return null;
  const s = x.stats;
  if (!isCount(s.computedAt) || Date.parse(x.computedAt) !== s.computedAt) return null;
  for (const [group, keys] of Object.entries(COUNTS)) {
    const g = s[group];
    if (!isObj(g) || !keys.every((k) => isCount(g[k]))) return null;
  }
  const { trades, wallets, volume } = s as unknown as Stats;
  if (trades.external + trades.team !== trades.total || wallets.external + wallets.team !== wallets.total) return null;
  if (volume.externalMicro > volume.totalMicro) return null;
  if (!isObj(s.fees) || !isCount(s.fees.fromCountedTradesMicro) || !(s.fees.authorityMicro === null || isCount(s.fees.authorityMicro))) return null;
  if (!Array.isArray(s.recent)) return null;
  for (const r of s.recent) {
    if (!isObj(r) || typeof r.sig !== "string" || typeof r.trader !== "string" || typeof r.team !== "boolean" || !isCount(r.usdcMicro)) return null;
  }
  return x as StatsSnapshot;
}

/**
 * Serve order: live numbers from this instance (fresh, or stale after a failed refresh) when they are at least as
 * new as the snapshot; otherwise the snapshot, marked stale; otherwise nothing (the route answers 503).
 */
export function chooseServed(live: Served<Stats> | null, snapshot: StatsSnapshot | null): ServedStats {
  const error = live?.error;
  const withError = <T extends object>(o: T) => (error ? { ...o, error } : o);
  if (live?.value && (!snapshot || live.value.computedAt >= snapshot.stats.computedAt)) {
    return withError({ value: live.value, stale: live.stale, source: "live" as const });
  }
  if (snapshot) return withError({ value: snapshot.stats, stale: true, source: "snapshot" as const });
  return { value: null, stale: false, source: null, error: error ?? "unavailable" };
}

/** Which status line /stats shows above the numbers (copy keys in the `stats` namespace). */
export function statusLine(served: ServedStats | null, nowMs: number):
  | { key: "loading" }
  | { key: "snapshot"; computedAt: number }
  | { key: "stale" | "updated"; minutes: number } {
  if (!served?.value) return { key: "loading" };
  if (served.source === "snapshot") return { key: "snapshot", computedAt: served.value.computedAt };
  const minutes = Math.max(0, Math.floor((nowMs - served.value.computedAt) / 60_000));
  return { key: served.stale ? "stale" : "updated", minutes };
}
