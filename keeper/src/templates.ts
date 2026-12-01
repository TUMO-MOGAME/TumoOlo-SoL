// Market templates (plan §5). Pure functions: forecast/rate in, the full on-chain market plan out.
// Thresholds come from the current forecast or rate so each market opens close to 50/50.

import type { City } from "./cities.ts";
import { feedHash, fxFeed, METRIC, weatherFeed, type MetricName, type OracleFeed } from "./feeds.ts";
import { COMPARISON, marketId, type ComparisonName } from "./marketId.ts";
import { localDayEnd, localDayStart, shortDay, yyyymmdd } from "./time.ts";

/** Settle no earlier than this long after the local day ends (Open-Meteo archive updates every ~6 h). */
export const WEATHER_SETTLE_MARGIN_S = 8 * 3600;
/** FX: settle the morning after (UTC), once the day's rate is published. */
export const FX_SETTLE_HOUR_UTC = 6;
/** Mirrors the program: settle_after - end_ts must be ≤ 7 days. */
export const MAX_SETTLE_GAP_S = 7 * 24 * 3600;
/** pm-AMM: market name 1..64 bytes; initial price 100..9900 bps. */
export const MAX_NAME_BYTES = 64;
const MIN_BPS = 500;
const MAX_BPS = 9500;

export type WeatherForecast = { precipitationProbabilityMax: number; temperatureMax: number };

export type MarketPlan = {
  cityId: string;
  city: string;
  latE2: number;
  lonE2: number;
  metric: MetricName;
  metricIndex: number;
  comparison: ComparisonName;
  comparisonIndex: number;
  thresholdE6: bigint;
  date: string;
  dateNum: number;
  /** Trading ends (pm-AMM end_ts): before the measured day starts, so nobody trades on the result. */
  endTs: number;
  settleAfter: number;
  feed: OracleFeed;
  feedHash: Buffer;
  fallbackYes: boolean;
  name: string;
  initialPriceBps: number;
  marketId: bigint;
};

const clampBps = (bps: number) => Math.min(MAX_BPS, Math.max(MIN_BPS, Math.round(bps)));

function fitName(name: string): string {
  let n = name;
  while (Buffer.byteLength(n, "utf8") > MAX_NAME_BYTES) n = n.slice(0, -2) + "…";
  return n;
}

function plan(
  city: City,
  date: string,
  metric: MetricName,
  comparison: ComparisonName,
  thresholdE6: bigint,
  endTs: number,
  settleAfter: number,
  feed: OracleFeed,
  name: string,
  initialPriceBps: number,
): MarketPlan {
  const dateNum = yyyymmdd(date);
  return {
    cityId: city.id,
    city: city.name,
    latE2: Math.round(city.lat * 100),
    lonE2: Math.round(city.lon * 100),
    metric,
    metricIndex: METRIC[metric],
    comparison,
    comparisonIndex: COMPARISON[comparison],
    thresholdE6,
    date,
    dateNum,
    endTs,
    settleAfter,
    feed,
    feedHash: feedHash(feed),
    fallbackYes: false, // "If the data never arrives, this market resolves NO" (research §4.3)
    name: fitName(name),
    initialPriceBps: clampBps(initialPriceBps),
    marketId: marketId(city.name, METRIC[metric], COMPARISON[comparison], thresholdE6, dateNum),
  };
}

/** "Will it rain in Nairobi on Fri 4 Dec?" YES if at least 1.0 mm falls that local day. Opens at the forecast chance. */
export function rainMarket(city: City, date: string, f: WeatherForecast): MarketPlan {
  const start = localDayStart(date, city.tz);
  return plan(
    city, date, "RainMm", "AtLeast", 1_000_000n, start, localDayEnd(date, city.tz) + WEATHER_SETTLE_MARGIN_S,
    weatherFeed(city, date, "RainMm"),
    `Will it rain in ${city.name} on ${shortDay(date)}?`,
    f.precipitationProbabilityMax * 100,
  );
}

/** "Will Nairobi reach 28 °C on Fri 4 Dec?" Threshold = forecast max rounded to a whole degree, so it opens near 50/50. */
export function heatMarket(city: City, date: string, f: WeatherForecast): MarketPlan {
  const t = Math.round(f.temperatureMax);
  const start = localDayStart(date, city.tz);
  return plan(
    city, date, "TempMaxC", "AtLeast", BigInt(t) * 1_000_000n, start, localDayEnd(date, city.tz) + WEATHER_SETTLE_MARGIN_S,
    weatherFeed(city, date, "TempMaxC"),
    `Will ${city.name} reach ${t} °C on ${shortDay(date)}?`,
    5000,
  );
}

/** Rounds to 4 significant figures, as ×1,000,000 fixed point. 1382.22 → 1_382_000_000n, 0.77123 → 771_200n. */
export function fxThresholdE6(rate: number): bigint {
  const mag = Math.floor(Math.log10(Math.abs(rate)));
  const digits = 3 - mag; // decimals to keep for 4 s.f. (negative = round to tens, hundreds…)
  const scaled = Math.round(rate * Math.pow(10, digits)); // integer with 4 significant digits
  return digits <= 6 ? BigInt(scaled) * 10n ** BigInt(6 - digits) : BigInt(Math.round(scaled / Math.pow(10, digits - 6)));
}

/** "Will 1 USD buy at least 1,382 NGN on Fri 4 Dec?" Threshold = today's rate (4 s.f.), so it opens near 50/50. */
export function fxMarket(city: City, date: string, currentRate: number): MarketPlan | null {
  if (city.currency === "USD") return null;
  const thresholdE6 = fxThresholdE6(currentRate);
  const shown = (Number(thresholdE6) / 1e6).toLocaleString("en-US", { maximumSignificantDigits: 4 });
  const [y, m, d] = date.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d) / 1000; // 00:00 UTC on the day
  return plan(
    city, date, "FxPerUsd", "AtLeast", thresholdE6, start, start + 24 * 3600 + FX_SETTLE_HOUR_UTC * 3600,
    fxFeed(city.currency, date),
    `Will 1 USD buy at least ${shown} ${city.currency} on ${shortDay(date)}?`,
    5000,
  );
}

/**
 * All markets for one day. Weather markets per city (when a forecast exists); one FX market per currency, labelled
 * with the first launch city that uses it (the app shows it to every city with that currency).
 */
export function planDay(
  cities: readonly City[],
  date: string,
  forecasts: Record<string, WeatherForecast | undefined>,
  rates: Record<string, number | undefined>,
): MarketPlan[] {
  const out: MarketPlan[] = [];
  const fxDone = new Set<string>();
  for (const city of cities) {
    const f = forecasts[city.id];
    if (f) out.push(rainMarket(city, date, f), heatMarket(city, date, f));
    const rate = rates[city.currency];
    if (rate && !fxDone.has(city.currency)) {
      const fx = fxMarket(city, date, rate);
      if (fx) {
        out.push(fx);
        fxDone.add(city.currency);
      }
    }
  }
  return out;
}
