// Pure trade maths for the panel: amounts, slippage, the 2% fee, quote summaries and position values.
// No I/O, so tests/trade.test.mjs covers all of it. Raw amounts are bigint micro-units (6 decimals).

import { estimateSwapOutput, priceFromReserves } from "@pm-amm/sdk/math";
import { DECIMALS, SWAP_FEE_BPS } from "./constants.ts";

// BigInt() calls rather than 123n literals: tsconfig targets ES2017.
const B0 = BigInt(0);
const BPS = BigInt(10_000);
const UNIT = BigInt(10 ** DECIMALS);

export type Side = "yes" | "no";
export type Mode = "buy" | "sell";
export type Direction = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc";

export const direction = (mode: Mode, side: Side): Direction =>
  mode === "buy" ? (side === "yes" ? "usdcToYes" : "usdcToNo") : side === "yes" ? "yesToUsdc" : "noToUsdc";

/** Slippage choices offered in the panel, in basis points. 1% is the default. */
export const SLIPPAGE_CHOICES_BPS = [50, 100, 200, 500] as const;
export const DEFAULT_SLIPPAGE_BPS = 100;
export const MAX_SLIPPAGE_BPS = 1_000;

export function clampSlippageBps(bps: number): number {
  if (!Number.isFinite(bps)) return DEFAULT_SLIPPAGE_BPS;
  return Math.min(MAX_SLIPPAGE_BPS, Math.max(10, Math.round(bps)));
}

/**
 * Parses what the user typed ("5", "12.5", "0,75") into raw micro-units. Returns null for anything that isn't a
 * plain positive decimal with at most 6 decimals (no exponent, no sign).
 */
export function parseAmount(input: string): bigint | null {
  const s = input.trim().replace(",", ".");
  const m = /^(\d{0,9})(?:\.(\d{0,6}))?$/.exec(s);
  if (!m || (m[1] === "" && !m[2])) return null;
  const whole = m[1] || "0";
  const frac = m[2] ?? "";
  const raw = BigInt(whole) * UNIT + BigInt((frac + "000000").slice(0, DECIMALS));
  return raw > B0 ? raw : null;
}

/** Whole-number mUSDC (or shares) to raw micro-units, rounded to 6 decimals. */
export const toRaw = (amount: number): bigint => BigInt(Math.round(amount * 10 ** DECIMALS));
/** Raw micro-units to a JS number (display only). */
export const fromRaw = (raw: bigint): number => Number(raw) / 10 ** DECIMALS;

/** The minimum output the program must give, after slippage: floor(quote × (1 − slippage)). */
export function minOutput(quoteRaw: bigint, slippageBps: number): bigint {
  if (quoteRaw <= B0) return B0;
  const keep = BPS - BigInt(clampSlippageBps(slippageBps));
  return (quoteRaw * keep) / BPS;
}

/** The 2% fee on a buy, taken off the mUSDC going in. */
export const buyFee = (amountInRaw: bigint): bigint => (amountInRaw * BigInt(SWAP_FEE_BPS)) / BPS;

/** The 2% fee on a sell, given the mUSDC the trader receives after the fee: gross = net / 0.98. */
export function sellFee(netOutRaw: bigint): bigint {
  if (netOutRaw <= B0) return B0;
  const gross = (netOutRaw * BPS + (BPS - BigInt(SWAP_FEE_BPS) - BigInt(1))) / (BPS - BigInt(SWAP_FEE_BPS));
  return gross - netOutRaw;
}

/** "2%" for the fee line. */
export const feePercentLabel = (): string => `${SWAP_FEE_BPS / 100}%`;

export type QuoteSummary = {
  mode: Mode;
  side: Side;
  /** What goes in: mUSDC on a buy, shares on a sell (raw). */
  inRaw: bigint;
  /** What comes out: shares on a buy, mUSDC on a sell (raw). */
  outRaw: bigint;
  /** The 2% fee in mUSDC (raw). */
  feeRaw: bigint;
  /** mUSDC per share, fee included. Null when nothing comes out. */
  avgPrice: number | null;
  /** On a buy: what the shares pay if this side wins (1 mUSDC each). */
  payoutIfWinRaw: bigint | null;
  /** The minimum the program must give, after slippage. */
  minOutRaw: bigint;
};

