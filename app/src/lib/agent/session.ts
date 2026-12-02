// Small pure helpers for the voice widget: the session cap, the countdown, which page the user is on, and the
// contextual updates sent to the agent. No React, so tests cover them.

import type { AgentMarket } from "./summaries.ts";
import type { Translator } from "./tools.ts";

/** Hard cap per conversation (the agent's max_duration_seconds is set to the same in scripts/elevenlabs/agent.json). */
export const SESSION_SECONDS = 180;

/** Self-hosted copy of the resampler worklet, so the client never loads it from cdn.jsdelivr.net (CSP). */
export const LIBSAMPLERATE_PATH = "/vendor/libsamplerate-js-2.1.2/libsamplerate.worklet.js";

/** Languages the agent has presets for (scripts/elevenlabs/agent.json). Others use language detection. */
export const AGENT_LANGUAGES = ["en", "es", "fr", "pt", "ar", "hi", "zh"] as const;

/** The language override to start a session with, or undefined to keep the agent's default (English). */
export function sessionLanguage(locale: string): string | undefined {
  return locale !== "en" && (AGENT_LANGUAGES as readonly string[]).includes(locale) ? locale : undefined;
}

/** 163 → "2:43". */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Seconds left in a session that started at `startedAtMs`. */
export function secondsLeft(startedAtMs: number, nowMs: number, capS = SESSION_SECONDS): number {
  return Math.max(0, capS - Math.floor((nowMs - startedAtMs) / 1000));
}

/** The market id when the (locale-less) pathname is a market page, "/m/<id>". */
export function marketIdFromPath(pathname: string): string | null {
  const m = /^\/m\/([^/?#]+)\/?$/.exec(pathname);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * The contextual update for the page the user is on: the market and its YES chance on a market page, else the city
 * shown on the home page. Only public data: never an address, a wallet or a location. `t` is the `agent.context` namespace.
 */
export function contextFor(
  { pathname, cityName }: { pathname: string; cityName?: string | null },
  markets: readonly AgentMarket[],
  t: Translator,
): string | null {
  const id = marketIdFromPath(pathname);
  if (id) {
    const m = markets.find((x) => x.id === id);
    if (!m) return null;
    return m.yesChance === null
      ? t("marketNoPrice", { id: m.id, question: m.question })
      : t("market", { id: m.id, question: m.question, percent: Math.round(m.yesChance * 100) });
  }
  return cityName ? t("city", { city: cityName }) : null;
}
