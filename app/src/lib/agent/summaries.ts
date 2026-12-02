// Public market summaries for the voice agent's client tools. Built on the server (GET /api/agent/markets) from the
// same data the pages show, so the browser never needs an RPC endpoint. Pure: no I/O, no React; tests cover it.

import type { City } from "../../content/cities.ts";
import type { Metric } from "../decode.ts";
import {
  belongsToCity, describe, formatMoment, phase, ruleTimeZone, sourceUrl, yesChance, type Market, type Phase,
} from "../markets.ts";

export const TOPICS = ["rain", "heat", "cold", "currency"] as const;
export type Topic = (typeof TOPICS)[number];

export const TOPIC_OF: Record<Metric, Topic> = {
  RainMm: "rain",
  TempMaxC: "heat",
  TempMinC: "cold",
  FxPerUsd: "currency",
};

/** Everything a tool may say about one market. All of it is already public on the market page. */
export type AgentMarket = {
  /** The pm-AMM market address (also the market page's URL segment). */
  id: string;
  /** Ids of the listed cities this market is shown for (FX markets belong to every city using that currency). */
  cityIds: string[];
  topic: Topic;
  question: string;
  rule: string;
  /** 0..1, or null when there is no price yet. */
  yesChance: number | null;
  phase: Phase;
  /** Unix seconds when trading ends. */
  endTs: number;
  /** Human-readable end of trading, with its timezone. */
  tradingEnds: string;
  settlesFrom: string;
  sourceUrl: string | null;
  fallbackSide: "YES" | "NO";
  /** A built-in example (never on-chain, can't be traded). */
  example: boolean;
};

export type MarketTranslator = (key: string, values?: Record<string, string | number>) => string;

/**
 * Summaries in the language of `t` (the API route uses English; the agent translates when it speaks).
 * `t` is a translator for the `market` namespace of the messages.
 */
export function toAgentMarkets(
  markets: readonly Market[],
  nowS: number,
  cities: readonly City[],
  t: MarketTranslator,
  locale = "en",
): AgentMarket[] {
  return markets.map((m) => {
    const d = describe(m.rule, cities, locale);
    const zone = ruleTimeZone(m.rule, cities);
    const zoneLabel = zone === "UTC" ? t("utc") : t("localTime", { city: d.values.city });
    return {
      id: m.rule.pmMarket,
      cityIds: cities.filter((c) => belongsToCity(m, c, cities)).map((c) => c.id),
      topic: TOPIC_OF[m.rule.metric],
      question: t(d.questionKey, d.values),
      rule: t(d.ruleKey, d.values),
      yesChance: yesChance(m, nowS),
      phase: phase(m, nowS),
      endTs: m.rule.endTs,
      tradingEnds: `${formatMoment(m.rule.endTs, zone, locale)} (${zoneLabel})`,
      settlesFrom: m.rule.metric === "FxPerUsd" ? t("fxCredit") : t("weatherCredit"),
      sourceUrl: sourceUrl(m.rule, cities),
      fallbackSide: m.rule.fallbackYes ? "YES" : "NO",
      example: m.example,
    };
  });
}
