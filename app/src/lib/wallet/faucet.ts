// pm-AMM's devnet faucet: 1,000 mUSDC per wallet per hour, plus a small devnet SOL drip for "player" wallets when
// the faucet's SOL reserve allows (it answers `solSkipped: "reserve"` when it doesn't). Test money only.

import { FAUCET_URL } from "../trade/constants.ts";

export type FaucetResult =
  | { ok: true; signature: string; usdc: number; sol: number; solSkipped?: string }
  | { ok: false; reason: "rateLimited" | "unreachable" | "refused"; message: string; retryAfterS?: number };

/** Turns the faucet's HTTP answer into a FaucetResult. Pure, so tests cover it. */
export function parseFaucetResponse(status: number, body: unknown, retryAfterHeader: string | null): FaucetResult {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (status >= 200 && status < 300 && b.ok === true && typeof b.signature === "string") {
    return {
      ok: true,
      signature: b.signature,
      usdc: typeof b.amount === "number" ? b.amount : 0,
      sol: typeof b.sol === "number" ? b.sol : 0,
      ...(typeof b.solSkipped === "string" ? { solSkipped: b.solSkipped } : {}),
    };
  }
  const message = typeof b.error === "string" ? b.error.slice(0, 200) : `HTTP ${status}`;
  const retry = Number(retryAfterHeader);
  if (status === 429) return { ok: false, reason: "rateLimited", message, ...(retry > 0 ? { retryAfterS: retry } : {}) };
  return { ok: false, reason: "refused", message };
}

/** Asks the faucet for test money (and SOL, if it has some to spare). Never throws. */
export async function requestTestMoney(wallet: string): Promise<FaucetResult> {
  try {
    const res = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet, role: "player" }),
    });
    const body = await res.json().catch(() => ({}));
    return parseFaucetResponse(res.status, body, res.headers.get("Retry-After"));
  } catch (e) {
    return { ok: false, reason: "unreachable", message: e instanceof Error ? e.message.slice(0, 200) : "network error" };
  }
}
