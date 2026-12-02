// /stats snapshot: the serve order (live > snapshot > 503), the committed snapshot's shape, the status line the page
// shows for it, and the shared counting pipeline (lib/stats/compute.ts) run end to end on real devnet fixtures with a
// fake RPC, which is exactly what scripts/stats-snapshot.mjs runs against devnet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { TEAM_ADDRESSES, TEAM_WALLETS } from "../src/content/teamWallets.ts";
import { computeStats, SIGNATURE_CAP } from "../src/lib/stats/compute.ts";
import { chooseServed, makeSnapshot, parseSnapshot, statusLine } from "../src/lib/stats/snapshot.ts";

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..");
const read = (...p) => readFileSync(join(app, ...p), "utf8");
const json = (...p) => JSON.parse(read(...p));
const fixture = (name) => json("tests", "fixtures", `stats-${name}.json`);
const committed = json("src", "content", "stats-snapshot.json");

const MARKET = "8aXAR7Vm6sqmeuEj7F41gnoRR5hM66oNcD5wVBtz8Qf3";
const market = { pmMarket: MARKET, city: "Nairobi", latE2: -129, lonE2: 3682, status: "Open", endTs: 1000, name: "Will it rain in Nairobi?" };

/** A fake devnet: the three real transactions on MARKET plus one failed signature, and 12.34 mUSDC on the authority PDA. */
function fakeRpc() {
  const txs = ["create-seed", "swap-buy", "swap-sell"].map(fixture);
  const calls = [];
  const rpc = async (method, params) => {
    calls.push(method);
    if (method === "getSignaturesForAddress") {
      assert.equal(params[0], MARKET);
      return [...txs.map((t) => ({ signature: t.transaction.signatures[0], err: null })), { signature: "failedSig", err: { Custom: 1 } }];
    }
    if (method === "getTransaction") return txs.find((t) => t.transaction.signatures[0] === params[0]) ?? null;
    if (method === "getTokenAccountsByOwner") return { value: [{ account: { data: { parsed: { info: { tokenAmount: { amount: "12340000" } } } } } }] };
    throw new Error(`unexpected ${method}`);
  };
  return { rpc, calls };
}

test("the shared pipeline counts real devnet transactions: the e2e trades are team, so 0 external wallets", async () => {
  const { rpc, calls } = fakeRpc();
  const s = await computeStats({ rpc, markets: [market], team: TEAM_ADDRESSES, nowS: 2_000_000_000 });
  assert.deepEqual(s.trades, { total: 2, external: 0, team: 2 });
  assert.deepEqual(s.wallets, { total: 1, external: 0, team: 1 });
  assert.equal(s.volume.totalMicro, 5_000_000 + 2_633_354);
  assert.equal(s.volume.externalMicro, 0);
  assert.equal(s.fees.authorityMicro, 12_340_000);
  assert.deepEqual(s.seeding, { deposits: 1, usdcMicro: 10_000_000, teamDeposits: 1 });
  assert.deepEqual(s.scan, { marketsScanned: 1, signatures: 4, cappedMarkets: 0, cap: SIGNATURE_CAP });
  assert.equal(calls.filter((c) => c === "getTransaction").length, 3, "the failed signature is never fetched");
  // The same transactions with an empty team list: the trader counts as external.
  const outsider = await computeStats({ rpc, markets: [market], team: new Set(), nowS: 2_000_000_000 });
  assert.deepEqual(outsider.wallets, { total: 1, external: 1, team: 0 });
  assert.ok(parseSnapshot(JSON.parse(JSON.stringify(makeSnapshot(s)))), "a computed result is a valid snapshot");
});

// ---- serve order ----
const stats = (computedAt) => ({ ...committed.stats, computedAt });
const snap = (computedAt) => makeSnapshot(stats(computedAt));

test("serve order: fresh live numbers beat the snapshot", () => {
  const out = chooseServed({ value: stats(2_000), stale: false }, snap(1_000));
  assert.deepEqual(out, { value: stats(2_000), stale: false, source: "live" });
});

test("serve order: with no live numbers (cold instance, refresh failed or still running) the snapshot is served, stale", () => {
  assert.deepEqual(chooseServed(null, snap(1_000)), { value: stats(1_000), stale: true, source: "snapshot" });
  const failed = chooseServed({ value: null, stale: false, error: "rateLimited" }, snap(1_000));
  assert.deepEqual(failed, { value: stats(1_000), stale: true, source: "snapshot", error: "rateLimited" });
});

test("serve order: last good live numbers (stale) still win when newer than the snapshot; an older live result loses", () => {
  assert.deepEqual(chooseServed({ value: stats(3_000), stale: true, error: "unavailable" }, snap(1_000)), {
    value: stats(3_000),
    stale: true,
    source: "live",
    error: "unavailable",
  });
  assert.equal(chooseServed({ value: stats(500), stale: false }, snap(1_000)).source, "snapshot");
});

test("serve order: no live numbers and no snapshot is the only 503", () => {
  assert.deepEqual(chooseServed(null, null), { value: null, stale: false, source: null, error: "unavailable" });
  assert.deepEqual(chooseServed({ value: null, stale: false, error: "rateLimited" }, null), { value: null, stale: false, source: null, error: "rateLimited" });
  const route = read("src", "app", "api", "stats", "route.ts");
  assert.match(route, /status: served\.value \? 200 : 503/);
  assert.match(route, /getStats\(after\)/, "the live refresh runs after the response");
});

