// The public data source each market pins, rebuilt for display. Mirrors keeper/src/feeds.ts exactly (the keeper hashes
// these URLs into the on-chain feed id); tests/sources.test.mjs pins the same Nairobi URL the oracle spike used.

import type { Metric } from "./decode.ts";

const DAILY_FIELD: Record<Exclude<Metric, "FxPerUsd">, string> = {
  RainMm: "precipitation_sum",
  TempMaxC: "temperature_2m_max",
  TempMinC: "temperature_2m_min",
};

/** Open-Meteo archive URL for one place, one local day, one daily field (ECMWF IFS model). */
export function weatherUrl(place: { lat: number; lon: number; tz: string }, date: string, metric: Exclude<Metric, "FxPerUsd">): string {
  return (
    `https://archive-api.open-meteo.com/v1/archive?latitude=${place.lat.toFixed(2)}&longitude=${place.lon.toFixed(2)}` +
    `&start_date=${date}&end_date=${date}&daily=${DAILY_FIELD[metric]}&timezone=${encodeURIComponent(place.tz)}&models=ecmwf_ifs`
  );
}

/** Frankfurter v2: units of `currency` per 1 USD as published for `date` (or the latest earlier publication). */
export function fxUrl(currency: string, date: string): string {
  return `https://api.frankfurter.dev/v2/rates?base=USD&quotes=${currency}&date=${date}`;
}

/** 20261204 → "2026-12-04". */
export function isoDate(yyyymmdd: number): string {
  const s = String(yyyymmdd).padStart(8, "0");
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}
