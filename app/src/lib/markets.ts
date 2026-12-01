// Pure market logic for the UI: price, phase, which city a market belongs to, tab filters, and the message keys and
// values that turn a rule into plain words. No I/O and no React, so tests/markets.test.mjs covers all of it.

import { priceFromReserves } from "@pm-amm/sdk/math";
import type { City } from "../content/cities.ts";
import type { PmMarket, Rule } from "./decode.ts";
import { fxUrl, isoDate, weatherUrl } from "./sources.ts";

export type Market = {
  rule: Rule;
  /** The pm-AMM market account; null if it couldn't be read. */
  pm: PmMarket | null;
  /** A built-in example shown when devnet has no markets (never on-chain). */
  example: boolean;
};

export const TABS = ["nearMe", "live", "closingSoon", "new", "weather", "currency"] as const;
export type Tab = (typeof TABS)[number];
export const isTab = (s: unknown): s is Tab => typeof s === "string" && (TABS as readonly string[]).includes(s);

export type Phase = "open" | "closed" | "settled" | "fallback";

/** Which listed city a rule is about: by its on-chain label, else by its coordinates. */
export function cityForRule<C extends City>(rule: Pick<Rule, "city" | "latE2" | "lonE2">, cities: readonly C[]): C | undefined {
  return (
    cities.find((c) => c.name === rule.city) ??
    cities.find((c) => Math.round(c.lat * 100) === rule.latE2 && Math.round(c.lon * 100) === rule.lonE2)
  );
}

/** A city's markets: its weather markets, plus the FX market for its currency (labelled with any city using it). */
export function belongsToCity(m: Market, city: City, cities: readonly City[]): boolean {
  const home = cityForRule(m.rule, cities);
  if (!home) return false;
  if (m.rule.metric === "FxPerUsd") return city.currency !== "USD" && home.currency === city.currency;
  return home.id === city.id;
}

export function phase(m: Market, nowS: number): Phase {
  if (m.rule.status === "Settled") return "settled";
  if (m.rule.status === "FallbackResolved") return "fallback";
  return nowS < m.rule.endTs ? "open" : "closed";
}

export const isOpen = (m: Market, nowS: number) => phase(m, nowS) === "open";

/**
 * Chance of YES, 0..1. Resolved markets are 1 or 0. Otherwise pm-AMM's price from the reserves, with the dynamic
 * liquidity L_eff = L0·√(time left), as in spikes/pm-amm-quickstart/flow.cjs `state()`.
 */
export function yesChance(m: Market, nowS: number): number | null {
  const p = phase(m, nowS);
  if (p === "settled" || p === "fallback") return m.rule.yesWon ? 1 : 0;
  if (!m.pm) return null;
  if (m.pm.resolved) return m.pm.winningSide === 1 ? 1 : 0;
  const lEff = m.pm.lZero * Math.sqrt(Math.max(m.pm.endTs - nowS, 1));
  if (!(lEff > 0)) return null;
  return priceFromReserves(m.pm.reserveYes, m.pm.reserveNo, lEff);
}

/** Percentage points moved since the market opened (positive = towards YES). */
export function moveSinceOpen(m: Market, nowS: number): number | null {
  const p = yesChance(m, nowS);
  if (p === null || !m.pm) return null;
  return Math.round(p * 100) - Math.round(m.pm.initialPriceBps / 100);
}

/** Whole-number YES / NO percentages that always add up to 100. */
export function splitPercent(chance: number): { yes: number; no: number } {
  const yes = Math.min(100, Math.max(0, Math.round(chance * 100)));
  return { yes, no: 100 - yes };
}

const byEnd = (a: Market, b: Market) => a.rule.endTs - b.rule.endTs;
const startOf = (m: Market) => m.pm?.startTs ?? m.rule.endTs;

