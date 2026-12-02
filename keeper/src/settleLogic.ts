// Pure helpers for settling markets: the attestation bytes, the decide() mirror, reading the pinned JSON path,
// rebuilding a rule's feed (and its hash), and the settle window. No network I/O; `settle.ts` does the sending.

import { PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import { CITIES, type City } from "./cities.ts";
import { PM_AMM_PROGRAM_ID, RESOLVER_PROGRAM_ID, authorityPda, configPda, rulePda, type DecodedRule } from "./chain.ts";
import { feedHash, fxFeed, fxUrl, weatherFeed, weatherUrl, type MetricName, type OracleFeed } from "./feeds.ts";
import { WEATHER_SETTLE_MARGIN_S } from "./templates.ts";
import { localDayEnd } from "./time.ts";

export { configAdmin, configPda } from "./chain.ts";

/** Mirrors constants.rs. */
export const ATTEST_DOMAIN = Buffer.from("nearcast:attest:v1");
export const ATTEST_MSG_LEN = 18 + 32 + 32 + 8 + 8; // 98
export const FALLBACK_DELAY_S = 3 * 24 * 3600;
/** 8-byte discriminator + MarketRule::INIT_SPACE (city max 32 bytes). Older-layout rule accounts have another size. */
export const MARKET_RULE_SIZE = 198;
export const RULE_STATUS = { Open: 0, Settled: 1, FallbackResolved: 2 } as const;
export const COMPARISON_NAMES = ["AtLeast", "Below"] as const;
export const METRIC_NAMES: readonly MetricName[] = ["RainMm", "TempMaxC", "TempMinC", "FxPerUsd"];

export const SETTLE_ATTESTED_DISCRIMINATOR = Buffer.from([36, 146, 167, 174, 227, 157, 188, 192]);
export const RESOLVE_FALLBACK_DISCRIMINATOR = Buffer.from([51, 72, 4, 153, 63, 213, 145, 215]);

const i64le = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(n);
  return b;
};

// ---------- attestation ----------

/** The exact 98 bytes the attester signs (state.rs `attest_message`). */
export function attestMessage(pmMarket: PublicKey, feedHashBytes: Buffer, valueE6: bigint, observedAt: bigint): Buffer {
  if (feedHashBytes.length !== 32) throw new Error("feed hash must be 32 bytes");
  const m = Buffer.concat([ATTEST_DOMAIN, pmMarket.toBuffer(), feedHashBytes, i64le(valueE6), i64le(observedAt)]);
  if (m.length !== ATTEST_MSG_LEN) throw new Error(`attest message is ${m.length} bytes, expected ${ATTEST_MSG_LEN}`);
  return m;
}

/** Mirrors state.rs `decide` on ×1e6 integers (the program scales both sides by 1e12, which keeps the order). */
export function decide(valueE6: bigint, thresholdE6: bigint, comparison: number): boolean {
  if (comparison === 0) return valueE6 >= thresholdE6; // AtLeast
  if (comparison === 1) return valueE6 < thresholdE6; // Below
  throw new Error(`unknown comparison ${comparison}`);
}

/** A reading × 1,000,000, rounded to the nearest integer (what the attester signs). */
export function toE6(value: number): bigint {
  if (!Number.isFinite(value)) throw new Error(`reading is not finite: ${value}`);
  const scaled = Math.round(value * 1e6);
  if (!Number.isSafeInteger(scaled)) throw new Error(`reading out of range: ${value}`);
  return BigInt(scaled);
}

// ---------- reading the pinned source ----------

