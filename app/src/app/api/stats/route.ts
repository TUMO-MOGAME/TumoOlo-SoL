// GET /api/stats: Nearcast's traction numbers, counted from devnet (see lib/stats/load.ts).
// Read at request time only, so `next build` makes no RPC calls for it. Answers at once from this instance's live
// numbers or the committed snapshot; a live refresh (capped at 40 s) runs after the response. The CDN may reuse a
// response for a minute.

import { after } from "next/server";
import { getStats } from "@/lib/stats/load";

export const dynamic = "force-dynamic";
/** Room for the 40 s refresh that runs after the response. */
export const maxDuration = 60;

export async function GET() {
  const served = await getStats(after);
  return Response.json(served, {
    status: served.value ? 200 : 503,
    headers: { "cache-control": served.value ? "public, s-maxage=60, stale-while-revalidate=300" : "no-store" },
  });
}
