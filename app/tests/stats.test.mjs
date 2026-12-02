// /stats: swap detection on real devnet transactions, volume maths, team-wallet exclusion, aggregation and the
// last-good fallback on 429. Fixtures in tests/fixtures/stats-*.json are real getTransaction ("json") results:
// the e2e buy 4GGZKNs4… and sell 3Mr6UHQu… (keeper/out/e2e-trade-2026-12-02.json) and the keeper's create+seed 4jDFt9zS….
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { TEAM_ADDRESSES, TEAM_WALLETS } from "../src/content/teamWallets.ts";
import { base58Decode, base58Encode } from "../src/lib/base58.ts";
import { aggregate } from "../src/lib/stats/aggregate.ts";
import { createLastGood, createThrottle, mapPool, RateLimitedError, withRetry } from "../src/lib/stats/fallback.ts";
import { DEPOSIT_LIQUIDITY_DISCRIMINATOR, parseTx, shortAddress, SWAP_DIRECTIONS, SWAP_DISCRIMINATOR, usdcDelta } from "../src/lib/stats/parse.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const fixture = (name) => json(join(here, "fixtures", `stats-${name}.json`));

const AUTHORITY = "DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj";
const MARKET = "8aXAR7Vm6sqmeuEj7F41gnoRR5hM66oNcD5wVBtz8Qf3";
const BURNER = "4TuFTsq7Pc9TVxHZRZTdxXtGvEhrEMUEX1F7LGN4jpMv";
const DEV = "CzQ8h5kPEg7zQAxsd4p18oFh534x5Zx4RZ2JtFzeTSZm";

test("discriminators and swap directions match idls/pm_amm.json", () => {
  const idl = json(join(repo, "idls", "pm_amm.json"));
  const ix = (n) => idl.instructions.find((i) => i.name === n).discriminator;
  assert.deepEqual([...SWAP_DISCRIMINATOR], ix("swap"));
  assert.deepEqual([...DEPOSIT_LIQUIDITY_DISCRIMINATOR], ix("deposit_liquidity"));
  const dir = idl.types.find((t) => t.name === "SwapDirection").type.variants.map((v) => v.name);
  assert.deepEqual(SWAP_DIRECTIONS.map((d) => d.toLowerCase()), dir.map((d) => d.toLowerCase()));
});

test("base58Decode round-trips base58Encode, including leading zeros", () => {
  for (const bytes of [[0, 0, 1, 2, 255], [7], new Array(32).fill(9)]) {
    assert.deepEqual([...base58Decode(base58Encode(bytes))], bytes);
  }
  assert.throws(() => base58Decode("0OIl"));
});

test("a real devnet buy is a swap: market, trader, side, 5 mUSDC and the creator fee", () => {
  const s = parseTx(fixture("swap-buy"), AUTHORITY);
  assert.equal(s.kind, "swap");
  assert.equal(s.sig, "4GGZKNs4cB3vcdchnoVU1SFXsejJyGVGEd58DyhmqoYVrq4KY8bG8EE8D6zHLrWLpCgMzR6LW3UDNnoc67nczTrN");
  assert.equal(s.market, MARKET);
  assert.equal(s.trader, BURNER);
  assert.equal(s.direction, "usdcToYes");
  assert.equal(s.usdcMicro, 5_000_000); // 1000 → 995 mUSDC
  assert.equal(s.creatorFeeMicro, 50_000); // 1% of 5 mUSDC: the creator's half of the 2% fee
  assert.equal(s.blockTime, 1796210613);
});

test("a real devnet sell is a swap: the mUSDC that reached the trader", () => {
  const s = parseTx(fixture("swap-sell"), AUTHORITY);
  assert.equal(s.kind, "swap");
  assert.equal(s.direction, "yesToUsdc");
  assert.equal(s.trader, BURNER);
  assert.equal(s.usdcMicro, 2_633_354); // 995 → 997.633354
  assert.equal(s.creatorFeeMicro, 26_871);
});

