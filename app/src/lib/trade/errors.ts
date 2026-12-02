// Turns a failed trade into one of a few plain-language cases. Pure, so tests cover it.

export type TradeErrorKind = "slippage" | "expired" | "rejected" | "noSol" | "failed";

/** pm-AMM error codes we explain (see the IDL's errors). */
export const PM_ERRORS = { MarketExpired: 6002, InsufficientOutput: 6005, SlippageExceeded: 6007 } as const;

function text(e: unknown): string {
  if (e instanceof Error) {
    const logs = (e as { logs?: unknown }).logs;
    return `${e.name} ${e.message} ${Array.isArray(logs) ? logs.join(" ") : ""}`;
  }
  return String(e);
}

/** The pm-AMM custom error code in a failure (e.g. 6007), if there is one. */
export function programErrorCode(e: unknown): number | null {
  const s = text(e);
  const dec = /"Custom":\s*(\d+)/.exec(s);
  if (dec) return Number(dec[1]);
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(s);
  if (hex) return parseInt(hex[1], 16);
  const anchor = /Error Number: (\d+)/.exec(s);
  return anchor ? Number(anchor[1]) : null;
}

export function classifyTradeError(e: unknown): TradeErrorKind {
  const s = text(e);
  if (/SignRejected|User rejected|rejected the request|4001/i.test(s)) return "rejected";
  const code = programErrorCode(e);
  if (code === PM_ERRORS.SlippageExceeded || code === PM_ERRORS.InsufficientOutput) return "slippage";
  if (code === PM_ERRORS.MarketExpired) return "expired";
  if (/no record of a prior credit|insufficient lamports|InvalidAccountForFee|insufficient funds for rent/i.test(s)) return "noSol";
  return "failed";
}
