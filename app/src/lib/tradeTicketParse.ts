// Validation for the voice agent's trade tickets (the contract itself is lib/tradeTicket.ts, kept to the agreed
// 5-line API). The trade panel and PrepareTradeRouter only act on tickets that pass parsePrepareTradeDetail, and
// they only PREFILL: nothing is ever submitted; the user signs in their own wallet.
import { isBase58Address } from "./base58.ts";
import { PREPARE_TRADE_EVENT, type PrepareTradeDetail } from "./tradeTicket.ts";

export { PREPARE_TRADE_EVENT };
export type { PrepareTradeDetail };

export type TradeSide = PrepareTradeDetail["side"];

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

/** Validates, then dispatches. Returns false (and dispatches nothing) for an invalid ticket or with no window. */
export function dispatchValidPrepareTrade(detail: PrepareTradeDetail): boolean {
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