/** Evaluates the small JSONPath subset our feeds use: `$`, `.key` and `[n]` (e.g. `$.daily.precipitation_sum[0]`, `$[0].rate`). */
export function jsonPath(doc: unknown, path: string): unknown {
  if (!path.startsWith("$")) throw new Error(`unsupported path ${path}`);
  const re = /\.([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]/y;
  let cur: unknown = doc;
  re.lastIndex = 1;
  while (re.lastIndex < path.length) {
    const at = re.lastIndex;
    const m = re.exec(path);
    if (!m) throw new Error(`unsupported path ${path} at ${at}`);
    if (cur === null || typeof cur !== "object") return undefined;
    if (m[1] !== undefined) cur = Array.isArray(cur) ? undefined : (cur as Record<string, unknown>)[m[1]];
    else cur = Array.isArray(cur) ? cur[Number(m[2])] : undefined;
  }
  return cur;
}

export type Reading = { kind: "ok"; value: number } | { kind: "wait"; reason: string } | { kind: "bad"; reason: string };

/** The number at the feed's pinned path. null / missing = no data yet (retry later); anything non-numeric is rejected. */
export function readingAt(doc: unknown, path: string): Reading {
  const v = jsonPath(doc, path);
  if (v === null || v === undefined) return { kind: "wait", reason: `no value at ${path} yet` };
  if (typeof v !== "number" || !Number.isFinite(v)) return { kind: "bad", reason: `value at ${path} is not a finite number: ${JSON.stringify(v)}` };
  return { kind: "ok", value: v };
}

/** The pinned job of a single-source feed: its URL and JSON path. */
export function feedSource(feed: OracleFeed): { url: string; path: string } {
  const tasks = feed.jobs[0]?.tasks as { httpTask?: { url: string }; jsonParseTask?: { path: string } }[] | undefined;
  const url = tasks?.[0]?.httpTask?.url;
  const path = tasks?.[1]?.jsonParseTask?.path;
  if (feed.jobs.length !== 1 || tasks?.length !== 2 || !url || !path) throw new Error("not a single-source feed");
  return { url, path };
}

// ---------- rebuilding the feed from a rule ----------

/** 20261128 → "2026-11-28". */
export function ruleDate(dateNum: number): string {
  const s = String(dateNum);
  if (!/^\d{8}$/.test(s)) throw new Error(`bad rule date ${dateNum}`);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

export type RuleFeed = { city: City; metric: MetricName; date: string; feed: OracleFeed; url: string; path: string; hash: Buffer };

/**
 * Rebuilds the feed a rule pinned, from the rule's own fields (city label → CITIES entry, coordinates, metric, date;
 * FX uses the city's currency), and recomputes its hash. Throws if the city is unknown or its coordinates differ.
 */
export function feedFromRule(r: Pick<DecodedRule, "city" | "latE2" | "lonE2" | "metric" | "date">): RuleFeed {
  const city = CITIES.find((c) => c.name === r.city);
  if (!city) throw new Error(`unknown city "${r.city}"`);
  if (Math.round(city.lat * 100) !== r.latE2 || Math.round(city.lon * 100) !== r.lonE2)
    throw new Error(`coordinates of "${r.city}" differ from CITIES`);
  const metric = METRIC_NAMES[r.metric];
  if (!metric) throw new Error(`unknown metric ${r.metric}`);
  const date = ruleDate(r.date);
  const feed = metric === "FxPerUsd" ? fxFeed(city.currency, date) : weatherFeed(city, date, metric);
  const { url, path } = feedSource(feed);
  // Belt and braces: the URL must be exactly the one the template helpers build.
  const expectedUrl = metric === "FxPerUsd" ? fxUrl(city.currency, date) : weatherUrl(city, date, metric);
  if (url !== expectedUrl) throw new Error("feed URL drifted from the template");
  return { city, metric, date, feed, url, path, hash: feedHash(feed) };
}

/** True only if the feed the keeper would read is byte-for-byte the one the market pinned. */
export const feedHashMatches = (rf: Pick<RuleFeed, "hash">, r: Pick<DecodedRule, "feedHash">) => rf.hash.equals(r.feedHash);

// ---------- source-specific sanity checks ----------

/** Open-Meteo: the one daily row must be for the market's date. */
export function weatherDateOk(doc: unknown, date: string): boolean {
  return jsonPath(doc, "$.daily.time[0]") === date;
}

/**
 * Frankfurter's `date` must be the market's date, or the latest earlier publication. Earlier dates are fine when only
 * weekend days lie between; if weekdays lie between (a holiday, or not published yet) we wait one day past
 * settle_after before accepting it, and never accept a gap over 4 days or a later date.
 */
export function fxDateCheck(returned: unknown, marketDate: string, now: number, settleAfter: number): "ok" | "wait" | "bad" {
  if (typeof returned !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(returned)) return "bad";
  if (returned === marketDate) return "ok";
  if (returned > marketDate) return "bad";
  const day = 86_400_000;
  const r = Date.parse(returned + "T00:00:00Z");
  const m = Date.parse(marketDate + "T00:00:00Z");
  const gap = Math.round((m - r) / day);
  if (gap > 4) return "bad";
  let weekdays = 0;
  for (let t = r + day; t <= m; t += day) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) weekdays++;
  }
  if (weekdays === 0) return "ok";
  return now >= settleAfter + 86_400 ? "ok" : "wait";
}

// ---------- rule creator and timing (SR-01, SR-01b) ----------

/**
 * The earliest settle_after the keeper accepts for a rule. Weather: the end of the measured LOCAL day in the city's
 * timezone plus the template margin (Open-Meteo's archive serves a partial value while the day is still running).
 * FX: the next 00:00 UTC. The program only enforces a timezone-free lower bound (`date` 10:00 UTC, the end of the day
 * in UTC+14); this is the precise one, checked before the keeper signs anything.
 */
