// GET /api/agent/token: mints a short-lived ElevenLabs conversation token (WebRTC) for the private voice agent.
// The API key and agent id stay on the server (ELEVENLABS_API_KEY, ELEVENLABS_AGENT_ID; never NEXT_PUBLIC_*).
// Not cached; rate-limited per IP (5 a minute); 503 { error: "not_configured" } when the env vars are missing.
// Browser same-origin only: requests without "Sec-Fetch-Site: same-origin" get 403 (SR-04). That stops cross-site
// browser use (CSRF) only; a script can send the header, so the per-IP limit is what caps scripted use.

import type { NextRequest } from "next/server";
import { clientIp, createRateLimiter } from "@/lib/agent/rateLimit";
import { handleTokenRequest } from "@/lib/agent/token";

export const dynamic = "force-dynamic";

const limiter = createRateLimiter({ capacity: 5, windowMs: 60_000 });

export async function GET(request: NextRequest) {
  const result = await handleTokenRequest({
    env: { ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY, ELEVENLABS_AGENT_ID: process.env.ELEVENLABS_AGENT_ID },
    ip: clientIp(request.headers),
    secFetchSite: request.headers.get("sec-fetch-site"),
    limiter,
  });
  return Response.json(result.body, { status: result.status, headers: result.headers });
}
