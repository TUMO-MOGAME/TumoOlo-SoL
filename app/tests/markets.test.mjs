// Pure helpers behind the markets UI: account decoding, price, rule → sentence, data source, nearest city, tab filters.
// Node 24 strips the TypeScript types, so these import the real src/lib modules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createTranslator } from "next-intl";
import { CITIES } from "../src/content/cities.ts";
import { base58Encode, isBase58Address } from "../src/lib/base58.ts";
import {
  decodePmMarket, decodeRule, PM_MARKET_DISCRIMINATOR, RULE_ACCOUNT_SIZE, RULE_DISCRIMINATOR, METRICS, COMPARISONS, RULE_STATUSES,
} from "../src/lib/decode.ts";
import { exampleMarkets } from "../src/lib/fixtures.ts";
import { haversineKm, nearestCity } from "../src/lib/geo.ts";
import {
  belongsToCity, cityForRule, describe, filterTab, formatDay, formatE6, moveSinceOpen, movingToday, phase, sourceUrl, splitPercent, yesChance,
} from "../src/lib/markets.ts";
import { fxUrl, isoDate, weatherUrl } from "../src/lib/sources.ts";
import { splitDuration } from "../src/lib/time.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const en = json(join(here, "..", "src/content/messages/en.json"));
const t = createTranslator({ locale: "en", messages: en, namespace: "market" });
const city = (id) => CITIES.find((c) => c.id === id);

// ---- Borsh writers for test accounts ----
class W {
  constructor() { this.b = []; }
  u8(v) { this.b.push(v & 255); return this; }
  bytes(a) { this.b.push(...a); return this; }
  int(v, n, signed = false) {
    let x = BigInt(v);
    if (signed && x < 0n) x += 1n << BigInt(8 * n);
    for (let i = 0; i < n; i++) { this.b.push(Number(x & 255n)); x >>= 8n; }
    return this;
  }
  str(s) { const e = new TextEncoder().encode(s); this.int(e.length, 4); return this.bytes(e); }
  out(size) { const a = new Uint8Array(size ?? this.b.length); a.set(this.b); return a; }
}
const key = (n) => new Array(32).fill(0).map((_, i) => (i === 0 ? n : i));

function ruleBytes(o = {}) {
  const r = { city: "Nairobi", lat: -129, lon: 3682, metric: 0, cmp: 0, thr: 1_000_000, date: 20261204, end: 1_796_000_000, settle: 1_796_115_200, fb: 0, status: 0, val: 0, won: 0, ...o };
  return new W().bytes(RULE_DISCRIMINATOR).bytes(key(1)).int(42, 8).bytes(key(2)).str(r.city).int(r.lat, 4, true).int(r.lon, 4, true)
    .u8(r.metric).u8(r.cmp).int(r.thr, 8, true).int(r.date, 4).int(r.end, 8, true).int(r.settle, 8, true).bytes(new Array(32).fill(0xab))
    .u8(r.fb).u8(r.status).int(r.val, 8, true).u8(r.won).u8(255).out(RULE_ACCOUNT_SIZE);
}

const I80 = (x) => BigInt(Math.round(x * 2 ** 20)) << 28n; // x as I80F48
function pmBytes({ start = 1_795_900_000, end = 1_796_000_000, l0 = 10, x = 100, y = 100, resolved = 0, side = 0, name = "Will it rain?", bps = 5000 } = {}) {
  const w = new W().bytes(PM_MARKET_DISCRIMINATOR).bytes(key(9)).int(7, 8).bytes(key(3)).bytes(key(4)).bytes(key(5)).bytes(key(6))
    .int(start, 8, true).int(end, 8, true).int(I80(l0), 16).int(I80(x), 16).int(I80(y), 16).int(start, 8, true)
    .int(0, 16).int(0, 16).int(0, 8).int(0, 8).int(0, 16).u8(resolved).u8(side).u8(254);
  const nm = new Uint8Array(64); nm.set(new TextEncoder().encode(name));
  return w.bytes(nm).int(bps, 2).bytes(key(0)).int(0, 8).int(0, 8).out();
}

