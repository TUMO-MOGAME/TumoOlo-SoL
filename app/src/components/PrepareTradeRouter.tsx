"use client";

// Global half of the voice-agent contract (lib/tradeTicket.ts): a prepared ticket for ANOTHER market (or from a page
// with no trade panel) navigates to that market with ?side=…&amount=…, which its trade panel reads to prefill.
// A ticket for the market already on screen is left to that page's trade panel. Nothing is ever submitted.

import { useEffect } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { parsePrepareTradeDetail, PREPARE_TRADE_EVENT } from "@/lib/tradeTicketParse";

export function PrepareTradeRouter() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const onPrepare = (e: Event) => {
      const detail = parsePrepareTradeDetail((e as CustomEvent).detail);
      if (!detail) return;
      if (pathname === `/m/${detail.pmMarket}`) return; // the trade panel on this page handles it
      const q = new URLSearchParams({ side: detail.side, amount: String(detail.amountUsdc) });
      router.push(`/m/${detail.pmMarket}?${q.toString()}`);
    };
    window.addEventListener(PREPARE_TRADE_EVENT, onPrepare);
    return () => window.removeEventListener(PREPARE_TRADE_EVENT, onPrepare);
  }, [pathname, router]);

  return null;
}
