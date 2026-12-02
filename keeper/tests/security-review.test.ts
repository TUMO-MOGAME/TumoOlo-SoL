// Security review (docs/security-review.md): keeper reproductions. Test names carry the finding id.
// These tests PASS while the reported behaviour is present; flip them into guards when the findings are fixed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cityById } from "../src/cities.ts";
import { classifyWindow, feedFromRule, feedHashMatches, weatherDateOk } from "../src/settleLogic.ts";

// SR-01b: the keeper validates a rule's feed (city, coordinates, metric, date → URL → hash) but never checks the
// rule's TIMING against its date or the template, nor who created it. A squatter's rule that copies the honest
// feed hash but sets settle_after in the middle of the measured day is attested as soon as the window opens.
test("SR-01b keeper would attest a squatted rule whose settle_after is in the middle of the measured day", () => {
  const nairobi = cityById("nairobi")!;
  const base = { city: nairobi.name, latE2: Math.round(nairobi.lat * 100), lonE2: Math.round(nairobi.lon * 100), metric: 0, date: 20261204 };
  const honest = feedFromRule(base);
  // 2026-12-04 12:00 Nairobi (UTC+3) = 09:00 UTC: half the day's rain has not fallen yet.
  const midDay = Date.parse("2026-12-04T09:00:00Z") / 1000;
  const squatted = { ...base, feedHash: honest.hash, settleAfter: midDay };

  assert.ok(feedHashMatches(feedFromRule(squatted), squatted), "feed check passes: the hash is the honest one");
  assert.equal(classifyWindow(midDay + 60, squatted.settleAfter).kind, "settle", "keeper is in its settle window");
  // Open-Meteo's archive already serves a row for the current day (checked live on 2 Dec 2026 11:45 UTC:
  // Nairobi 2026-12-02 precipitation_sum = 3.70 mm while the day was still running), and the row's date matches.
  const sameDayRow = { daily: { time: ["2026-12-04"], precipitation_sum: [0.4] } };
  assert.ok(weatherDateOk(sameDayRow, "2026-12-04"), "the only date check passes");
});