// ---- IDL consistency ----
test("app IDL copies match the repo's idls/", () => {
  for (const f of ["nearcast_resolver.json", "pm_amm.json"]) {
    assert.deepEqual(json(join(here, "..", "src/lib/idl", f)), json(join(repo, "idls", f)), f);
  }
});

test("decoder constants match the IDL (discriminators, enums, rule size)", () => {
  const r = json(join(repo, "idls/nearcast_resolver.json"));
  const p = json(join(repo, "idls/pm_amm.json"));
  assert.deepEqual([...RULE_DISCRIMINATOR], r.accounts.find((a) => a.name === "MarketRule").discriminator);
  assert.deepEqual([...PM_MARKET_DISCRIMINATOR], p.accounts.find((a) => a.name === "Market").discriminator);
  const variants = (n) => r.types.find((x) => x.name === n).type.variants.map((v) => v.name);
  assert.deepEqual([...METRICS], variants("Metric"));
  assert.deepEqual([...COMPARISONS], variants("Comparison"));
  assert.deepEqual([...RULE_STATUSES], variants("RuleStatus"));
  const SIZE = { pubkey: 32, u64: 8, i64: 8, i32: 4, u32: 4, u8: 1, bool: 1, string: 4 + 32 };
  const size = (ty) => (typeof ty === "string" ? SIZE[ty] : ty.array ? size(ty.array[0]) * ty.array[1] : 1);
  const fields = r.types.find((x) => x.name === "MarketRule").type.fields;
  assert.deepEqual(fields.map((f) => f.name), ["pm_market", "market_id", "creator", "city", "lat_e2", "lon_e2", "metric", "comparison", "threshold_e6", "date", "end_ts", "settle_after", "feed_hash", "fallback_yes", "status", "settled_value_e6", "yes_won", "bump"]);
  assert.equal(8 + fields.reduce((s, f) => s + size(f.type), 0), RULE_ACCOUNT_SIZE);
  const pmFields = p.types.find((x) => x.name === "Market").type.fields.map((f) => f.name);
  assert.deepEqual(pmFields.slice(0, 22), ["authority", "market_id", "collateral_mint", "yes_mint", "no_mint", "vault", "start_ts", "end_ts", "l_zero", "reserve_yes", "reserve_no", "last_accrual_ts", "cum_yes_per_share", "cum_no_per_share", "total_yes_distributed", "total_no_distributed", "total_lp_shares", "resolved", "winning_side", "bump", "name", "initial_price_bps"]);
});

// ---- decoding ----
test("decodeRule reads every field, including negatives", () => {
  const r = decodeRule("RuleAddr", ruleBytes({ metric: 2, cmp: 1, thr: -3_500_000, status: 1, val: -4_200_000, won: 1 }));
  assert.equal(r.pmMarket, base58Encode(key(1)));
  assert.equal(r.marketId, "42");
  assert.equal(r.city, "Nairobi");
  assert.equal(r.latE2, -129);
  assert.equal(r.lonE2, 3682);
  assert.equal(r.metric, "TempMinC");
  assert.equal(r.comparison, "Below");
  assert.equal(r.thresholdE6, -3_500_000);
  assert.equal(r.date, 20261204);
  assert.equal(r.endTs, 1_796_000_000);
  assert.equal(r.settleAfter, 1_796_115_200);
  assert.equal(r.feedHash, "ab".repeat(32));
  assert.equal(r.fallbackYes, false);
  assert.equal(r.status, "Settled");
  assert.equal(r.settledValueE6, -4_200_000);
  assert.equal(r.yesWon, true);
});

