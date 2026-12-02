import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Ed25519Program, Keypair, PublicKey } from "@solana/web3.js";
import { BN, BorshCoder, type Idl } from "@anchor-lang/core";
import { cityById } from "../src/cities.ts";
import { MARKET_RULE_DISCRIMINATOR, decodeRule, pmMarketPda, rulePda, authorityPda } from "../src/chain.ts";
import { fxMarket, heatMarket, rainMarket } from "../src/templates.ts";
import {
  ATTEST_MSG_LEN,
  FALLBACK_DELAY_S,
  MARKET_RULE_SIZE,
  attestMessage,
  classifyWindow,
  configAttester,
  configPda,
  decide,
  encodeSettleAttestedData,
  feedFromRule,
  feedHashMatches,
  fxDateCheck,
  jsonPath,
  observedAt,
  pmMarketName,
  pmMarketResolution,
  pmResolvedTo,
  readingAt,
  resolveFallbackIx,
  ruleDate,
  settleAttestedIx,
  toE6,
  weatherDateOk,
} from "../src/settleLogic.ts";

const resolverIdl = JSON.parse(readFileSync(new URL("../../idls/nearcast_resolver.json", import.meta.url), "utf8")) as Idl;
const pmIdl = JSON.parse(readFileSync(new URL("../../idls/pm_amm.json", import.meta.url), "utf8")) as Idl;
const coder = new BorshCoder(resolverIdl);
const pmCoder = new BorshCoder(pmIdl);
const nairobi = cityById("nairobi")!;
const NAIROBI_RAIN_1128 = "82da2ce3106be1a183cd42a13849c35bfac94e120d2430f6ba35bd20b8639999";
const toCamel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

// ---------- attestation message ----------

test("attest message: 98 bytes, golden vector pinned", () => {
  assert.equal(ATTEST_MSG_LEN, 98);
  const pm = new PublicKey(Buffer.alloc(32, 1));
  const m = attestMessage(pm, Buffer.from(NAIROBI_RAIN_1128, "hex"), 3_000_000n, 1_800_000_000n);
  assert.equal(m.length, 98);
  assert.equal(
    m.toString("hex"),
    Buffer.from("nearcast:attest:v1").toString("hex") + // 18-byte domain
      "01".repeat(32) + // pm_market
      NAIROBI_RAIN_1128 + // feed_hash
      "c0c62d0000000000" + // 3_000_000 i64 LE
      "00d2496b00000000", // 1_800_000_000 i64 LE
  );
  // Same case as state.rs `attest_message_layout`: negative value, two's complement LE.
  const neg = attestMessage(pm, Buffer.alloc(32, 2), -3_500_000n, 1_800_000_000n);
  assert.equal(neg.subarray(82, 90).toString("hex"), "2098caffffffffff");
  assert.throws(() => attestMessage(pm, Buffer.alloc(31), 0n, 0n));
});

test("Ed25519 verify instruction holds one signature, offsets inside itself, our key and the exact message", () => {
  const attester = Keypair.generate();
  const msg = attestMessage(Keypair.generate().publicKey, Buffer.from(NAIROBI_RAIN_1128, "hex"), 3_000_000n, 1_800_000_000n);
  const ix = Ed25519Program.createInstructionWithPrivateKey({ privateKey: attester.secretKey, message: msg });
  const d = ix.data;
  assert.equal(d[0], 1, "exactly one signature");
  const u16 = (at: number) => d.readUInt16LE(at);
  for (const at of [4, 8, 14]) assert.equal(u16(at), 0xffff, "signature, key and message refer to this instruction");
  assert.ok(d.subarray(u16(6), u16(6) + 32).equals(attester.publicKey.toBuffer()));
  assert.equal(u16(12), 98);
  assert.ok(d.subarray(u16(10), u16(10) + 98).equals(msg));
});

// ---------- decide mirror ----------

test("decide mirrors state.rs: AtLeast inclusive, Below strict, negatives", () => {
  const T = 5_000_000n;
  assert.equal(decide(T, T, 0), true);
  assert.equal(decide(T - 1n, T, 0), false);
  assert.equal(decide(T + 1n, T, 0), true);
  assert.equal(decide(T, T, 1), false);
  assert.equal(decide(T - 1n, T, 1), true);
  // Negative temperatures (Below 0 °C).
  assert.equal(decide(-1n, 0n, 1), true);
  assert.equal(decide(0n, 0n, 1), false);
  assert.equal(decide(-3_400_000n, -3_000_000n, 0), false);
  assert.equal(decide(-3_000_000n, -3_000_000n, 0), true);
  // Rain: 0 mm never reaches 1 mm; 3 mm does.
  assert.equal(decide(0n, 1_000_000n, 0), false);
  assert.equal(decide(3_000_000n, 1_000_000n, 0), true);
  assert.throws(() => decide(1n, 1n, 2));
});

