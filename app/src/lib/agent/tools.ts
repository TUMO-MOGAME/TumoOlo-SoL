// The voice agent's client tools, as pure functions. The widget injects the data (public market summaries from
// GET /api/agent/markets), a translator for the `agent.tools` messages and the ticket dispatcher, so tests can call
// them directly. Arguments come from the model and are never trusted: everything is validated again here.
//
// Safety: no tool can sign or send a transaction. prepareTrade only fills in the trade ticket (a browser event the
// trade panel listens for); the user reviews it and confirms in their own wallet.

import type { PrepareTradeDetail } from "../tradeTicket.ts";
import { TOPICS, type AgentMarket, type Topic } from "./summaries.ts";

/** Largest trade the agent may prepare, in test USDC (mUSDC). Keeps the demo small. */
export const MAX_TRADE_USDC = 100;
/** How many markets findMarkets returns. */
export const MAX_FOUND = 5;
/** The stake used for "what you win or lose" in explainMarket. */
export const EXAMPLE_STAKE = 10;

export const TOOL_NAMES = ["findMarkets", "explainMarket", "quote", "prepareTrade"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export type Translator = (key: string, values?: Record<string, string | number>) => string;
export type CityRef = { id: string; name: string };

export type ToolContext = {
  markets: readonly AgentMarket[];
  cities: readonly CityRef[];
  /** The city the page is showing (from ?city=), for "near me". Never the user's coordinates. */
  currentCityId?: string | null;
  /** Translator for the `agent.tools` namespace. */
  t: Translator;
};

/** A small JSON object; on failure `{ error: "<plain reason>" }`. Tools never throw. */
export type ToolResult = Record<string, unknown>;
type Args = Record<string, unknown> | null | undefined;

// ---- helpers ----

/** Lowercase, no accents, letters and digits only: "São Paulo" → "saopaulo". */
export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const NEAR_ME = new Set(["nearme", "here", "mycity", "thiscity", "current", ""]);

export function resolveCity(input: unknown, ctx: Pick<ToolContext, "cities" | "currentCityId">): CityRef | null {
  const q = typeof input === "string" ? normalize(input) : "";
  if (NEAR_ME.has(q)) return ctx.cities.find((c) => c.id === ctx.currentCityId) ?? null;
  return (
    ctx.cities.find((c) => normalize(c.name) === q || normalize(c.id) === q) ??
    (q.length >= 3 ? ctx.cities.find((c) => normalize(c.name).startsWith(q)) : undefined) ??
    null
  );
}

const TOPIC_SYNONYMS: Record<string, Topic | "any" | "weather"> = {
  any: "any", all: "any", weather: "weather",
  rain: "rain", rainfall: "rain",
  heat: "heat", hot: "heat", temperature: "heat",
  cold: "cold",
  currency: "currency", fx: "currency", exchangerate: "currency", money: "currency", dollar: "currency",
};

/** The topics a request covers, or null when the topic is not one we have. */
export function resolveTopics(input: unknown): readonly Topic[] | null {
  if (input === undefined || input === null) return TOPICS;
  if (typeof input !== "string") return null;
  const q = normalize(input);
  if (q === "") return TOPICS;
  const hit = TOPIC_SYNONYMS[q];
  if (!hit) return null;
  if (hit === "any") return TOPICS;
  if (hit === "weather") return ["rain", "heat", "cold"];
  return [hit];
}

export function parseSide(input: unknown): "yes" | "no" | null {
  if (typeof input !== "string") return null;
  const s = input.trim().toLowerCase();
  return s === "yes" || s === "no" ? s : null;
}

export type AmountCheck = { ok: true; value: number } | { ok: false; reason: "amountInvalid" | "amountTooBig" };

/** A positive, finite amount of test USDC, at most MAX_TRADE_USDC. Accepts numeric strings ("5"); 6 decimals max. */
export function parseAmount(input: unknown): AmountCheck {
  const n = typeof input === "number" ? input : typeof input === "string" && input.trim() !== "" ? Number(input) : NaN;
  if (!Number.isFinite(n) || n <= 0) return { ok: false, reason: "amountInvalid" };
  if (n > MAX_TRADE_USDC) return { ok: false, reason: "amountTooBig" };
  const value = Math.round(n * 1_000_000) / 1_000_000;
  if (value <= 0) return { ok: false, reason: "amountInvalid" };
  return { ok: true, value };
}

const percent = (chance: number) => Math.min(100, Math.max(0, Math.round(chance * 100)));
const round2 = (x: number) => Math.round(x * 100) / 100;
const sideWord = (side: "yes" | "no") => (side === "yes" ? "YES" : "NO");

function findById(id: unknown, ctx: ToolContext): AgentMarket | undefined {
  return typeof id === "string" ? ctx.markets.find((m) => m.id === id.trim()) : undefined;
}

/** A usable price for a side: strictly between 0 and 1, or null. */
function sidePrice(m: AgentMarket, side: "yes" | "no"): number | null {
  if (m.yesChance === null) return null;
  const p = side === "yes" ? m.yesChance : 1 - m.yesChance;
  return p > 0.001 && p < 0.999 ? p : null;
}

type TradeCheck = { ok: true; market: AgentMarket; side: "yes" | "no"; amount: number; price: number } | { ok: false; error: string };

/** Shared by quote and prepareTrade: side, amount, a known, open, tradable market with a price. */
export function validateTrade(args: Args, ctx: ToolContext): TradeCheck {
  const { t } = ctx;
  const side = parseSide(args?.side);
  if (!side) return { ok: false, error: t("errors.side") };
  const amount = parseAmount(args?.amount);
  if (!amount.ok) return { ok: false, error: t(`errors.${amount.reason}`, { max: MAX_TRADE_USDC }) };
  const market = findById(args?.id, ctx);
  if (!market) return { ok: false, error: t("errors.unknownMarket") };
  if (market.example) return { ok: false, error: t("errors.example") };
  if (market.phase !== "open") return { ok: false, error: t("errors.closed") };
  const price = sidePrice(market, side);
  if (price === null) return { ok: false, error: t("errors.noPrice") };
  return { ok: true, market, side, amount: amount.value, price };
}

// ---- the four tools ----

/** findMarkets(city, topic): up to 5 open markets for a city, soonest to close first. */
export function findMarkets(args: Args, ctx: ToolContext): ToolResult {
  const { t } = ctx;
  const city = resolveCity(args?.city, ctx);
  const withMarkets = () =>
    ctx.cities.filter((c) => ctx.markets.some((m) => m.phase === "open" && m.cityIds.includes(c.id))).map((c) => c.name);
  if (!city) return { error: t("errors.unknownCity"), citiesWithMarkets: withMarkets().slice(0, 12) };
  const topics = resolveTopics(args?.topic);
  if (!topics) return { error: t("errors.topic") };
  const open = ctx.markets
    .filter((m) => m.phase === "open" && m.cityIds.includes(city.id) && topics.includes(m.topic))
    .sort((a, b) => a.endTs - b.endTs);
  const markets = open.slice(0, MAX_FOUND).map((m) => ({
    id: m.id,
    question: m.question,
    yesPercent: m.yesChance === null ? null : percent(m.yesChance),
    closes: m.tradingEnds,
    ...(m.example ? { example: true } : {}),
  }));
  return {
    city: city.name,
    cityId: city.id,
    markets,
    ...(markets.length === 0 ? { note: t("noOpenMarkets", { city: city.name }) } : {}),
    ...(markets.some((m) => m.example) ? { exampleNote: t("examples") } : {}),
    unit: t("unit"),
  };
}

/** explainMarket(id): the rule in plain words, the chance, what 10 test USDC wins or loses, the source and the fallback. */
export function explainMarket(args: Args, ctx: ToolContext): ToolResult {
  const { t } = ctx;
  const m = findById(args?.id, ctx);
  if (!m) return { error: t("errors.unknownMarket") };
  const yesP = sidePrice(m, "yes");
  const noP = sidePrice(m, "no");
  const stakeExample =
    yesP !== null && noP !== null && m.phase === "open"
      ? t("perStake", {
          stake: EXAMPLE_STAKE,
          yesPayout: round2(EXAMPLE_STAKE / yesP),
          noPayout: round2(EXAMPLE_STAKE / noP),
        })
      : t("noStakeExample");
  return {
    id: m.id,
    question: m.question,
    yesMeans: m.rule,
    noMeans: t("noMeans"),
    chance: m.yesChance === null ? t("noPrice") : t("chance", { percent: percent(m.yesChance) }),
    yesPercent: m.yesChance === null ? null : percent(m.yesChance),
    status: t(`status.${m.phase}`),
    tradingEnds: m.tradingEnds,
    settlesFrom: m.settlesFrom,
    sourceUrl: m.sourceUrl,
    fallback: t("fallback", { side: m.fallbackSide }),
    whatYouWinOrLose: stakeExample,
    risk: t("risk"),
    unit: t("unit"),
    ...(m.example ? { exampleNote: t("examples") } : {}),
  };
}

/**
 * quote(id, side, amount): an indicative price from the current chance. It ignores price impact and fees, so it says
 * so; the trade panel works out the exact quote by simulating the swap before the user confirms.
 */
export function quote(args: Args, ctx: ToolContext): ToolResult {
  const { t } = ctx;
  const v = validateTrade(args, ctx);
  if (!v.ok) return { error: v.error };
  const shares = v.amount / v.price;
  return {
    indicative: true,
    id: v.market.id,
    side: sideWord(v.side),
    spend: v.amount,
    approxShares: round2(shares),
    payoutIfRight: round2(shares),
    profitIfRight: round2(shares - v.amount),
    lossIfWrong: v.amount,
    note: t("indicative"),
    risk: t("risk"),
    unit: t("unit"),
  };
}

/** prepareTrade(id, side, amount): fills in the ticket via `dispatch`. Never signs, never sends. */
export function prepareTrade(args: Args, ctx: ToolContext, dispatch: (detail: PrepareTradeDetail) => void): ToolResult {
  const { t } = ctx;
  const v = validateTrade(args, ctx);
  if (!v.ok) return { error: v.error };
  try {
    dispatch({ pmMarket: v.market.id, side: v.side, amountUsdc: v.amount });
  } catch {
    return { error: t("errors.ticket") };
  }
  return {
    ticketReady: true,
    id: v.market.id,
    side: sideWord(v.side),
    amount: v.amount,
    message: t("ticketReady"),
    risk: t("risk"),
    unit: t("unit"),
  };
}
