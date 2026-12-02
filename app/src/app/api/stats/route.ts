// GET /api/stats: Nearcast's traction numbers, counted from devnet (see lib/stats/load.ts).
// Read at request time only, so `next build` makes no RPC calls for it. The CDN may reuse a response for a minute.

import { getStats } from "@/lib/stats/load";

export const dynamic = "force-dynamic";

export async function GET() {
  const served = await getStats();
  return Response.json(served, {
    status: served.value ? 200 : 503,
    headers: { "cache-control": served.value ? "public, s-maxage=60, stale-while-revalidate=300" : "no-store" },
  });
}
