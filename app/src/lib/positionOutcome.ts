// Which side won a market, and what that means for a wallet's position. Pure, so tests/positions.test.mjs covers it.
//
// pm-AMM's `winning_side` byte is 1 = YES, 2 = NO, 0 = unresolved (verified on devnet; it is NOT the Side enum
// index). Our resolver resolves pm-AMM by CPI in the same instruction that marks the rule Settled or
// FallbackResolved, so both agree; the rule is the fallback for when the pm-AMM account couldn't be read.

import type { RuleStatus } from "./decode.ts";

export type Winner = "yes" | "no";

/** pm-AMM's winning_side byte: 1 = YES, 2 = NO, anything else (0 = unresolved) = no winner. */
export const PM_WINNING_SIDE = { yes: 1, no: 2 } as const;

export function winnerFromPmByte(resolved: boolean, winningSide: number): Winner | null {
  if (!resolved) return null;
  if (winningSide === PM_WINNING_SIDE.yes) return "yes";
  if (winningSide === PM_WINNING_SIDE.no) return "no";
  return null;
}

/** The winner from pm-AMM when it says so, else from our rule (settled by data, or resolved by the fallback). */
export function marketWinner(p: { pmResolved?: boolean; pmWinningSide?: number; ruleStatus?: RuleStatus; ruleYesWon?: boolean }): Winner | null {
  const fromPm = winnerFromPmByte(Boolean(p.pmResolved), p.pmWinningSide ?? 0);
  if (fromPm) return fromPm;
  if (p.ruleStatus === "Settled" || p.ruleStatus === "FallbackResolved") return p.ruleYesWon ? "yes" : "no";
  return null;
}

export type PositionOutcome =
  | { kind: "open" }
  | { kind: "won"; claimRaw: bigint }
  | { kind: "lost" }
  | { kind: "claimed" }
  | { kind: "none" };

/**
 * What a resolved market means for this wallet. Claiming pays 1 mUSDC per winning share, burns both sides and
 * closes both token accounts, so after a claim the balances are gone; `claimed` comes from this browser's record
 * of claims it made (lib/wallet/claimed.ts).
 */
export function positionOutcome(p: { winner: Winner | null; yes: bigint; no: bigint; claimed: boolean }): PositionOutcome {
  const zero = BigInt(0);
  if (!p.winner) return p.yes > zero || p.no > zero ? { kind: "open" } : { kind: "none" };
  const winning = p.winner === "yes" ? p.yes : p.no;
  const losing = p.winner === "yes" ? p.no : p.yes;
  if (winning > zero) return { kind: "won", claimRaw: winning };
  if (p.claimed) return { kind: "claimed" };
  if (losing > zero) return { kind: "lost" };
  return { kind: "none" };
}
