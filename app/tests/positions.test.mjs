// /positions accuracy: pm-AMM's winning_side byte (1 = YES, 2 = NO, 0 = unresolved), the fallback to our rule
// (settled or fallback-resolved), what a wallet's balances mean once a market resolves, the browser's claim record,
// and how many YES+NO pairs can be redeemed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/ts-hooks.mjs", import.meta.url);

const P = await import("../src/lib/positionOutcome.ts");
const Cl = await import("../src/lib/wallet/claimed.ts");
const M = await import("../src/lib/trade/math.ts");
const { decodePmMarket, PM_MARKET_DISCRIMINATOR } = await import("../src/lib/decode.ts");

const WALLET = "CzQ8h5kPEg7zQAxsd4p18oFh534x5Zx4RZ2JtFzeTSZm";
const MKT_A = "ChHh28qMEfCRczceiMe3SE6BdKEfoSXiHocq5LF131TG";
const MKT_B = "331z6QBLBtMNYcgN4vTWkk5xLDZ6RUwcaRBSViN4Gnv6";

// ---- winning side -------------------------------------------------------------

test("pm-AMM winning_side byte: 1 = YES, 2 = NO, 0 = unresolved (not the Side enum index)", () => {
  assert.deepEqual(P.PM_WINNING_SIDE, { yes: 1, no: 2 });
  assert.equal(P.winnerFromPmByte(true, 1), "yes");
  assert.equal(P.winnerFromPmByte(true, 2), "no");
  assert.equal(P.winnerFromPmByte(true, 0), null);
  assert.equal(P.winnerFromPmByte(true, 3), null);
  // Not resolved: the byte is ignored.
  assert.equal(P.winnerFromPmByte(false, 1), null);
  assert.equal(P.winnerFromPmByte(false, 2), null);
});

test("the winning_side byte is read from the right offset of a pm-AMM Market account", () => {
  // Layout as decodePmMarket reads it: 8 disc, 32 authority, 8 id, 4×32 keys, 2×i64, 3×u128, i64, 2×16 + 2×8 + 16,
  // then resolved (bool) and winning_side (u8).
  const resolvedAt = 8 + 32 + 8 + 128 + 16 + 48 + 8 + 64;
  const data = new Uint8Array(resolvedAt + 3 + 64 + 2);
  data.set(PM_MARKET_DISCRIMINATOR, 0);
  for (const [byte, want] of [[1, "yes"], [2, "no"]]) {
    data[resolvedAt] = 1;
    data[resolvedAt + 1] = byte;
    const m = decodePmMarket(MKT_A, data);
    assert.equal(P.winnerFromPmByte(m.resolved, m.winningSide), want);
  }
});

test("marketWinner: pm-AMM first, else our rule (settled by data or resolved by the fallback)", () => {
  assert.equal(P.marketWinner({ pmResolved: true, pmWinningSide: 1, ruleStatus: "Settled", ruleYesWon: true }), "yes");
  assert.equal(P.marketWinner({ pmResolved: true, pmWinningSide: 2, ruleStatus: "Settled", ruleYesWon: false }), "no");
  // pm-AMM account unreadable (null market): the rule decides.
  assert.equal(P.marketWinner({ ruleStatus: "Settled", ruleYesWon: true }), "yes");
  assert.equal(P.marketWinner({ ruleStatus: "Settled", ruleYesWon: false }), "no");
  assert.equal(P.marketWinner({ ruleStatus: "FallbackResolved", ruleYesWon: false }), "no");
  assert.equal(P.marketWinner({ ruleStatus: "FallbackResolved", ruleYesWon: true }), "yes");
  // pm-AMM says resolved but with an unknown byte: fall back to the rule.
  assert.equal(P.marketWinner({ pmResolved: true, pmWinningSide: 0, ruleStatus: "FallbackResolved", ruleYesWon: false }), "no");
  // Open everywhere: no winner, even if yes_won is still its default false.
  assert.equal(P.marketWinner({ pmResolved: false, pmWinningSide: 0, ruleStatus: "Open", ruleYesWon: false }), null);
  assert.equal(P.marketWinner({}), null);
});

// ---- what the position means ------------------------------------------------------