test("the keeper's create_market is liquidity seeding, not a trade", () => {
  const s = parseTx(fixture("create-seed"), AUTHORITY);
  assert.equal(s.kind, "seed");
  assert.equal(s.provider, DEV);
  assert.equal(s.market, MARKET);
  assert.equal(s.usdcMicro, 10_000_000); // the 10 mUSDC minimum seed
});

test("a failed swap does not count", () => {
  const tx = structuredClone(fixture("swap-buy"));
  tx.meta.err = { InstructionError: [6, { Custom: 6007 }] };
  assert.equal(parseTx(tx, AUTHORITY).kind, "failed");
  const noMeta = { ...fixture("swap-buy"), meta: null };
  assert.equal(parseTx(noMeta).kind, "failed");
});

test("volume maths: usdcDelta sums only mUSDC accounts owned by the wallet", () => {
  const meta = {
    err: null,
    preTokenBalances: [
      { accountIndex: 1, mint: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", owner: "A", uiTokenAmount: { amount: "1000000" } },
      { accountIndex: 2, mint: "OtherMint", owner: "A", uiTokenAmount: { amount: "999" } },
    ],
    postTokenBalances: [
      { accountIndex: 1, mint: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", owner: "A", uiTokenAmount: { amount: "250000" } },
      { accountIndex: 2, mint: "OtherMint", owner: "A", uiTokenAmount: { amount: "5" } },
      { accountIndex: 3, mint: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", owner: "B", uiTokenAmount: { amount: "7" } },
    ],
  };
  assert.equal(usdcDelta(meta, "A"), -750_000);
  assert.equal(usdcDelta(meta, "B"), 7); // a new account counts from zero
  assert.equal(usdcDelta(meta, "C"), 0);
});

test("a buy with no trader balance rows falls back to amount_in", () => {
  const tx = structuredClone(fixture("swap-buy"));
  tx.meta.preTokenBalances = tx.meta.preTokenBalances.filter((b) => b.owner !== BURNER);
  tx.meta.postTokenBalances = tx.meta.postTokenBalances.filter((b) => b.owner !== BURNER);
  assert.equal(parseTx(tx, AUTHORITY).usdcMicro, 5_000_000);
});

test("every e2e burner in keeper/out is a team wallet, and so is the dev wallet", () => {
  const out = join(repo, "keeper", "out");
  const e2e = readdirSync(out).filter((f) => /^e2e-trade-.*\.json$/.test(f));
  assert.ok(e2e.length > 0);
  for (const f of e2e) {
    const burner = json(join(out, f)).burner;
    assert.ok(TEAM_ADDRESSES.has(burner), `${f}: burner ${burner} missing from content/teamWallets.ts`);
  }
  assert.ok(TEAM_ADDRESSES.has(DEV));
  assert.equal(TEAM_ADDRESSES.size, TEAM_WALLETS.length, "no duplicates");
});

// ---- aggregation ----
const swap = (sig, trader, usdcMicro, o = {}) => ({ kind: "swap", sig, blockTime: 100, market: "M1", trader, direction: "usdcToYes", usdcMicro, creatorFeeMicro: Math.round(usdcMicro / 100), ...o });
const mk = (o) => ({ pmMarket: "M1", city: "Nairobi", latE2: -129, lonE2: 3682, status: "Open", endTs: 1000, name: "Will it rain in Nairobi?", ...o });
const team = new Set([DEV, BURNER]);

test("aggregation: trades, wallets and volume, with team wallets excluded from 'external'", () => {
  const scans = [
    {
      market: "M1", signatures: 6, capped: false,
      txs: [
        { kind: "seed", sig: "s0", blockTime: 50, market: "M1", provider: DEV, usdcMicro: 10_000_000 },
        swap("t1", BURNER, 5_000_000, { blockTime: 101 }),
        swap("t2", "Alice", 2_000_000, { blockTime: 105 }),
        swap("t3", "Alice", 1_000_000, { blockTime: 103, direction: "yesToUsdc" }),
        swap("t4", "Bob", 3_000_000, { blockTime: 104 }),
        { kind: "other", sig: "o1", blockTime: 1 },
      ],
    },
    // t2 seen again under another market: counted once. x1 trades a market that isn't ours: ignored.
    { market: "M2", signatures: 2, capped: true, txs: [swap("t2", "Alice", 2_000_000), swap("x1", "Eve", 9_000_000, { market: "NotOurs" })] },
  ];
  const s = aggregate({
    markets: [mk(), mk({ pmMarket: "M2", city: "Lagos", latE2: 652, lonE2: 338, status: "Settled", name: null })],
    scans, feesMicro: 123_456, team, nowS: 500, computedAt: 42, cap: 300, recentLimit: 3,
  });
  assert.deepEqual(s.trades, { total: 4, external: 3, team: 1 });
  assert.deepEqual(s.wallets, { total: 3, external: 2, team: 1 });
  assert.deepEqual(s.volume, { totalMicro: 11_000_000, externalMicro: 6_000_000 });
  assert.deepEqual(s.seeding, { deposits: 1, usdcMicro: 10_000_000, teamDeposits: 1 });
  assert.deepEqual(s.fees, { authorityMicro: 123_456, fromCountedTradesMicro: 110_000 });
  assert.deepEqual(s.scan, { marketsScanned: 2, signatures: 8, cappedMarkets: 1, cap: 300 });
  assert.equal(s.computedAt, 42);
  assert.deepEqual(s.recent.map((r) => r.sig), ["t2", "t4", "t3"]); // newest first, limited
  assert.equal(s.recent[0].title, "Will it rain in Nairobi?");
  assert.equal(s.recent[0].trader, "Alice");
  assert.equal(s.recent.find((r) => r.sig === "t4").team, false);
});

test("aggregation: market buckets, cities and countries", () => {
  const markets = [
    mk({ pmMarket: "a", endTs: 1000 }), // open
    mk({ pmMarket: "b", endTs: 100 }), // ended, awaiting settlement
    mk({ pmMarket: "c", status: "Settled" }),
    mk({ pmMarket: "d", status: "FallbackResolved", city: "Lagos", latE2: 652, lonE2: 338 }),
    mk({ pmMarket: "e", city: "Accra", latE2: 560, lonE2: -19 }),
  ];
  const s = aggregate({ markets, scans: [], feesMicro: null, team, nowS: 500, computedAt: 0, cap: 300 });
  assert.deepEqual(s.markets, { created: 5, open: 2, awaiting: 1, settled: 1, fallback: 1, cities: 3, countries: 3 });
  assert.equal(s.trades.total, 0);
  assert.equal(s.fees.authorityMicro, null);
});

test("shortAddress keeps the ends", () => {
  assert.equal(shortAddress(BURNER), "4TuF…jpMv");
  assert.equal(shortAddress("short"), "short");
});

// ---- cache fallback ----
test("last good: fresh numbers, then the last good ones (stale) on a 429, and null before any success", async () => {
  const store = createLastGood();
  const first = await store.serve(async () => { throw new RateLimitedError("getSignaturesForAddress"); });
  assert.deepEqual(first, { value: null, stale: false, error: "rateLimited" });

  const ok = await store.serve(async () => ({ trades: 3 }));
  assert.deepEqual(ok, { value: { trades: 3 }, stale: false });

  const limited = await store.serve(async () => { throw new RateLimitedError("getTransaction"); });
  assert.deepEqual(limited, { value: { trades: 3 }, stale: true, error: "rateLimited" });

  const down = await store.serve(async () => { throw new Error("HTTP 500"); });
  assert.deepEqual(down, { value: { trades: 3 }, stale: true, error: "unavailable" });

  const fresh = await store.serve(async () => ({ trades: 4 }));
  assert.deepEqual(fresh, { value: { trades: 4 }, stale: false });
});

test("last good: concurrent requests share one load", async () => {
  const store = createLastGood();
  let calls = 0;
  const load = async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return calls; };
  const [a, b] = await Promise.all([store.serve(load), store.serve(load)]);
  assert.equal(calls, 1);
  assert.equal(a, b);
});

test("withRetry backs off on 429 only, then gives up", async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  let n = 0;
  const v = await withRetry(async () => { if (++n < 3) throw new RateLimitedError("x"); return "ok"; }, { tries: 3, baseMs: 100, sleep });
  assert.equal(v, "ok");
  assert.deepEqual(waits, [100, 200]);
  await assert.rejects(withRetry(async () => { throw new RateLimitedError("x"); }, { tries: 2, baseMs: 1, sleep }), RateLimitedError);
  let other = 0;
  await assert.rejects(withRetry(async () => { other++; throw new Error("boom"); }, { sleep }), /boom/);
  assert.equal(other, 1);
});

test("createStatsRpc honours a caller's retry budget on 429 (the offline snapshot uses a longer one)", async () => {
  const { createStatsRpc } = await import("../src/lib/stats/compute.ts");
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls < 5) return new Response("", { status: 429 });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 42 }), { status: 200 });
  };
  try {
    const noWait = async () => {};
    const patient = createStatsRpc({ publicThrottle: noWait, retry: { tries: 5, baseMs: 1 } });
    assert.equal(await patient("getSlot", []), 42);
    assert.equal(calls, 5);
    calls = 0;
    const impatient = createStatsRpc({ publicThrottle: noWait, retry: { tries: 2, baseMs: 1 } });
    await assert.rejects(impatient("getSlot", []), RateLimitedError);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = real;
  }
});

