// The exact data jobs a market pins at creation. The Switchboard feed id is the hash of this definition, so the
// URL (place, date, model, timezone) and the JSON path are frozen into the market and nobody can swap the source.

import { FeedHash } from "@switchboard-xyz/common";
import type { City } from "./cities.ts";

export const METRIC = { RainMm: 0, TempMaxC: 1, TempMinC: 2, FxPerUsd: 3 } as const;
export type MetricName = keyof typeof METRIC;

const DAILY_FIELD: Record<Exclude<MetricName, "FxPerUsd">, string> = {
  RainMm: "precipitation_sum",
  TempMaxC: "temperature_2m_max",
  TempMinC: "temperature_2m_min",
};

/** Open-Meteo archive URL for one city, one local day, one daily field (ECMWF IFS model). */
export function weatherUrl(city: Pick<City, "lat" | "lon" | "tz">, date: string, metric: Exclude<MetricName, "FxPerUsd">): string {
  return (
    `https://archive-api.open-meteo.com/v1/archive?latitude=${city.lat.toFixed(2)}&longitude=${city.lon.toFixed(2)}` +
    `&start_date=${date}&end_date=${date}&daily=${DAILY_FIELD[metric]}&timezone=${encodeURIComponent(city.tz)}&models=ecmwf_ifs`
  );
}

/** Frankfurter v2: units of `currency` per 1 USD as published for `date` (or the latest earlier publication). */
export function fxUrl(currency: string, date: string): string {
  return `https://api.frankfurter.dev/v2/rates?base=USD&quotes=${currency}&date=${date}`;
}

export type OracleFeed = {
  name: string;
  minJobResponses: number;
  minOracleSamples: number;
  maxJobRangePct: number;
  jobs: { tasks: object[] }[];
};

function singleSourceFeed(name: string, url: string, path: string): OracleFeed {
  return {
    name,
    minJobResponses: 1,
    minOracleSamples: 1,
    maxJobRangePct: 0,
    jobs: [{ tasks: [{ httpTask: { url } }, { jsonParseTask: { path } }] }],
  };
}

export function weatherFeed(city: Pick<City, "lat" | "lon" | "tz">, date: string, metric: Exclude<MetricName, "FxPerUsd">): OracleFeed {
  const name = metric === "RainMm" ? "nearcast rain" : metric === "TempMaxC" ? "nearcast tmax" : "nearcast tmin";
  return singleSourceFeed(name, weatherUrl(city, date, metric), `$.daily.${DAILY_FIELD[metric]}[0]`);
}

export function fxFeed(currency: string, date: string): OracleFeed {
  return singleSourceFeed("nearcast fx", fxUrl(currency, date), "$[0].rate");
}

/** 32-byte Switchboard feed id of a feed definition (what the program pins as `feed_hash`). */
export function feedHash(feed: OracleFeed): Buffer {
  return FeedHash.computeOracleFeedId(feed as Parameters<typeof FeedHash.computeOracleFeedId>[0]);
}