test("decodeRule rejects other accounts and bad enums", () => {
  const wrong = ruleBytes(); wrong[0] ^= 1;
  assert.throws(() => decodeRule("x", wrong), /wrong account type/);
  assert.throws(() => decodeRule("x", ruleBytes({ metric: 9 })), /enum/);
  assert.throws(() => decodeRule("x", ruleBytes().subarray(0, 60)), /too short/);
});

test("decodePmMarket reads reserves (I80F48), time, name and opening price", () => {
  const m = decodePmMarket("Mkt", pmBytes({ x: 120.5, y: 80.25, l0: 12.75, resolved: 1, side: 1, bps: 7100 }));
  assert.equal(m.authority, base58Encode(key(9)));
  assert.equal(m.startTs, 1_795_900_000);
  assert.equal(m.endTs, 1_796_000_000);
  assert.equal(m.reserveYes, 120.5);
  assert.equal(m.reserveNo, 80.25);
  assert.equal(m.lZero, 12.75);
  assert.equal(m.resolved, true);
  assert.equal(m.winningSide, 1);
  assert.equal(m.name, "Will it rain?");
  assert.equal(m.initialPriceBps, 7100);
});

test("base58 encodes leading zeros and known values", () => {
  assert.equal(base58Encode(new Uint8Array(32)), "11111111111111111111111111111111");
  assert.equal(base58Encode([0, 0, 1]), "112");
  assert.equal(base58Encode(RULE_DISCRIMINATOR).length > 0, true);
  assert.ok(isBase58Address("CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX"));
  assert.ok(!isBase58Address("example-lagos-rainmm"));
  assert.ok(!isBase58Address("0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"));
});

// ---- price ----
const NOW = 1_795_000_000;
const mk = (rule = {}, pm = {}) => ({
  rule: { address: "r", pmMarket: "p", marketId: "1", creator: "", city: "Nairobi", latE2: -129, lonE2: 3682, metric: "RainMm", comparison: "AtLeast", thresholdE6: 1_000_000, date: 20261204, endTs: NOW + 3600, settleAfter: NOW + 90000, feedHash: "", fallbackYes: false, status: "Open", settledValueE6: 0, yesWon: false, ...rule },
  pm: pm === null ? null : { address: "p", authority: "", startTs: NOW - 3600, endTs: NOW + 3600, lZero: 10, reserveYes: 100, reserveNo: 100, resolved: false, winningSide: 0, name: "", initialPriceBps: 5000, ...pm },
  example: false,
});

test("price: equal reserves = 50%; fewer YES tokens in the pool = YES more likely", () => {
  assert.ok(Math.abs(yesChance(mk(), NOW) - 0.5) < 1e-6);
  const lEff = 10 * Math.sqrt(3600);
  // price = Φ((y − x)/L_eff): y − x = L_eff → Φ(1) ≈ 0.8413
  assert.ok(Math.abs(yesChance(mk({}, { reserveYes: 100, reserveNo: 100 + lEff }), NOW) - 0.8413) < 1e-3);
  assert.ok(yesChance(mk({}, { reserveYes: 200 }), NOW) < 0.5);
});

test("price: settled markets show the outcome; missing pool = no price", () => {
  assert.equal(yesChance(mk({ status: "Settled", yesWon: true }), NOW), 1);
  assert.equal(yesChance(mk({ status: "FallbackResolved", yesWon: false }), NOW), 0);
  assert.equal(yesChance(mk({}, null), NOW), null);
  assert.deepEqual(splitPercent(0.6449), { yes: 64, no: 36 });
  assert.deepEqual(splitPercent(0.999), { yes: 100, no: 0 });
});

test("phase: open → closed at end_ts → settled / fallback", () => {
  assert.equal(phase(mk(), NOW), "open");
  assert.equal(phase(mk(), NOW + 3600), "closed");
  assert.equal(phase(mk({ status: "Settled" }), NOW), "settled");
  assert.equal(phase(mk({ status: "FallbackResolved" }), NOW), "fallback");
});

