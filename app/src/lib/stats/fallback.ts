// Rate-limit helpers for /stats. Pure (timers only), so tests/stats.test.mjs covers them.

/** Thrown for HTTP 429 so callers can tell "slow down" from other failures. */
export class RateLimitedError extends Error {
  constructor(method: string) {
    super(`RPC ${method} rate limited (HTTP 429)`);
    this.name = "RateLimitedError";
  }
}

export type Served<T> = {
  value: T | null;
  /** True when the latest read failed and `value` is the last good one. */
  stale: boolean;
  error?: "rateLimited" | "unavailable";
};

/**
 * Keeps the last good result. `serve(load)` returns fresh numbers when `load` succeeds; when it fails (for example
 * a 429 from the RPC), it returns the last good numbers marked stale, or null if there have never been any.
 * Concurrent calls share one load.
 */
export function createLastGood<T>() {
  let last: T | null = null;
  let inflight: Promise<Served<T>> | null = null;
  return {
    get last() {
      return last;
    },
    serve(load: () => Promise<T>): Promise<Served<T>> {
      inflight ??= (async (): Promise<Served<T>> => {
        try {
          last = await load();
          return { value: last, stale: false };
        } catch (e) {
          const error = e instanceof RateLimitedError ? "rateLimited" : "unavailable";
          return { value: last, stale: last !== null, error };
        } finally {
          inflight = null;
        }
      })();
      return inflight;
    },
  };
}

/** Spaces calls out so at most `perSecond` start in any second (OrbitFlare's free tier allows 10 req/s). */
export function createThrottle(perSecond: number, now: () => number = Date.now, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {
  const gap = 1000 / perSecond;
  let next = 0;
  return async () => {
    const t = now();
    const slot = Math.max(t, next);
    next = slot + gap;
    if (slot > t) await sleep(slot - t);
  };
}

/** Run `fn`, retrying after a back-off when it throws RateLimitedError. */
export async function withRetry<T>(fn: () => Promise<T>, { tries = 3, baseMs = 1000, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)) } = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof RateLimitedError) || attempt + 1 >= tries) throw e;
      await sleep(baseMs * 2 ** attempt);
    }
  }
}

/** Map with at most `limit` calls in flight, keeping the input order. Stops at the first error. */
export async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