// ---------- rounding ----------

test("value_e6 = Math.round(value × 1e6) as BigInt, including negatives and float noise", () => {
  assert.equal(toE6(3), 3_000_000n);
  assert.equal(toE6(3.0), 3_000_000n);
  assert.equal(toE6(28.4), 28_400_000n);
  assert.equal(toE6(0.76516), 765_160n); // 765160.0000000001 in floats
  assert.equal(toE6(130.05), 130_050_000n);
  assert.equal(toE6(1382.2234567), 1_382_223_457n);
  assert.equal(toE6(-3.4), -3_400_000n);
  assert.equal(toE6(-0.0000004), 0n);
  assert.equal(toE6(-0.0000006), -1n);
  assert.equal(toE6(0.0000005), 1n);
  assert.equal(toE6(0), 0n);
  assert.throws(() => toE6(Number.NaN));
  assert.throws(() => toE6(Number.POSITIVE_INFINITY));
  assert.throws(() => toE6(1e12)); // beyond safe integers once scaled
});

// ---------- JSON path ----------

const meteo = (field: string, v: unknown, date = "2026-11-28") => ({ daily: { time: [date], [field]: [v] } });

test("pinned JSON paths: each weather metric, FX, null and missing", () => {
  assert.deepEqual(readingAt(meteo("precipitation_sum", 3.0), "$.daily.precipitation_sum[0]"), { kind: "ok", value: 3 });
  assert.deepEqual(readingAt(meteo("temperature_2m_max", 28.4), "$.daily.temperature_2m_max[0]"), { kind: "ok", value: 28.4 });
  assert.deepEqual(readingAt(meteo("temperature_2m_min", -2.1), "$.daily.temperature_2m_min[0]"), { kind: "ok", value: -2.1 });
  const fx = [{ date: "2026-11-29", base: "USD", quote: "KES", rate: 130.05 }];
  assert.deepEqual(readingAt(fx, "$[0].rate"), { kind: "ok", value: 130.05 });
  // No data yet → wait (the archive lags for recent days).
  assert.equal(readingAt(meteo("precipitation_sum", null), "$.daily.precipitation_sum[0]").kind, "wait");
  assert.equal(readingAt({ daily: { time: [], precipitation_sum: [] } }, "$.daily.precipitation_sum[0]").kind, "wait");
  assert.equal(readingAt({ error: true }, "$.daily.precipitation_sum[0]").kind, "wait");
  assert.equal(readingAt([], "$[0].rate").kind, "wait");
  // The wrong field is not read: the path is exact.
  assert.equal(readingAt(meteo("temperature_2m_max", 30), "$.daily.precipitation_sum[0]").kind, "wait");
  // Not a finite number → rejected.
  assert.equal(readingAt(meteo("precipitation_sum", "3.0"), "$.daily.precipitation_sum[0]").kind, "bad");
  assert.equal(readingAt([{ rate: { v: 1 } }], "$[0].rate").kind, "bad");
  // JSON has no NaN, but a parsed number could still be huge.
  assert.equal(jsonPath({ a: [1, 2] }, "$.a[1]"), 2);
  assert.equal(jsonPath({ a: { b: 1 } }, "$.a[0]"), undefined);
  assert.throws(() => jsonPath({}, "daily.x"));
  assert.throws(() => jsonPath({}, "$..x"));
  assert.equal(weatherDateOk(meteo("precipitation_sum", 3), "2026-11-28"), true);
  assert.equal(weatherDateOk(meteo("precipitation_sum", 3, "2026-11-27"), "2026-11-28"), false);
});

test("FX date: the market's date, or the latest earlier publication", () => {
  const sa = 1_800_000_000;
  assert.equal(fxDateCheck("2026-12-04", "2026-12-04", sa, sa), "ok");
  assert.equal(fxDateCheck("2026-12-05", "2026-12-04", sa, sa), "bad"); // later than the market day
  assert.equal(fxDateCheck("2026-12-04", "2026-12-06", sa, sa), "ok"); // Fri for a Sunday market
  assert.equal(fxDateCheck("2026-12-04", "2026-12-05", sa, sa), "ok"); // Fri for a Saturday market
  assert.equal(fxDateCheck("2026-12-03", "2026-12-04", sa, sa), "wait"); // Thu for a Friday: not published yet?
  assert.equal(fxDateCheck("2026-12-03", "2026-12-04", sa + 86_400, sa), "ok"); // …a day later: a holiday
  assert.equal(fxDateCheck("2026-11-27", "2026-12-04", sa + 86_400, sa), "bad"); // a week stale
  assert.equal(fxDateCheck(undefined, "2026-12-04", sa, sa), "bad");
  assert.equal(fxDateCheck("4 Dec", "2026-12-04", sa, sa), "bad");
});

