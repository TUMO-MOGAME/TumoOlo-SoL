// The contract between the voice agent and the trade panel.
// The voice agent (or anything else) fills in a trade ticket by dispatching this window CustomEvent.
// The trade panel only prefills side and amount and focuses Confirm. It NEVER submits; the user signs in their own wallet.
// Stable API: the voice agent imports PREPARE_TRADE_EVENT, PrepareTradeDetail and dispatchPrepareTrade from here.
import { isBase58Address } from "./base58.ts";

export const PREPARE_TRADE_EVENT = "nearcast:prepare-trade";

export type TradeSide = "yes" | "no";

export type PrepareTradeDetail = { pmMarket: string; side: TradeSide; amountUsdc: number };

/** Largest amount one prepared ticket may carry, in mUSDC (test money). */
export const MAX_TICKET_USDC = 100;
/** Smallest amount, in mUSDC: one raw unit (6 decimals). */
export const MIN_TICKET_USDC = 0.000001;

/** Rounds to the token's 6 decimals. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Validates an untrusted ticket (from an event or from somewhere else). Returns a clean copy or null.
 * Rejects: a non-object, a bad market id, a side other than "yes"/"no", a non-finite, zero, negative or over-cap amount.
 */
export function parsePrepareTradeDetail(raw: unknown): PrepareTradeDetail | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.pmMarket !== "string" || !isBase58Address(r.pmMarket)) return null;
  if (r.side !== "yes" && r.side !== "no") return null;
  if (typeof r.amountUsdc !== "number" || !Number.isFinite(r.amountUsdc)) return null;
  const amountUsdc = round6(r.amountUsdc);
  if (amountUsdc < MIN_TICKET_USDC || amountUsdc > MAX_TICKET_USDC) return null;
  return { pmMarket: r.pmMarket, side: r.side, amountUsdc };
}

/**
 * Dispatches a prepare-trade event on window. Returns false (and dispatches nothing) if the ticket is invalid
 * or there is no window (server side).
 */
export function dispatchPrepareTrade(detail: PrepareTradeDetail): boolean {
  const clean = parsePrepareTradeDetail(detail);
  if (!clean || typeof window === "undefined") return false;
  window.dispatchEvent(new CustomEvent<PrepareTradeDetail>(PREPARE_TRADE_EVENT, { detail: clean }));
  return true;
}

/** Parses `?side=yes|no&amount=12.5` prefill params. Each part is optional; bad values are dropped. */
export function parsePrefillParams(params: {
  side?: string | string[] | null;
  amount?: string | string[] | null;
}): { side?: TradeSide; amountUsdc?: number } {
  const one = (v: string | string[] | null | undefined) => (Array.isArray(v) ? v[0] : v ?? undefined);
  const out: { side?: TradeSide; amountUsdc?: number } = {};
  const side = one(params.side)?.toLowerCase();
  if (side === "yes" || side === "no") out.side = side;
  const amountStr = one(params.amount);
  if (amountStr && /^\d{1,6}(\.\d{1,6})?$/.test(amountStr.trim())) {
    const n = round6(Number(amountStr.trim()));
    if (n >= MIN_TICKET_USDC && n <= MAX_TICKET_USDC) out.amountUsdc = n;
  }
  return out;
}

/** Builds the market path with prefill params, e.g. `/en/m/<pmMarket>?side=yes&amount=5`. */
export function prefillHref(locale: string, detail: PrepareTradeDetail): string {
  const q = new URLSearchParams({ side: detail.side, amount: String(detail.amountUsdc) });
  return `/${locale}/m/${detail.pmMarket}?${q.toString()}`;
}