test("positionOutcome: won with the claimable amount, lost, claimed, open, nothing", () => {
  const o = (winner, yes, no, claimed = false) => P.positionOutcome({ winner, yes, no, claimed });
  // Unresolved.
  assert.deepEqual(o(null, 5n, 0n), { kind: "open" });
  assert.deepEqual(o(null, 0n, 0n), { kind: "none" });
  // YES won.
  assert.deepEqual(o("yes", 7_853_616n, 0n), { kind: "won", claimRaw: 7_853_616n });
  assert.deepEqual(o("yes", 0n, 3_000_000n), { kind: "lost" });
  assert.deepEqual(o("yes", 2_000_000n, 3_000_000n), { kind: "won", claimRaw: 2_000_000n }, "both sides: the winning side is claimable");
  // NO won (byte 2).
  assert.deepEqual(o("no", 0n, 4_000_000n), { kind: "won", claimRaw: 4_000_000n });
  assert.deepEqual(o("no", 4_000_000n, 0n), { kind: "lost" });
  // After a claim pm-AMM burns both sides and closes both accounts: only this browser's record remains.
  assert.deepEqual(o("yes", 0n, 0n, true), { kind: "claimed" });
  assert.deepEqual(o("no", 0n, 0n, true), { kind: "claimed" });
  assert.deepEqual(o("yes", 0n, 0n, false), { kind: "none" });
  // Holding the losing side only, with a claim record (e.g. claimed in another market tab): still "Claimed".
  assert.deepEqual(o("yes", 0n, 1n, true), { kind: "claimed" });
  // Winning shares still there beat a stale record.
  assert.deepEqual(o("yes", 1n, 0n, true), { kind: "won", claimRaw: 1n });
});

test("end to end: the pm-AMM byte through to what /positions says", () => {
  const say = (pmWinningSide, yes, no) => P.positionOutcome({ winner: P.marketWinner({ pmResolved: true, pmWinningSide }), yes, no, claimed: false }).kind;
  assert.equal(say(1, 5n, 0n), "won");
  assert.equal(say(1, 0n, 5n), "lost");
  assert.equal(say(2, 5n, 0n), "lost", "byte 2 is NO: a YES-only holder lost");
  assert.equal(say(2, 0n, 5n), "won");
});

// ---- the browser's claim record ------------------------------------------------------

test("claim record: parse is defensive, add de-duplicates, per wallet", () => {
  assert.deepEqual(Cl.parseClaimed(null), {});
  assert.deepEqual(Cl.parseClaimed("not json"), {});
  assert.deepEqual(Cl.parseClaimed("[1,2]"), {});
  assert.deepEqual(Cl.parseClaimed(JSON.stringify({ "bad wallet": [MKT_A], [WALLET]: [MKT_A, "x", 5, MKT_A] })), { [WALLET]: [MKT_A] });
  let rec = Cl.addClaimed({}, WALLET, MKT_A);
  rec = Cl.addClaimed(rec, WALLET, MKT_B);
  rec = Cl.addClaimed(rec, WALLET, MKT_A);
  assert.deepEqual(rec, { [WALLET]: [MKT_B, MKT_A] });
  assert.deepEqual(Cl.addClaimed(rec, "nope", MKT_A), rec, "a malformed wallet is ignored");
  assert.ok(Cl.claimedFor(rec, WALLET).has(MKT_A));
  assert.equal(Cl.claimedFor(rec, MKT_B).size, 0);
  assert.deepEqual(Cl.parseClaimed(JSON.stringify(rec)), rec, "round-trips");
});

test("claim record storage never throws without a browser", () => {
  assert.deepEqual(Cl.readClaimed(), {});
  assert.doesNotThrow(() => Cl.rememberClaim(WALLET, MKT_A));
});

// ---- redeem pairs ------------------------------------------------------------------

test("redeemablePairs is the smaller balance, never negative", () => {
  assert.equal(M.redeemablePairs(5_000_000n, 3_930_000n), 3_930_000n);
  assert.equal(M.redeemablePairs(1n, 9n), 1n);
  assert.equal(M.redeemablePairs(0n, 9n), 0n);
  assert.equal(M.redeemablePairs(9n, 0n), 0n);
  assert.equal(M.redeemablePairs(-1n, 9n), 0n);
});