export function summarizeQuote(mode: Mode, side: Side, inRaw: bigint, outRaw: bigint, slippageBps: number): QuoteSummary {
  const feeRaw = mode === "buy" ? buyFee(inRaw) : sellFee(outRaw);
  const shares = mode === "buy" ? outRaw : inRaw;
  const usdc = mode === "buy" ? inRaw : outRaw;
  return {
    mode,
    side,
    inRaw,
    outRaw,
    feeRaw,
    avgPrice: shares > B0 && usdc > B0 ? Number(usdc) / Number(shares) : null,
    payoutIfWinRaw: mode === "buy" ? outRaw : null,
    minOutRaw: minOutput(outRaw, slippageBps),
  };
}

export type PoolState = { reserveYes: number; reserveNo: number; lZero: number; endTs: number };

/** L_eff = L0·√(time left), as pm-AMM prices with. */
export const lEff = (pool: PoolState, nowS: number): number => pool.lZero * Math.sqrt(Math.max(pool.endTs - nowS, 1));

/**
 * Fee-aware estimate from pool maths, for display before a simulated quote arrives (or when there's no wallet to
 * simulate with). NEVER used to size minOutput: the SDK maths ignore the accrual that runs before each swap, which
 * causes SlippageExceeded (6007). Returns the estimated output and the YES price after the trade.
 */
export function estimateTrade(pool: PoolState, nowS: number, mode: Mode, side: Side, inRaw: bigint): { outRaw: bigint; priceAfter: number } | null {
  const l = lEff(pool, nowS);
  if (!(l > 0) || inRaw <= B0) return null;
  const netNum = 10_000 - SWAP_FEE_BPS;
  if (mode === "buy") {
    const netIn = Math.floor((Number(inRaw) * netNum) / 10_000);
    const est = estimateSwapOutput(pool.reserveYes, pool.reserveNo, l, netIn, side);
    return { outRaw: BigInt(Math.max(0, Math.floor(est.output))), priceAfter: est.priceAfter };
  }
  // Selling YES pushes the price like buying NO with the same amount, and vice versa (pm-AMM app's approach).
  const est = estimateSwapOutput(pool.reserveYes, pool.reserveNo, l, Number(inRaw), side === "yes" ? "no" : "yes");
  return { outRaw: BigInt(Math.max(0, Math.floor((est.output * netNum) / 10_000))), priceAfter: est.priceAfter };
}

/** Value of a position at the current YES price (before fees): YES × p + NO × (1 − p), in mUSDC. */
export function positionValue(yesRaw: bigint, noRaw: bigint, yesPrice: number): number {
  const p = Math.min(1, Math.max(0, yesPrice));
  return fromRaw(yesRaw) * p + fromRaw(noRaw) * (1 - p);
}

/** How many whole YES+NO pairs (raw) can be redeemed for 1 mUSDC each: the smaller of the two balances. */
export function redeemablePairs(yesRaw: bigint, noRaw: bigint): bigint {
  const pairs = yesRaw < noRaw ? yesRaw : noRaw;
  return pairs > B0 ? pairs : B0;
}

/** Formats a raw amount for display with up to `max` decimals (default 2). */
export function formatRaw(raw: bigint, locale: string, max = 2): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: max, minimumFractionDigits: 0 }).format(fromRaw(raw));
}

/** Formats a price 0..1 as "62.3%". */
export const formatChance = (p: number, locale: string): string =>
  new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(p);

/** Short address for the wallet pill: "7xKX…9fQa". */
export const shortAddress = (a: string): string => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** YES price 0..1 of a pool now (resolved pools: 1 or 0). Same formula as markets.ts `yesChance`. */
export function yesPrice(pool: PoolState & { resolved?: boolean; winningSide?: number }, nowS: number): number | null {
  if (pool.resolved) return pool.winningSide === 1 ? 1 : 0;
  const l = lEff(pool, nowS);
  if (!(l > 0)) return null;
  return priceFromReserves(pool.reserveYes, pool.reserveNo, l);
}