// ---------- feed hash from a rule ----------

test("feed rebuilt from a rule hashes to the pinned feed id; any change refuses", () => {
  assert.equal(ruleDate(20261128), "2026-11-28");
  assert.throws(() => ruleDate(2026118));
  const base = { city: "Nairobi", latE2: -129, lonE2: 3682, metric: 0, date: 20261128 };
  const rf = feedFromRule(base);
  assert.equal(rf.hash.toString("hex"), NAIROBI_RAIN_1128, "the hash pinned in keeper.test.ts");
  assert.equal(rf.path, "$.daily.precipitation_sum[0]");
  assert.ok(rf.url.startsWith("https://archive-api.open-meteo.com/v1/archive?latitude=-1.29&longitude=36.82&start_date=2026-11-28"));
  assert.ok(feedHashMatches(rf, { feedHash: Buffer.from(NAIROBI_RAIN_1128, "hex") }));
  assert.ok(!feedHashMatches(feedFromRule({ ...base, metric: 1 }), { feedHash: Buffer.from(NAIROBI_RAIN_1128, "hex") }));
  assert.ok(!feedHashMatches(feedFromRule({ ...base, date: 20261129 }), { feedHash: Buffer.from(NAIROBI_RAIN_1128, "hex") }));
  assert.throws(() => feedFromRule({ ...base, city: "Atlantis" }), /unknown city/);
  assert.throws(() => feedFromRule({ ...base, latE2: -130 }), /coordinates/);
  assert.throws(() => feedFromRule({ ...base, metric: 9 }), /unknown metric/);

  // Every template's plan round-trips: rule fields → same feed hash as at creation.
  const f = { precipitationProbabilityMax: 40, temperatureMax: -3 };
  const plans = [
    rainMarket(nairobi, "2026-12-04", f),
    heatMarket(cityById("london")!, "2026-12-04", f),
    rainMarket(cityById("sao-paulo")!, "2026-12-04", f), // non-ASCII label
    fxMarket(cityById("lagos")!, "2026-12-04", 1381.2)!,
    fxMarket(cityById("london")!, "2026-12-04", 0.76512)!,
  ];
  for (const p of plans) {
    const r = feedFromRule({ city: p.city, latE2: p.latE2, lonE2: p.lonE2, metric: p.metricIndex, date: p.dateNum });
    assert.ok(r.hash.equals(p.feedHash), p.name);
  }
  const fx = feedFromRule({ city: "Lagos", latE2: 652, lonE2: 338, metric: 3, date: 20261204 });
  assert.equal(fx.url, "https://api.frankfurter.dev/v2/rates?base=USD&quotes=NGN&date=2026-12-04");
  assert.equal(fx.path, "$[0].rate");
});

// ---------- window ----------

test("window: too early, settle, fallback (3 days after settle_after)", () => {
  const sa = 1_800_000_000;
  assert.equal(FALLBACK_DELAY_S, 259_200);
  assert.deepEqual(classifyWindow(sa - 1, sa), { kind: "early", secondsLeft: 1 });
  assert.deepEqual(classifyWindow(sa, sa), { kind: "settle" });
  assert.deepEqual(classifyWindow(sa + FALLBACK_DELAY_S - 1, sa), { kind: "settle" });
  assert.deepEqual(classifyWindow(sa + FALLBACK_DELAY_S, sa), { kind: "fallback" });
  assert.equal(observedAt(sa - 5, sa), sa, "never below settle_after");
  assert.equal(observedAt(sa + 5, sa), sa + 5);
});

// ---------- instructions and accounts ----------

