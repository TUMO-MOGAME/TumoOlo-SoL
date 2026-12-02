export const PREPARE_TRADE_EVENT = "nearcast:prepare-trade";
export type PrepareTradeDetail = { pmMarket: string; side: "yes" | "no"; amountUsdc: number };
export function dispatchPrepareTrade(detail: PrepareTradeDetail): void {
  window.dispatchEvent(new CustomEvent<PrepareTradeDetail>(PREPARE_TRADE_EVENT, { detail }));
}
