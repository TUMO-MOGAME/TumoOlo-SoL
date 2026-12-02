// Security review (docs/security-review.md): reproductions for the server routes. Test names carry the finding id.
// These tests PASS while the reported behaviour is present; flip them into guards when the findings are fixed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/ts-hooks.mjs", import.meta.url);
const { handleSponsorRequest, DEVNET_GENESIS, SPONSOR_LAMPORTS } = await import("../src/lib/sponsor/fund.ts");
const { createRateLimiter, clientIp } = await import("../src/lib/agent/rateLimit.ts");
const { handleTokenRequest } = await import("../src/lib/agent/token.ts");

const SPONSOR = "CzQ8h5kPEg7zQAxsd4p18oFh534x5Zx4RZ2JtFzeTSZm";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A syntactically valid, distinct base58 address per i (what a script gets from Keypair.generate()). */
const freshWallet = (i) => "So1" + Array.from({ length: 40 }, (_, k) => B58[(i * 7 + k * 13) % 58]).join("");

function chain({ delayMs = 0 } = {}) {
  const sent = [];
  const tick = () => new Promise((r) => setTimeout(r, delayMs));
  const deps = {
    genesisHash: async () => (await tick(), DEVNET_GENESIS),
    balance: async (a) => (await tick(), a === SPONSOR ? 1_000_000_000 : 0),
    sponsorAddress: () => SPONSOR,
    transfer: async (to, lamports) => (sent.push({ to, lamports }), "sig" + sent.length),
  };
  return { deps, sent };
}

// SR-04: the same-origin check only rejects requests that SEND a foreign Sec-Fetch-Site. curl, scripts and any
// non-browser client simply omit the header and pass.
test("SR-04 sponsor: a request without Sec-Fetch-Site (curl, scripts) is paid", async () => {
  const { deps, sent } = chain();
  const r = await handleSponsorRequest({
    configured: true, wallet: freshWallet(1), ip: "203.0.113.9", secFetchSite: null,
    limiter: createRateLimiter({ capacity: 3, windowMs: 3_600_000 }), funded: new Set(), deps,
  });
  assert.equal(r.status, 200);
  assert.equal(sent.length, 1);
});

test("SR-04 token: a request without Sec-Fetch-Site mints an ElevenLabs conversation token", async () => {
  const r = await handleTokenRequest({
    env: { ELEVENLABS_API_KEY: "k", ELEVENLABS_AGENT_ID: "a" }, ip: "203.0.113.9", secFetchSite: undefined,
    limiter: createRateLimiter({ capacity: 5, windowMs: 60_000 }),
    fetchImpl: async () => new Response(JSON.stringify({ token: "conv-token" }), { status: 200 }),
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.token, "conv-token");
});

// SR-05: "once per wallet" is enforced only after three awaits, so concurrent requests for one wallet all pass
// the `funded.has` check before any of them records the wallet. The per-IP bucket (3) is the only cap.
test("SR-05 sponsor: concurrent requests for ONE wallet are each paid", async () => {
  const { deps, sent } = chain({ delayMs: 5 });
  const s = { limiter: createRateLimiter({ capacity: 3, windowMs: 3_600_000 }), funded: new Set() };
  const wallet = freshWallet(2);
  const rs = await Promise.all(
    [0, 1, 2].map(() =>
      handleSponsorRequest({ configured: true, wallet, ip: "203.0.113.10", secFetchSite: "same-origin", ...s, deps }),
    ),
  );
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
  assert.equal(sent.length, 3, "one wallet paid 3 × 0.01 SOL");
  assert.ok(sent.every((x) => x.to === wallet && x.lamports === SPONSOR_LAMPORTS));
});

// SR-06: wallets are free to generate and all state (funded set, rate limiter) lives in one serverless instance's
// memory. Only the per-IP-per-instance bucket stands between a script and the sponsor balance.
test("SR-06 sponsor: fresh wallets from rotating IPs drain the sponsor; a new instance forgets everything", async () => {
  const { deps, sent } = chain();
  const instance = () => ({ limiter: createRateLimiter({ capacity: 3, windowMs: 3_600_000 }), funded: new Set() });
  let s = instance();
  for (let i = 0; i < 100; i++) {
    if (i === 50) s = instance(); // cold start / another instance: the same wallets are "new" again
    const r = await handleSponsorRequest({
      configured: true, wallet: freshWallet(i % 50), ip: `198.51.100.${Math.floor(i / 3)}`, secFetchSite: null, ...s, deps,
    });
    assert.equal(r.status, 200, `request ${i}`);
  }
  assert.equal(sent.length, 100); // 100 × 0.01 SOL = the whole 1 SOL sponsor float, to only 50 distinct wallets
});

// SR-07 (informational): clientIp trusts the FIRST x-forwarded-for entry. Safe on Vercel (its edge overwrites
// x-forwarded-for), spoofable behind any proxy that appends instead.
test("SR-07 clientIp takes the client-controllable first x-forwarded-for entry", () => {
  const h = new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" });
  assert.equal(clientIp(h), "6.6.6.6");
});
