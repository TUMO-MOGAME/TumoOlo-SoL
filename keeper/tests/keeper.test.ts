import { test } from "node:test";
import assert from "node:assert/strict";
import { CITIES, cityById } from "../src/cities.ts";
import { feedHash, fxUrl, weatherFeed, weatherUrl } from "../src/feeds.ts";
import { marketId } from "../src/marketId.ts";
import { fxMarket, fxThresholdE6, heatMarket, MAX_NAME_BYTES, MAX_SETTLE_GAP_S, planDay, rainMarket } from "../src/templates.ts";
import { addDays, localDayStart, shortDay, yyyymmdd } from "../src/time.ts";

const nairobi = cityById("nairobi")!;
const iso = (s: number) => new Date(s * 1000).toISOString();

// ---------- cities ----------

test("about 40 launch cities, each valid", () => {
  assert.ok(CITIES.length >= 40, `${CITIES.length} cities`);
  assert.equal(new Set(CITIES.map((c) => c.id)).size, CITIES.length, "unique ids");
  assert.equal(new Set(CITIES.map((c) => c.name)).size, CITIES.length, "unique names (they feed the market id)");
  for (const c of CITIES) {
    assert.match(c.id, /^[a-z0-9-]+$/, c.id);
    assert.ok(Buffer.byteLength(c.name) <= 32, `${c.id}: on-chain label ≤ 32 bytes`);
    assert.ok(Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180, c.id);
    assert.equal(Math.round(c.lat * 100) / 100, c.lat, `${c.id}: 2 decimals`);
    assert.equal(Math.round(c.lon * 100) / 100, c.lon, `${c.id}: 2 decimals`);
    assert.match(c.currency, /^[A-Z]{3}$/, c.id);
    assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: c.tz }), `${c.id}: IANA tz ${c.tz}`);
  }
  const continents = new Set(CITIES.map((c) => c.tz.split("/")[0]));
  for (const k of ["Africa", "Asia", "America", "Europe", "Australia"]) assert.ok(continents.has(k), k);
});

// ---------- time ----------

test("local day start honours each timezone, including DST", () => {
  assert.equal(iso(localDayStart("2026-12-04", "Africa/Nairobi")), "2026-12-03T21:00:00.000Z"); // UTC+3
  assert.equal(iso(localDayStart("2026-12-04", "Australia/Sydney")), "2026-12-03T13:00:00.000Z"); // AEDT +11
  assert.equal(iso(localDayStart("2026-07-01", "America/New_York")), "2026-07-01T04:00:00.000Z"); // EDT
  assert.equal(iso(localDayStart("2026-12-04", "America/New_York")), "2026-12-04T05:00:00.000Z"); // EST
  assert.equal(iso(localDayStart("2026-03-08", "America/New_York")), "2026-03-08T05:00:00.000Z"); // DST starts 02:00 that day
  assert.equal(iso(localDayStart("2026-12-04", "Asia/Kolkata")), "2026-12-03T18:30:00.000Z"); // +5:30
});

test("date helpers", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(yyyymmdd("2026-12-04"), 20261204);
  assert.equal(shortDay("2026-12-04"), "Fri 4 Dec");
});

// ---------- feeds ----------

test("weather URL and feed id match the spike's pinned job exactly", () => {
  const url = weatherUrl(nairobi, "2026-11-28", "RainMm");
  assert.equal(
    url,
    "https://archive-api.open-meteo.com/v1/archive?latitude=-1.29&longitude=36.82&start_date=2026-11-28&end_date=2026-11-28&daily=precipitation_sum&timezone=Africa%2FNairobi&models=ecmwf_ifs",
  );
  // spikes/oracle/quote-results.json
  assert.equal(
    feedHash(weatherFeed(nairobi, "2026-11-28", "RainMm")).toString("hex"),
    "82da2ce3106be1a183cd42a13849c35bfac94e120d2430f6ba35bd20b8639999",
  );
});

test("feed id changes with date, metric and place (the source is pinned)", () => {
  const base = feedHash(weatherFeed(nairobi, "2026-12-04", "RainMm")).toString("hex");
  assert.notEqual(base, feedHash(weatherFeed(nairobi, "2026-12-05", "RainMm")).toString("hex"));
  assert.notEqual(base, feedHash(weatherFeed(nairobi, "2026-12-04", "TempMaxC")).toString("hex"));
  assert.notEqual(base, feedHash(weatherFeed(cityById("lagos")!, "2026-12-04", "RainMm")).toString("hex"));
  assert.equal(base, feedHash(weatherFeed(nairobi, "2026-12-04", "RainMm")).toString("hex"));
});

test("FX URL uses Frankfurter v2 with the date pinned", () => {
  assert.equal(fxUrl("KES", "2026-12-04"), "https://api.frankfurter.dev/v2/rates?base=USD&quotes=KES&date=2026-12-04");
});

// ---------- market id: must equal the Rust program ----------

test("market id matches the program's hash (vector pinned in state.rs tests too)", () => {
  const id = marketId("Nairobi", 0, 0, 500n, 20261204);
  assert.equal(id, MARKET_ID_VECTOR);
  assert.notEqual(id, marketId("Nairobi", 0, 1, 500n, 20261204));
  assert.equal(marketId("São Paulo", 1, 0, -350n, 20261204), MARKET_ID_VECTOR_UTF8_NEG);
});

// ---------- templates ----------

const f = { precipitationProbabilityMax: 45, temperatureMax: 28.4 };