/** Markets for a home-page tab. `nearMe` is the selected city's markets (open first, then soonest to close). */
export function filterTab(markets: readonly Market[], tab: Tab, nowS: number, city: City | undefined, cities: readonly City[]): Market[] {
  const open = markets.filter((m) => isOpen(m, nowS));
  switch (tab) {
    case "nearMe": {
      if (!city) return [];
      const mine = markets.filter((m) => belongsToCity(m, city, cities));
      return [...mine.filter((m) => isOpen(m, nowS)).sort(byEnd), ...mine.filter((m) => !isOpen(m, nowS)).sort((a, b) => b.rule.endTs - a.rule.endTs)];
    }
    case "live":
      return [...open].sort(byEnd);
    case "closingSoon":
      return [...open].sort(byEnd).slice(0, 12);
    case "new":
      return [...markets].sort((a, b) => startOf(b) - startOf(a)).slice(0, 24);
    case "weather":
      return open.filter((m) => m.rule.metric !== "FxPerUsd").sort(byEnd);
    case "currency":
      return open.filter((m) => m.rule.metric === "FxPerUsd").sort(byEnd);
  }
}

/** "Moving today": other places' open markets, biggest move since opening first. */
export function movingToday(markets: readonly Market[], nowS: number, exclude: City | undefined, cities: readonly City[], limit = 8): Market[] {
  return markets
    .filter((m) => isOpen(m, nowS) && !(exclude && belongsToCity(m, exclude, cities)))
    .map((m) => ({ m, move: Math.abs(moveSinceOpen(m, nowS) ?? 0) }))
    .sort((a, b) => b.move - a.move || byEnd(a.m, b.m))
    .slice(0, limit)
    .map(({ m }) => m);
}

/** The pinned public data source a market settles from. */
export function sourceUrl(rule: Rule, cities: readonly City[]): string | null {
  const city = cityForRule(rule, cities);
  const date = isoDate(rule.date);
  if (rule.metric === "FxPerUsd") return city ? fxUrl(city.currency, date) : null;
  if (!city) return null;
  return weatherUrl({ lat: rule.latE2 / 100, lon: rule.lonE2 / 100, tz: city.tz }, date, rule.metric);
}

/** Timezone the rule's day is measured in: the city's for weather, UTC for currency. */
export function ruleTimeZone(rule: Rule, cities: readonly City[]): string {
  if (rule.metric === "FxPerUsd") return "UTC";
  return cityForRule(rule, cities)?.tz ?? "UTC";
}

const dateLocale = (locale: string) => (locale === "en" ? "en-GB" : locale);

/** 20261204 → "Fri 4 Dec" (en). The date is a calendar day, so it is formatted in UTC. */
export function formatDay(yyyymmdd: number, locale: string): string {
  const s = isoDate(yyyymmdd);
  const d = new Date(`${s}T00:00:00Z`);
  return new Intl.DateTimeFormat(dateLocale(locale), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    .format(d)
    .replace(",", "");
}

/** A moment in a given timezone, e.g. "Fri 4 Dec, 00:00". */
export function formatMoment(unixS: number, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(dateLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(unixS * 1000));
}

/** A ×1,000,000 fixed-point value for display (1_382_000_000 → "1,382"; 771_200 → "0.7712"). */
export function formatE6(e6: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(e6 / 1_000_000);
}

export type Described = {
  questionKey: string;
  ruleKey: string;
  valueKey: string;
  values: { city: string; threshold: string; currency: string; day: string };
};

/**
 * Message keys (namespace `market`) and values that put a rule in plain words:
 * question "Will at least 1 mm of rain fall in Nairobi on Fri 4 Dec?" and
 * rule "YES if at least 1 mm of rain falls in Nairobi on Fri 4 Dec, local time."
 */
export function describe(rule: Rule, cities: readonly City[], locale: string): Described {
  const city = cityForRule(rule, cities);
  return {
    questionKey: `question.${rule.metric}.${rule.comparison}`,
    ruleKey: `rule.${rule.metric}.${rule.comparison}`,
    valueKey: `units.${rule.metric}`,
    values: {
      city: city?.name ?? rule.city,
      threshold: formatE6(rule.thresholdE6, locale),
      currency: city?.currency ?? "",
      day: formatDay(rule.date, locale),
    },
  };
}
