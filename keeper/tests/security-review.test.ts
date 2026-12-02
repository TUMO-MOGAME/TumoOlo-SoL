// Security review (docs/security-review.md): keeper guards. Test names carry the finding id.
// These were written to PASS while the reported behaviour was present; after the fixes they assert the attack FAILS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { cityById } from "../src/cities.ts";
import { classifyExistingRule, decodeRule, pmMarketPda } from "../src/chain.ts";
import { classifyWindow, feedFromRule, feedHashMatches, minSettleAfter, signingRefusal } from "../src/settleLogic.ts";
import { fxMarket, rainMarket, WEATHER_SETTLE_MARGIN_S } from "../src/templates.ts";
import { localDayEnd } from "../src/time.ts";

const admin = Keypair.generate().publicKey;
const nairobi = cityById("nairobi")!;
const base = { city: nairobi.name, latE2: Math.round(nairobi.lat * 100), lonE2: Math.round(nairobi.lon * 100), metric: 0, date: 20261204 };

// SR-01b: a rule that copies the honest feed hash but sets settle_after in the middle of the measured day used to be
// attested as soon as the window opened. The keeper now refuses to sign before the precise local-day end + margin.
test("SR-01b keeper would attest a squatted rule whose settle_after is in the middle of the measured day", () => {
  const honest = feedFromRule(base);
  // 2026-12-04 12:00 Nairobi (UTC+3) = 09:00 UTC: half the day's rain has not fallen yet.
  const midDay = Date.parse("2026-12-04T09:00:00Z") / 1000;
  const squatted = { ...base, feedHash: honest.hash, settleAfter: midDay, creator: admin };

  assert.ok(feedHashMatches(feedFromRule(squatted), squatted), "the feed check alone still passes");
  assert.equal(classifyWindow(midDay + 60, squatted.settleAfter).kind, "settle");
  const refusal = signingRefusal(honest, squatted, admin);
  assert.ok(refusal && /before the measured day is final/.test(refusal), String(refusal));

  // Even one second before the template's bound is refused; the template's own value is accepted.
  const min = localDayEnd("2026-12-04", nairobi.tz) + WEATHER_SETTLE_MARGIN_S;
  assert.equal(minSettleAfter(honest), min);
  assert.equal(min, Date.parse("2026-12-04T21:00:00Z") / 1000 + 8 * 3600, "Nairobi midnight (21:00 UTC) + 8 h");
  assert.ok(signingRefusal(honest, { creator: admin, settleAfter: min - 1 }, admin));
  const plan = rainMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 50, temperatureMax: 25 });
  assert.equal(signingRefusal(honest, { creator: admin, settleAfter: plan.settleAfter }, admin), null);
});

test("SR-01b FX: the keeper never signs a rate before the next 00:00 UTC", () => {
  const fx = feedFromRule({ ...base, metric: 3 });
  const nextMidnight = Date.parse("2026-12-05T00:00:00Z") / 1000;
  assert.equal(minSettleAfter(fx), nextMidnight);
  assert.ok(signingRefusal(fx, { creator: admin, settleAfter: nextMidnight - 1 }, admin));
  const plan = fxMarket(nairobi, "2026-12-04", 129.4)!;
  assert.equal(signingRefusal(fx, { creator: admin, settleAfter: plan.settleAfter }, admin), null);
});

// SR-01: the keeper signs only rules created by the Config admin.
test("SR-01 keeper refuses to sign for a rule not created by the Config admin", () => {
  const honest = feedFromRule(base);
  const plan = rainMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 50, temperatureMax: 25 });
  const attacker = Keypair.generate().publicKey;
  const refusal = signingRefusal(honest, { creator: attacker, settleAfter: plan.settleAfter }, admin);
  assert.ok(refusal && /not the Config admin/.test(refusal), String(refusal));
});

// SR-01: open.ts used to log "exists" for any rule at the plan's address. It now classifies it.
test("SR-01 open.ts flags a pre-existing rule that the keeper did not create or that differs from the plan", () => {
  const plan = rainMarket(nairobi, "2026-12-04", { precipitationProbabilityMax: 50, temperatureMax: 25 });
  const pm = pmMarketPda(plan.marketId);
  const rule = (creator = admin, over: Partial<ReturnType<typeof decodeRule>> = {}) => ({
    pmMarket: pm, marketId: plan.marketId, creator, city: plan.city, latE2: plan.latE2, lonE2: plan.lonE2,
    metric: plan.metricIndex, comparison: plan.comparisonIndex, thresholdE6: plan.thresholdE6, date: plan.dateNum,
    endTs: plan.endTs, settleAfter: plan.settleAfter, feedHash: plan.feedHash, fallbackYes: plan.fallbackYes,
    status: 0, settledValueE6: 0n, yesWon: false, ...over,
  });
  assert.deepEqual(classifyExistingRule(plan, rule(), pm, admin), { kind: "ours" });
  assert.equal(classifyExistingRule(plan, rule(Keypair.generate().publicKey), pm, admin).kind, "foreign");
  const evil = classifyExistingRule(plan, rule(admin, { feedHash: Buffer.alloc(32, 0xee), fallbackYes: true }), pm, admin);
  assert.equal(evil.kind, "mismatch");
});