export function minSettleAfter(rf: Pick<RuleFeed, "city" | "metric" | "date">): number {
  if (rf.metric === "FxPerUsd") return Date.parse(rf.date + "T00:00:00Z") / 1000 + 86_400;
  return localDayEnd(rf.date, rf.city.tz) + WEATHER_SETTLE_MARGIN_S;
}

/** Why the keeper must not sign a reading for this rule, or null if it may: wrong creator, or settles too early. */
export function signingRefusal(
  rf: Pick<RuleFeed, "city" | "metric" | "date">,
  r: Pick<DecodedRule, "creator" | "settleAfter">,
  admin: PublicKey,
): string | null {
  if (!r.creator.equals(admin)) return `creator ${r.creator.toBase58()} is not the Config admin`;
  const min = minSettleAfter(rf);
  if (r.settleAfter < min) return `settle_after ${r.settleAfter} is before the measured day is final (${min})`;
  return null;
}

// ---------- window ----------

export type Window = { kind: "early"; secondsLeft: number } | { kind: "settle" } | { kind: "fallback" };

/** settle_attested: settle_after ≤ now < settle_after + 3 d; resolve_fallback: now ≥ settle_after + 3 d. */
export function classifyWindow(now: number, settleAfter: number): Window {
  if (now < settleAfter) return { kind: "early", secondsLeft: settleAfter - now };
  if (now < settleAfter + FALLBACK_DELAY_S) return { kind: "settle" };
  return { kind: "fallback" };
}

/** The program requires observed_at ≥ settle_after; chain and keeper clocks drift, so never go below it. */
export const observedAt = (chainNow: number, settleAfter: number) => Math.max(chainNow, settleAfter);

// ---------- instructions ----------

export function encodeSettleAttestedData(valueE6: bigint, observed: bigint): Buffer {
  return Buffer.concat([SETTLE_ATTESTED_DISCRIMINATOR, i64le(valueE6), i64le(observed)]);
}

/** Accounts in IDL order: caller, config, authority, rule, pm_market, instructions sysvar, pm_amm_program. */
export function settleAttestedIx(caller: PublicKey, pmMarket: PublicKey, valueE6: bigint, observed: bigint): TransactionInstruction {
  return new TransactionInstruction({
    programId: RESOLVER_PROGRAM_ID,
    keys: [
      { pubkey: caller, isSigner: true, isWritable: false },
      { pubkey: configPda(), isSigner: false, isWritable: false },
      { pubkey: authorityPda(), isSigner: false, isWritable: false },
      { pubkey: rulePda(pmMarket), isSigner: false, isWritable: true },
      { pubkey: pmMarket, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: PM_AMM_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: encodeSettleAttestedData(valueE6, observed),
  });
}

/** Accounts in IDL order: caller, authority, rule, pm_market, pm_amm_program. Permissionless. */
export function resolveFallbackIx(caller: PublicKey, pmMarket: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: RESOLVER_PROGRAM_ID,
    keys: [
      { pubkey: caller, isSigner: true, isWritable: false },
      { pubkey: authorityPda(), isSigner: false, isWritable: false },
      { pubkey: rulePda(pmMarket), isSigner: false, isWritable: true },
      { pubkey: pmMarket, isSigner: false, isWritable: true },
      { pubkey: PM_AMM_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(RESOLVE_FALLBACK_DISCRIMINATOR),
  });
}

// ---------- reading accounts back ----------

/** `Config.attester`: after the discriminator and `admin`. */
export const configAttester = (data: Buffer) => new PublicKey(data.subarray(40, 72));

/** pm-AMM stores `winning_side` as a u8: 0 until resolved, 1 = YES, 2 = NO (not the `Side` enum index). */
export const PM_SIDE = { Yes: 1, No: 2 } as const;

/**
 * pm-AMM `Market.resolved` (offset 312) and `winning_side` (313), from the IDL layout. YES = 1 was observed on devnet
 * (the settle proof, 2 Dec: log "winning_side=Yes", byte 1); NO = 2 follows pm-AMM's documented convention.
 */
export function pmMarketResolution(data: Buffer): { resolved: boolean; side: number; yesWon: boolean } {
  return { resolved: data[312] === 1, side: data[313], yesWon: data[313] === PM_SIDE.Yes };
}

/** True if the pm-AMM market is resolved to exactly the side the rule says. */
export const pmResolvedTo = (data: Buffer, yes: boolean) => {
  const r = pmMarketResolution(data);
  return r.resolved && r.side === (yes ? PM_SIDE.Yes : PM_SIDE.No);
};

/** pm-AMM `Market.name`: 64 bytes after `bump` (offset 315), zero-padded UTF-8. */
export function pmMarketName(data: Buffer): string {
  const raw = data.subarray(315, 379);
  const end = raw.indexOf(0);
  return raw.subarray(0, end < 0 ? raw.length : end).toString("utf8");
}