test("moveSinceOpen is in whole percentage points", () => {
  assert.equal(moveSinceOpen(mk({}, { initialPriceBps: 4000 }), NOW), 10);
  assert.equal(moveSinceOpen(mk({}, null), NOW), null);
});

// ---- rule → sentence ----
const sentence = (rule) => {
  const d = describe(mk(rule).rule, CITIES, "en");
  return { q: t(d.questionKey, d.values), rule: t(d.ruleKey, d.values) };
};

test("rule → plain words: rain, heat, cold and currency", () => {
  assert.equal(sentence({}).rule, "YES if at least 1 mm of rain falls in Nairobi on Fri 4 Dec, local time.");
  assert.equal(sentence({}).q, "Will at least 1 mm of rain fall in Nairobi on Fri 4 Dec?");
  assert.equal(sentence({ metric: "TempMaxC", thresholdE6: 28_000_000 }).q, "Will Nairobi reach 28 °C on Fri 4 Dec?");
  assert.equal(sentence({ metric: "TempMinC", comparison: "Below", thresholdE6: -2_500_000, city: "London", latE2: 5151, lonE2: -13 }).rule,
    "YES if the lowest temperature in London on Fri 4 Dec, local time, is below -2.5 °C.");
  assert.equal(sentence({ metric: "FxPerUsd", thresholdE6: 1_382_000_000, city: "Lagos" }).rule,
    "YES if 1 US dollar buys at least 1,382 NGN in the rate published for Fri 4 Dec (UTC).");
  assert.equal(sentence({ metric: "FxPerUsd", thresholdE6: 771_200, city: "London" }).q, "Will 1 US dollar buy at least 0.7712 GBP on Fri 4 Dec?");
});

test("every metric × comparison has a question, a rule and a unit in en.json", () => {
  for (const m of METRICS) {
    for (const c of COMPARISONS) {
      assert.ok(en.market.question[m][c] && en.market.rule[m][c], `${m}.${c}`);
    }
    assert.ok(en.market.units[m] && en.market.metric[m], m);
  }
});

test("number and date formatting", () => {
  assert.equal(formatE6(1_000_000, "en"), "1");
  assert.equal(formatE6(16_250_500_000, "en"), "16,250.5");
  assert.equal(formatDay(20261204, "en"), "Fri 4 Dec");
  assert.equal(isoDate(20261204), "2026-12-04");
  assert.deepEqual(splitDuration(90061), { d: 1, h: 1, m: 1, s: 1 });
  assert.deepEqual(splitDuration(-5), { d: 0, h: 0, m: 0, s: 0 });
});

// ---- data source ----
test("weather source URL is byte-identical to the one the oracle spike pinned", () => {
  const pinned = readFileSync(join(repo, "spikes/oracle/openmeteo-url.txt"), "utf8").trim();
  assert.equal(weatherUrl({ lat: -1.29, lon: 36.82, tz: "Africa/Nairobi" }, "2026-11-28", "RainMm"), pinned);
  assert.equal(sourceUrl(mk({ date: 20261128 }).rule, CITIES), pinned);
});

test("source URL builders mirror keeper/src/feeds.ts", () => {
  const keeper = readFileSync(join(repo, "keeper/src/feeds.ts"), "utf8");
  for (const fragment of [
    "https://archive-api.open-meteo.com/v1/archive?latitude=${",
    "&start_date=${date}&end_date=${date}&daily=${DAILY_FIELD[metric]}&timezone=${encodeURIComponent(",
    "&models=ecmwf_ifs",
    "https://api.frankfurter.dev/v2/rates?base=USD&quotes=${currency}&date=${date}",
    'RainMm: "precipitation_sum"', 'TempMaxC: "temperature_2m_max"', 'TempMinC: "temperature_2m_min"',
  ]) assert.ok(keeper.includes(fragment), `keeper feeds.ts changed: ${fragment}`);
  assert.equal(fxUrl("KES", "2026-12-04"), "https://api.frankfurter.dev/v2/rates?base=USD&quotes=KES&date=2026-12-04");
  assert.equal(sourceUrl(mk({ metric: "FxPerUsd", city: "Paris", latE2: 4886, lonE2: 235 }).rule, CITIES), fxUrl("EUR", "2026-12-04"));
});