test("createStatsRpc retries dropped connections only when asked (offline snapshot), never in the API route", async () => {
  const { createStatsRpc } = await import("../src/lib/stats/compute.ts");
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls < 3) throw new TypeError("fetch failed");
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 7 }), { status: 200 });
  };
  try {
    const noWait = async () => {};
    const offline = createStatsRpc({ publicThrottle: noWait, retry: { tries: 5, baseMs: 1 }, retryNetworkErrors: true });
    assert.equal(await offline("getSlot", []), 7);
    assert.equal(calls, 3);
    calls = 0;
    const route = createStatsRpc({ publicThrottle: noWait, retry: { tries: 5, baseMs: 1 } });
    await assert.rejects(route("getSlot", []), /fetch failed/);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = real;
  }
});

test("the throttle spaces calls to the rate limit", async () => {
  let t = 0;
  const waits = [];
  const throttle = createThrottle(5, () => t, async (ms) => { waits.push(ms); });
  for (let i = 0; i < 4; i++) await throttle();
  assert.deepEqual(waits, [200, 400, 600]);
});

test("stats copy exists and the page is public", () => {
  const en = json(join(here, "..", "src", "content", "messages", "en.json"));
  for (const k of ["metaTitle", "metaDescription", "title", "testMoney", "howTitle", "updated", "stale", "tradesTitle"]) assert.ok(en.stats?.[k], `stats.${k}`);
  assert.match(en.stats.testMoney, /test money/i);
  const seo = readFileSync(join(here, "..", "src", "lib", "seo.ts"), "utf8");
  assert.match(seo, /PUBLIC_PATHS = \[[^\]]*"\/stats"/);
});

test("the stats loader is server-only and reads the RPC URL from the server env", () => {
  const src = readFileSync(join(here, "..", "src", "lib", "stats", "load.ts"), "utf8");
  assert.match(src, /^import "server-only";/m);
  assert.match(src, /process\.env\.SOLANA_RPC_URL/);
  assert.doesNotMatch(src, /NEXT_PUBLIC_SOLANA_RPC_URL/);
});

test("mapPool keeps order, caps how many run at once, and stops on an error", async () => {
  let running = 0;
  let peak = 0;
  const out = await mapPool([5, 1, 4, 2, 3], 2, async (x) => {
    running++; peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, x));
    running--;
    return x * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
  const seen = [];
  await assert.rejects(mapPool([1, 2, 3, 4], 1, async (x) => { seen.push(x); if (x === 2) throw new Error("429"); return x; }), /429/);
  assert.deepEqual(seen, [1, 2]);
});