test("rain market: 1 mm threshold, opens at the forecast chance, ends before the day, settles after it", () => {
  const p = rainMarket(nairobi, "2026-12-04", f);
  assert.equal(p.name, "Will it rain in Nairobi on Fri 4 Dec?");
  assert.equal(p.thresholdE6, 1_000_000n);
  assert.equal(p.comparison, "AtLeast");
  assert.equal(p.initialPriceBps, 4500);
  assert.equal(iso(p.endTs), "2026-12-03T21:00:00.000Z");
  assert.equal(iso(p.settleAfter), "2026-12-05T05:00:00.000Z"); // local midnight + 8 h
  assert.equal(p.fallbackYes, false);
  assert.equal(p.marketId, marketId("Nairobi", 0, 0, 1_000_000n, 20261204));
});

test("rain opening price is clamped to 5–95%", () => {
  assert.equal(rainMarket(nairobi, "2026-12-04", { ...f, precipitationProbabilityMax: 0 }).initialPriceBps, 500);
  assert.equal(rainMarket(nairobi, "2026-12-04", { ...f, precipitationProbabilityMax: 100 }).initialPriceBps, 9500);
});

test("heat market: threshold is the forecast max rounded to a whole degree, opens at 50%", () => {
  const p = heatMarket(nairobi, "2026-12-04", f);
  assert.equal(p.name, "Will Nairobi reach 28 °C on Fri 4 Dec?");
  assert.equal(p.thresholdE6, 28_000_000n);
  assert.equal(p.initialPriceBps, 5000);
  assert.equal(heatMarket(nairobi, "2026-12-04", { ...f, temperatureMax: -3.6 }).thresholdE6, -4_000_000n);
});

test("FX threshold: 4 significant figures, ×1,000,000 (precise enough for strong currencies)", () => {
  assert.equal(fxThresholdE6(1382.22), 1_382_000_000n);
  assert.equal(fxThresholdE6(130.11), 130_100_000n);
  assert.equal(fxThresholdE6(17.3409), 17_340_000n);
  assert.equal(fxThresholdE6(0.77123), 771_200n);
  assert.equal(fxThresholdE6(0.9234), 923_400n);
  assert.equal(fxThresholdE6(18343), 18_340_000_000n);
  assert.equal(fxThresholdE6(0.0012345), 1_235n); // 4 s.f. capped at 6 decimals
});

test("FX market: none for USD cities; ends 00:00 UTC, settles next morning", () => {
  assert.equal(fxMarket(cityById("new-york")!, "2026-12-04", 1), null);
  const p = fxMarket(cityById("lagos")!, "2026-12-04", 1382.22)!;
  assert.equal(p.name, "Will 1 USD buy at least 1,382 NGN on Fri 4 Dec?");
  assert.equal(fxMarket(cityById("london")!, "2026-12-04", 0.77123)!.name, "Will 1 USD buy at least 0.7712 GBP on Fri 4 Dec?");
  assert.equal(p.metric, "FxPerUsd");
  assert.equal(iso(p.endTs), "2026-12-04T00:00:00.000Z");
  assert.equal(iso(p.settleAfter), "2026-12-05T06:00:00.000Z");
});

test("every city's plans satisfy the program's and pm-AMM's limits", () => {
  const ids = new Set<bigint>();
  for (const c of CITIES) {
    const plans = [rainMarket(c, "2026-12-04", f), heatMarket(c, "2026-12-04", f), fxMarket(c, "2026-12-04", 123.45)].filter(
      (p) => p !== null,
    );
    for (const p of plans) {
      assert.ok(Buffer.byteLength(p.name) >= 1 && Buffer.byteLength(p.name) <= MAX_NAME_BYTES, p.name);
      assert.ok(p.settleAfter >= p.endTs && p.settleAfter - p.endTs <= MAX_SETTLE_GAP_S, p.name);
      assert.ok(p.initialPriceBps >= 100 && p.initialPriceBps <= 9900, p.name);
      assert.ok(Math.abs(p.latE2) <= 9000 && Math.abs(p.lonE2) <= 18000, p.name);
      assert.equal(p.feedHash.length, 32);
      assert.ok(!ids.has(p.marketId), `duplicate id ${p.name}`);
      ids.add(p.marketId);
    }
  }
});

test("planDay: weather for every city with a forecast, one FX market per currency", () => {
  const forecasts = Object.fromEntries(CITIES.map((c) => [c.id, f]));
  const rates = Object.fromEntries(CITIES.map((c) => [c.currency, 1.2345]));
  const plans = planDay(CITIES, "2026-12-04", forecasts, rates);
  const currencies = new Set(CITIES.map((c) => c.currency).filter((c) => c !== "USD"));
  assert.equal(plans.filter((p) => p.metric === "FxPerUsd").length, currencies.size);
  assert.equal(plans.filter((p) => p.metric !== "FxPerUsd").length, CITIES.length * 2);
  const eur = plans.filter((p) => p.metric === "FxPerUsd" && p.name.includes(" EUR "));
  assert.equal(eur.length, 1);
  assert.equal(eur[0].cityId, "paris");
  // a city with no forecast just gets no weather markets
  assert.equal(planDay(CITIES, "2026-12-04", {}, {}).length, 0);
});

// Filled from the Rust implementation (programs/nearcast_resolver/src/state.rs, test `market_id_cross_language_vectors`).
const MARKET_ID_VECTOR = 6129400785351298637n;
const MARKET_ID_VECTOR_UTF8_NEG = 13664933933745424114n;
