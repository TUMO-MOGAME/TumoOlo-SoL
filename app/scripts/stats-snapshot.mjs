// Counts /stats from devnet on a developer machine and writes src/content/stats-snapshot.json, which the site serves
// whenever it has no fresher live numbers (a cold count is too slow for a serverless function).
//
//   cd app && node scripts/stats-snapshot.mjs
//
// It runs the SAME code as the API route (src/lib/chainRead.ts + src/lib/stats/compute.ts + aggregate.ts, with the
// team wallets from src/content/teamWallets.ts); only the caching around it differs. RPC: SOLANA_RPC_URL and
// STATS_HISTORY_RPC_URL from the environment if set, otherwise public devnet (throttled to 2 req/s, with back-off).
// Devnet only. Never prints an RPC URL or key.
import { register } from "node:module";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

register("../tests/helpers/ts-hooks.mjs", import.meta.url);

const { fetchChainMarkets } = await import("../src/lib/chainRead.ts");
const { computeStats, createStatsRpc, scanMarket, toStatsMarkets } = await import("../src/lib/stats/compute.ts");
const { createThrottle } = await import("../src/lib/stats/fallback.ts");
const { makeSnapshot, parseSnapshot } = await import("../src/lib/stats/snapshot.ts");
const { TEAM_ADDRESSES } = await import("../src/content/teamWallets.ts");

const OUT = fileURLToPath(new URL("../src/content/stats-snapshot.json", import.meta.url));
const started = Date.now();
const secs = () => ((Date.now() - started) / 1000).toFixed(1);

// Offline, so it can afford to go slower than the API route: 1 req/s on public devnet and up to ~4 min of back-off per call,
// also on timeouts and dropped connections.
const rpc = createStatsRpc({
  rpcUrl: process.env.SOLANA_RPC_URL,
  historyUrl: process.env.STATS_HISTORY_RPC_URL,
  publicThrottle: createThrottle(1),
  retry: { tries: 8, baseMs: 2000 },
  retryNetworkErrors: true,
});
let calls = 0;
const counted = (method, params) => {
  calls++;
  return rpc(method, params);
};
console.log(`RPC: ${process.env.SOLANA_RPC_URL ? "SOLANA_RPC_URL" : "public devnet"} (accounts), ${process.env.STATS_HISTORY_RPC_URL ? "STATS_HISTORY_RPC_URL" : "public devnet"} (history)`);

const nowS = Math.floor(Date.now() / 1000);
const markets = toStatsMarkets(await fetchChainMarkets(counted));
console.log(`${markets.length} markets (admin-created) after ${secs()} s; scanning…`);
let done = 0;
const stats = await computeStats({
  rpc: counted,
  markets,
  team: TEAM_ADDRESSES,
  nowS,
  scan: async (m, final) => {
    const s = await scanMarket(counted, m.pmMarket, final);
    console.log(`  [${++done}/${markets.length}] ${m.name ?? m.city}: ${s.signatures} signatures, ${s.txs.length} parsed (${secs()} s)`);
    return s;
  },
});

const snapshot = makeSnapshot(stats);
if (!parseSnapshot(JSON.parse(JSON.stringify(snapshot)))) throw new Error("snapshot failed its own shape check");
writeFileSync(OUT, JSON.stringify(snapshot, null, 2) + "\n");
const usdc = (m) => (m / 1e6).toFixed(2);
console.log(`\nWrote src/content/stats-snapshot.json in ${secs()} s with ${calls} RPC calls. computedAt ${snapshot.computedAt}`);
console.log(`markets ${JSON.stringify(stats.markets)}`);
console.log(`trades ${JSON.stringify(stats.trades)}  wallets ${JSON.stringify(stats.wallets)}`);
console.log(`volume ${usdc(stats.volume.totalMicro)} mUSDC (external ${usdc(stats.volume.externalMicro)}); authority fees ${stats.fees.authorityMicro === null ? "-" : usdc(stats.fees.authorityMicro)}; seeding ${stats.seeding.deposits} deposits ${usdc(stats.seeding.usdcMicro)} mUSDC`);
console.log(`scan ${JSON.stringify(stats.scan)}`);
