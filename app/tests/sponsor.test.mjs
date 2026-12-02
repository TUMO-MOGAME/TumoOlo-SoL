// Fee sponsor for test wallets: every refusal path, and that it pays each wallet once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/ts-hooks.mjs", import.meta.url);
const { handleSponsorRequest, parseSponsorKey, createDailyCap, DAILY_PAYOUT_CAP, SPONSOR_LAMPORTS, DEVNET_GENESIS, SPONSOR_FLOOR_LAMPORTS } = await import(
  "../src/lib/sponsor/fund.ts"
);
const { createRateLimiter } = await import("../src/lib/agent/rateLimit.ts");

const WALLET = "4TuFTsq7Pc9TVxHZRZTdxXtGvEhrEMUEX1F7LGN4jpMv";
const SPONSOR = "CzQ8h5kPEg7zQAxsd4p18oFh534x5Zx4RZ2JtFzeTSZm";

function setup({ genesis = DEVNET_GENESIS, walletLamports = 0, sponsorLamports = 1_000_000_000, failSend = false } = {}) {
  const sent = [];
  const deps = {
    genesisHash: async () => genesis,
    balance: async (a) => (a === SPONSOR ? sponsorLamports : walletLamports),
    sponsorAddress: () => SPONSOR,
    transfer: async (to, lamports) => {
      if (failSend) throw new Error("boom");
      sent.push({ to, lamports });
      return "sig" + sent.length;
    },
  };
  return { deps, sent, funded: new Set(), dailyCap: createDailyCap(), limiter: createRateLimiter({ capacity: 3, windowMs: 3_600_000 }) };
}

const req = (s, over = {}) =>
  handleSponsorRequest({ configured: true, wallet: WALLET, ip: "1.2.3.4", secFetchSite: "same-origin", ...s, ...over });

test("pays a new empty wallet 0.01 SOL, once", async () => {
  const s = setup();
  const r = await req(s);
  assert.equal(r.status, 200);
  assert.equal(r.body.lamports, SPONSOR_LAMPORTS);
  assert.deepEqual(s.sent, [{ to: WALLET, lamports: 10_000_000 }]);
  const again = await req(s);
  assert.equal(again.status, 409);
  assert.equal(s.sent.length, 1);
});

test("refuses when not configured, cross-site, or a bad wallet", async () => {
  const s = setup();
  assert.equal((await req(s, { configured: false })).status, 503);
  assert.equal((await req(s, { secFetchSite: "cross-site" })).status, 403);
  assert.equal((await req(s, { secFetchSite: null })).status, 403);
  for (const w of [undefined, 42, "", "not-base58-0OIl", "x".repeat(50)]) assert.equal((await req(s, { wallet: w })).status, 400);
  assert.equal(s.sent.length, 0);
});

test("refuses anything but devnet", async () => {
  const s = setup({ genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" });
  assert.equal((await req(s)).body.error, "not_devnet");
  assert.equal(s.sent.length, 0);
});

test("skips wallets that already have SOL", async () => {
  const s = setup({ walletLamports: 5_000_000 });
  assert.equal((await req(s)).body.error, "already_has_sol");
  assert.equal(s.sent.length, 0);
});

test("stops paying when the sponsor is near its floor", async () => {
  const s = setup({ sponsorLamports: SPONSOR_FLOOR_LAMPORTS + SPONSOR_LAMPORTS - 1 });
  assert.equal((await req(s)).body.error, "sponsor_empty");
});

test("rate-limits per IP (3 per hour)", async () => {
  const s = setup();
  const wallets = ["11111111111111111111111111111112", "11111111111111111111111111111113", "11111111111111111111111111111114", "11111111111111111111111111111115"];
  const codes = [];
  for (const w of wallets) codes.push((await req(s, { wallet: w })).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
});

test("a failed send can be retried", async () => {
  const s = setup({ failSend: true });
  assert.equal((await req(s)).status, 502);
  assert.equal(s.funded.has(WALLET), false);
  assert.equal(s.dailyCap.used(), 0, "a failed send gives its daily slot back");
});

test("refusals after the claim give the wallet and the daily slot back", async () => {
  const s = setup({ sponsorLamports: 0 });
  assert.equal((await req(s)).body.error, "sponsor_empty");
  assert.equal(s.funded.has(WALLET), false);
  assert.equal(s.dailyCap.used(), 0);
  const rich = setup({ walletLamports: 5_000_000 });
  assert.equal((await req(rich)).body.error, "already_has_sol");
  assert.equal(rich.funded.has(WALLET), true, "remembered, so it isn't checked again");
  assert.equal(rich.dailyCap.used(), 0);
});

test("daily cap: 40 payouts per UTC day per instance, then 503 daily_cap; resets at 00:00 UTC", async () => {
  assert.equal(DAILY_PAYOUT_CAP, 40);
  const cap = createDailyCap(2);
  const day = Date.parse("2026-12-02T23:59:00Z");
  assert.ok(cap.take(day) && cap.take(day));
  assert.equal(cap.take(day), false);
  assert.equal(cap.take(day + 60_000), true, "a new UTC day");
});

test("parses a Solana CLI keypair file, rejects anything else", () => {
  assert.equal(parseSponsorKey(JSON.stringify(Array.from({ length: 64 }, (_, i) => i))).length, 64);
  for (const bad of [undefined, "", "[1,2,3]", "{}", "not json", JSON.stringify(Array(64).fill(256))]) assert.equal(parseSponsorKey(bad), null);
});
