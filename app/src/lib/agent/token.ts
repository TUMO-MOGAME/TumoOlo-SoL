// Logic behind GET /api/agent/token, with the environment, fetch and rate limiter injected so tests can run it
// without Next or a network. The API key and agent id never appear in a response or a log line.

import type { RateLimiter } from "./rateLimit.ts";

export const ELEVENLABS_TOKEN_URL = "https://api.elevenlabs.io/v1/convai/conversation/token";

export type TokenEnv = { ELEVENLABS_API_KEY?: string; ELEVENLABS_AGENT_ID?: string };

export type TokenResult = { status: number; body: Record<string, string>; headers: Record<string, string> };

const NO_STORE = { "cache-control": "no-store" };

export async function handleTokenRequest({
  env,
  ip,
  secFetchSite,
  limiter,
  fetchImpl = fetch,
  nowMs = Date.now(),
}: {
  env: TokenEnv;
  ip: string;
  /** The Sec-Fetch-Site request header; browsers send it, so a cross-site page can't mint tokens with our quota. */
  secFetchSite?: string | null;
  limiter: RateLimiter;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<TokenResult> {
  const apiKey = env.ELEVENLABS_API_KEY?.trim();
  const agentId = env.ELEVENLABS_AGENT_ID?.trim();
  if (!apiKey || !agentId) {
    return { status: 503, body: { error: "not_configured", message: "Voice agent not configured" }, headers: NO_STORE };
  }
  // SR-04: the header must be PRESENT and same-origin (browsers always send it). This stops cross-site browser
  // requests (CSRF) only: a script can set the header itself, which is why the per-IP limit below still matters.
  if (secFetchSite !== "same-origin") {
    return { status: 403, body: { error: "forbidden" }, headers: NO_STORE };
  }
  const limit = limiter.take(ip, nowMs);
  if (!limit.ok) {
    return {
      status: 429,
      body: { error: "rate_limited" },
      headers: { ...NO_STORE, "retry-after": String(limit.retryAfterS) },
    };
  }
  try {
    const res = await fetchImpl(`${ELEVENLABS_TOKEN_URL}?agent_id=${encodeURIComponent(agentId)}`, {
      headers: { "xi-api-key": apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[agent] token request failed with HTTP ${res.status}`);
      return { status: 502, body: { error: "agent_unavailable" }, headers: NO_STORE };
    }
    const data = (await res.json()) as { token?: unknown };
    if (typeof data.token !== "string" || data.token === "") {
      console.error("[agent] token response had no token");
      return { status: 502, body: { error: "agent_unavailable" }, headers: NO_STORE };
    }
    // Only the short-lived conversation token goes to the browser: not the key, not the agent id.
    return { status: 200, body: { token: data.token }, headers: NO_STORE };
  } catch (e) {
    console.error("[agent] token request error:", e instanceof Error ? e.name : "unknown");
    return { status: 502, body: { error: "agent_unavailable" }, headers: NO_STORE };
  }
}
