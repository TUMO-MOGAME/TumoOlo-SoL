// In-memory token bucket per key (client IP). Every conversation token costs agent minutes, so the token route is
// limited. In-memory means per server instance: good enough for a demo; a shared store (e.g. Upstash) would make it
// global across Vercel instances.

export type RateLimiter = {
  /** Takes one token for `key`. `retryAfterS` is set when the bucket is empty. */
  take(key: string, nowMs?: number): { ok: true } | { ok: false; retryAfterS: number };
  /** Number of keys tracked (for tests). */
  size(): number;
};

export function createRateLimiter({
  capacity = 5,
  windowMs = 60_000,
  maxKeys = 10_000,
}: { capacity?: number; windowMs?: number; maxKeys?: number } = {}): RateLimiter {
  const refillPerMs = capacity / windowMs;
  const buckets = new Map<string, { tokens: number; at: number }>();

  function prune(nowMs: number) {
    for (const [k, b] of buckets) {
      if (b.tokens + (nowMs - b.at) * refillPerMs >= capacity) buckets.delete(k);
    }
    // Still too many (a flood of distinct keys): drop the oldest entries.
    while (buckets.size >= maxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
  }

  return {
    take(key, nowMs = Date.now()) {
      let b = buckets.get(key);
      if (!b) {
        if (buckets.size >= maxKeys) prune(nowMs);
        b = { tokens: capacity, at: nowMs };
        buckets.set(key, b);
      } else {
        b.tokens = Math.min(capacity, b.tokens + Math.max(0, nowMs - b.at) * refillPerMs);
        b.at = nowMs;
      }
      if (b.tokens >= 1) {
        b.tokens -= 1;
        return { ok: true };
      }
      return { ok: false, retryAfterS: Math.max(1, Math.ceil((1 - b.tokens) / refillPerMs / 1000)) };
    },
    size: () => buckets.size,
  };
}

/** The client's IP from the proxy headers (Vercel sets x-forwarded-for). "unknown" shares one bucket. */
export function clientIp(headers: Pick<Headers, "get">): string {
  const xff = headers.get("x-forwarded-for");
  const first = xff?.split(",")[0]?.trim();
  return first || headers.get("x-real-ip")?.trim() || "unknown";
}