// ---- nearest city ----
test("haversine distance and nearest city", () => {
  assert.ok(Math.abs(haversineKm(51.51, -0.13, 48.86, 2.35) - 343) < 5); // London–Paris
  assert.equal(nearestCity(CITIES, -1.3, 36.9).id, "nairobi");
  assert.equal(nearestCity(CITIES, -33.95, 18.6).id, "cape-town");
  assert.equal(nearestCity(CITIES, 40.8, -73.9).id, "new-york");
  assert.equal(nearestCity(CITIES, -26.1, 28.2).id, "johannesburg"); // Pretoria-ish, not Cape Town
  assert.equal(nearestCity(CITIES, 35.6, 139.8).id, "tokyo");
});

// ---- city membership and tabs ----
test("a city's markets: its weather plus the FX market for its currency", () => {
  const paris = mk({ metric: "FxPerUsd", city: "Paris", latE2: 4886, lonE2: 235 });
  assert.ok(belongsToCity(paris, city("berlin"), CITIES)); // EUR market is labelled Paris
  assert.ok(!belongsToCity(paris, city("london"), CITIES));
  assert.ok(belongsToCity(mk(), city("nairobi"), CITIES));
  assert.ok(!belongsToCity(mk(), city("lagos"), CITIES));
  assert.equal(cityForRule({ city: "Unknown", latE2: 652, lonE2: 338 }, CITIES)?.id, "lagos");
});

test("tabs filter and order markets", () => {
  const a = mk({ address: "a", endTs: NOW + 100 });
  const b = mk({ address: "b", endTs: NOW + 50, metric: "FxPerUsd" }, { startTs: NOW });
  const c = mk({ address: "c", endTs: NOW - 1 }); // closed
  const d = mk({ address: "d", city: "Lagos", latE2: 652, lonE2: 338, endTs: NOW + 10 }, { initialPriceBps: 2000 });
  const all = [a, b, c, d];
  const ids = (xs) => xs.map((m) => m.rule.address);
  assert.deepEqual(ids(filterTab(all, "live", NOW, undefined, CITIES)), ["d", "b", "a"]);
  assert.deepEqual(ids(filterTab(all, "weather", NOW, undefined, CITIES)), ["d", "a"]);
  assert.deepEqual(ids(filterTab(all, "currency", NOW, undefined, CITIES)), ["b"]);
  assert.deepEqual(ids(filterTab(all, "nearMe", NOW, city("nairobi"), CITIES)), ["b", "a", "c"]);
  assert.deepEqual(filterTab(all, "nearMe", NOW, undefined, CITIES), []);
  assert.equal(ids(filterTab(all, "new", NOW, undefined, CITIES))[0], "b");
  assert.deepEqual(ids(movingToday(all, NOW, city("nairobi"), CITIES)), ["d"]);
});

test("example markets are open, priced, sourced and clearly not on-chain", () => {
  const xs = exampleMarkets(NOW);
  assert.ok(xs.length >= 25);
  for (const m of xs) {
    assert.ok(m.example && m.rule.address.startsWith("example-"));
    assert.equal(phase(m, NOW), "open");
    const p = yesChance(m, NOW);
    assert.ok(p > 0.03 && p < 0.97, `${m.rule.address} ${p}`);
    assert.ok(sourceUrl(m.rule, CITIES));
  }
  assert.equal(new Set(xs.map((m) => m.rule.address)).size, xs.length);
});
