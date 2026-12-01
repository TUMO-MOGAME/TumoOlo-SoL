// The app's city list is a copy of the keeper's (the keeper opens markets for these cities). Fail if they diverge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CITIES as APP } from "../src/content/cities.ts";
import { CITIES as KEEPER } from "../../keeper/src/cities.ts";

test("app/src/content/cities.ts matches keeper/src/cities.ts exactly", () => {
  assert.deepEqual(APP, KEEPER);
});

test("40 cities with unique ids and names, valid coordinates and timezones", () => {
  assert.equal(APP.length, 40);
  assert.equal(new Set(APP.map((c) => c.id)).size, APP.length);
  assert.equal(new Set(APP.map((c) => c.name)).size, APP.length);
  for (const c of APP) {
    assert.ok(Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180, c.id);
    assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: c.tz }), c.id);
    assert.ok(new TextEncoder().encode(c.name).length <= 32, c.id);
  }
});