test("settle_attested and resolve_fallback follow the IDL: accounts, flags, addresses, args", () => {
  const caller = Keypair.generate().publicKey;
  const pm = pmMarketPda(3136968740856072291n);
  assert.equal(configPda().toBase58(), "4vn7dMU9FTE6qbc1kHB1f3koiLn2ihTpyifWEWfDLHPo");
  const cases = [
    { name: "settle_attested", ix: settleAttestedIx(caller, pm, -3_500_000n, 1_800_000_000n) },
    { name: "resolve_fallback", ix: resolveFallbackIx(caller, pm) },
  ];
  for (const { name, ix } of cases) {
    const def = resolverIdl.instructions.find((i) => i.name === name)!;
    assert.equal(ix.keys.length, def.accounts.length, name);
    def.accounts.forEach((a, i) => {
      const acc = a as { name: string; writable?: boolean; signer?: boolean; address?: string };
      assert.equal(ix.keys[i].isWritable, !!acc.writable, `${name}.${acc.name} writable`);
      assert.equal(ix.keys[i].isSigner, !!acc.signer, `${name}.${acc.name} signer`);
      if (acc.address) assert.equal(ix.keys[i].pubkey.toBase58(), acc.address, `${name}.${acc.name} address`);
    });
    const named = Object.fromEntries(def.accounts.map((a, i) => [toCamel(a.name), ix.keys[i].pubkey.toBase58()]));
    assert.equal(named.rule, rulePda(pm).toBase58());
    assert.equal(named.pmMarket, pm.toBase58());
    assert.equal(named.authority, authorityPda().toBase58());
    const dec = coder.instruction.decode(ix.data);
    assert.equal(dec?.name, name);
  }
  const dec = coder.instruction.decode(encodeSettleAttestedData(-3_500_000n, 1_800_000_000n))!;
  const args = dec.data as { value_e6: BN; observed_at: BN };
  assert.equal(args.value_e6.toString(), "-3500000");
  assert.equal(args.observed_at.toString(), "1800000000");
});

test("rule size, settled fields and Config/Market read-back match the IDL coders", async () => {
  const p = rainMarket(nairobi, "2026-11-28", { precipitationProbabilityMax: 50, temperatureMax: 25 });
  const pm = pmMarketPda(p.marketId);
  const creator = Keypair.generate().publicKey;
  const fields = {
    pm_market: pm,
    market_id: new BN(p.marketId.toString()),
    creator,
    city: p.city,
    lat_e2: p.latE2,
    lon_e2: p.lonE2,
    metric: { RainMm: {} },
    comparison: { AtLeast: {} },
    threshold_e6: new BN(1_000_000),
    date: p.dateNum,
    end_ts: new BN(p.endTs),
    settle_after: new BN(p.settleAfter),
    feed_hash: [...p.feedHash],
    fallback_yes: false,
    status: { Settled: {} },
    settled_value_e6: new BN(-3_500_000),
    yes_won: true,
    bump: 254,
  };
  const buf = await coder.accounts.encode("MarketRule", fields);
  assert.ok(buf.subarray(0, 8).equals(MARKET_RULE_DISCRIMINATOR));
  const r = decodeRule(buf);
  assert.equal(r.status, 1);
  assert.equal(r.settledValueE6, -3_500_000n);
  assert.equal(r.yesWon, true);
  // The longest city label (32 bytes) fills MarketRule exactly: 198 bytes on-chain.
  const longest = await coder.accounts.encode("MarketRule", { ...fields, city: "x".repeat(32) });
  assert.equal(longest.length, MARKET_RULE_SIZE);

  const attester = Keypair.generate().publicKey;
  const cfg = await coder.accounts.encode("Config", { admin: creator, attester, bump: 1 });
  assert.ok(configAttester(cfg).equals(attester));

  const zero = new BN(0);
  const name = [...Buffer.from(p.name)].concat(new Array(64 - Buffer.byteLength(p.name)).fill(0));
  const market = (resolved: boolean, side: number) =>
    pmCoder.accounts.encode("Market", {
      authority: authorityPda(), market_id: zero, collateral_mint: pm, yes_mint: pm, no_mint: pm, vault: pm,
      start_ts: zero, end_ts: zero, l_zero: zero, reserve_yes: zero, reserve_no: zero, last_accrual_ts: zero,
      cum_yes_per_share: zero, cum_no_per_share: zero, total_yes_distributed: zero, total_no_distributed: zero,
      total_lp_shares: zero, resolved, winning_side: side, bump: 1, name,
      initial_price_bps: 5000, group: pm, unclaimed_excess_yes: zero, unclaimed_excess_no: zero,
    });
  // pm-AMM's winning_side byte: 0 unresolved, 1 = YES (seen on devnet in the settle proof), 2 = NO.
  assert.deepEqual(pmMarketResolution(await market(true, 1)), { resolved: true, side: 1, yesWon: true });
  assert.deepEqual(pmMarketResolution(await market(true, 2)), { resolved: true, side: 2, yesWon: false });
  assert.equal(pmMarketResolution(await market(false, 0)).resolved, false);
  assert.equal(pmResolvedTo(await market(true, 1), true), true);
  assert.equal(pmResolvedTo(await market(true, 1), false), false);
  assert.equal(pmResolvedTo(await market(true, 2), false), true);
  assert.equal(pmResolvedTo(await market(true, 0), false), false, "0 is not NO");
  assert.equal(pmResolvedTo(await market(false, 1), true), false, "unresolved");
  assert.equal(pmMarketName(await market(false, 0)), "Will it rain in Nairobi on Sat 28 Nov?");
});