test("the loader serves the bundled snapshot without waiting and caps live refreshes", () => {
  const src = read("src", "lib", "stats", "load.ts");
  assert.match(src, /import snapshotJson from "@\/content\/stats-snapshot\.json";/);
  assert.match(src, /parseSnapshot\(snapshotJson\)/);
  assert.match(src, /chooseServed\(latest, snapshot\)/);
  assert.match(src, /if \(!snapshot && !latest\?\.value\) await task;\s*else background\(\(\) => task\);/);
  const budget = Number(src.match(/REFRESH_BUDGET_MS = ([\d_]+)/)[1].replaceAll("_", ""));
  assert.ok(budget > 0 && budget <= 45_000, `refresh budget ${budget} ms`);
  // Live counting only where it can finish: a keyed history RPC, or an explicit opt-in.
  assert.match(src, /const LIVE_REFRESH = Boolean\(process\.env\.STATS_HISTORY_RPC_URL\) \|\| process\.env\.STATS_LIVE_REFRESH === "1";/);
  assert.match(src, /if \(!LIVE_REFRESH \|\| inflight\) return false;/);
});

// ---- the committed snapshot ----
test("the committed snapshot is valid, labelled, and counted with the team list", () => {
  const s = parseSnapshot(committed);
  assert.ok(s, "src/content/stats-snapshot.json has the full Stats shape");
  assert.equal(s.source, "snapshot");
  assert.equal(new Date(s.stats.computedAt).toISOString(), s.computedAt);
  assert.ok(Date.parse(s.computedAt) > Date.parse("2026-12-01T00:00:00Z"));
  assert.ok(s.stats.wallets.team <= TEAM_WALLETS.length);
  assert.ok(s.stats.markets.created > 0);
  // Only public data: shortened traders, no RPC endpoint anywhere.
  for (const r of s.stats.recent) assert.match(r.trader, /…/);
  assert.doesNotMatch(JSON.stringify(committed), /https?:|api[-_]?key/i);
});

test("snapshot validation rejects a wrong source, a mismatched time, missing groups and inconsistent totals", () => {
  const good = snap(Date.parse("2026-12-02T10:00:00Z"));
  assert.ok(parseSnapshot(good));
  assert.equal(parseSnapshot({ ...good, source: "live" }), null);
  assert.equal(parseSnapshot({ ...good, computedAt: "2026-12-01T10:00:00.000Z" }), null);
  const noWallets = { ...good.stats };
  delete noWallets.wallets;
  assert.equal(parseSnapshot({ ...good, stats: noWallets }), null);
  assert.equal(parseSnapshot({ ...good, stats: { ...good.stats, trades: { total: 5, external: 1, team: 1 } } }), null);
  assert.equal(parseSnapshot({ ...good, stats: { ...good.stats, recent: [{ sig: 1 }] } }), null);
  assert.equal(parseSnapshot(null), null);
  assert.equal(parseSnapshot([]), null);
});

// ---- UI label ----
const requireFromNextIntl = createRequire(createRequire(import.meta.url).resolve("next-intl"));
const { IntlMessageFormat } = createRequire(requireFromNextIntl.resolve("use-intl"))("intl-messageformat");
const en = json("src", "content", "messages", "en.json").stats;

test("UI label: the snapshot says when it was taken and how it is refreshed", () => {
  const at = Date.parse("2026-12-02T14:05:00Z");
  const line = statusLine({ value: stats(at), stale: true, source: "snapshot" }, at + 3 * 3600_000);
  assert.deepEqual(line, { key: "snapshot", computedAt: at });
  const time = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(at));
  const text = new IntlMessageFormat(en[line.key], "en").format({ time });
  assert.equal(text, `Snapshot from ${time} (refreshed when our keeper runs).`);
  assert.match(text, /Dec/);
  assert.match(read("src", "components", "StatsLive.tsx"), /t\("snapshot", \{ time: time\.format\(new Date\(line\.computedAt\)\) \}\)/);
});

test("UI label: live numbers show their age; stale live numbers say so; nothing yet is loading", () => {
  const at = 1_000_000;
  assert.deepEqual(statusLine({ value: stats(at), stale: false, source: "live" }, at + 5 * 60_000), { key: "updated", minutes: 5 });
  assert.deepEqual(statusLine({ value: stats(at), stale: true, source: "live", error: "rateLimited" }, at + 61_000), { key: "stale", minutes: 1 });
  assert.deepEqual(statusLine({ value: null, stale: false, source: null }, at), { key: "loading" });
  assert.deepEqual(statusLine(null, at), { key: "loading" });
});

test("the snapshot script runs the shared pipeline and prints no RPC URL", () => {
  const src = read("scripts", "stats-snapshot.mjs");
  for (const m of ["../src/lib/chainRead.ts", "../src/lib/stats/compute.ts", "../src/lib/stats/snapshot.ts", "../src/content/teamWallets.ts"]) {
    assert.ok(src.includes(`import("${m}")`), `imports ${m}`);
  }
  assert.doesNotMatch(src, /wallets\.size|new Set\(swaps/, "no counting logic of its own");
  assert.doesNotMatch(src, /console\.log\([^)]*process\.env\.(SOLANA_RPC_URL|STATS_HISTORY_RPC_URL)\s*[,)}]/, "never logs an RPC URL");
});
