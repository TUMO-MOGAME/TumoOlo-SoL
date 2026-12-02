// GET /api/agent/markets: public market summaries for the voice agent's client tools (findMarkets, explainMarket,
// quote, prepareTrade). Same data as the pages (getMarkets, cached 30 s), so the browser never needs an RPC URL.
// English wording: the agent speaks the user's language and translates as it talks.

import { createTranslator } from "next-intl";
import { CITIES } from "@/content/cities";
import en from "@/content/messages/en.json";
import { toAgentMarkets } from "@/lib/agent/summaries";
import { getMarkets } from "@/lib/chain";

export const dynamic = "force-dynamic";

export async function GET() {
  const { markets, nowS, source } = await getMarkets();
  const t = createTranslator({ locale: "en", messages: en, namespace: "market" });
  const translate = (key: string, values?: Record<string, string | number>) =>
    (t as unknown as (k: string, v?: Record<string, string | number>) => string)(key, values);
  return Response.json(
    { source, nowS, markets: toAgentMarkets(markets, nowS, CITIES, translate, "en") },
    { headers: { "cache-control": "no-store" } },
  );
}
