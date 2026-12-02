// Pure trading logic: quote maths and slippage minOut, the 2% fee display, the voice agent's prepare-trade payload
// validator, query-param prefill parsing, the burner-key storage format and the faucet's answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./helpers/ts-hooks.mjs", import.meta.url);

const M = await import("../src/lib/trade/math.ts");
const TT = await import("../src/lib/tradeTicketParse.ts");
const Ticket = await import("../src/lib/tradeTicket.ts");
const B = await import("../src/lib/wallet/burnerFormat.ts");
const F = await import("../src/lib/wallet/faucet.ts");
const { base58Encode } = await import("../src/lib/base58.ts");

const MARKET = "sjMwuRcfz1qTdPCdw5hdZh3rfBCpMxMPhqc71jhzo8w";

// ---- amounts and slippage -------------------------------------------------

test("parseAmount: plain decimals to raw 6-dp units", () => {
  assert.equal(M.parseAmount("5"), 5_000_000n);
  assert.equal(M.parseAmount("12.5"), 12_500_000n);
  assert.equal(M.parseAmount("0,75"), 750_000n);
  assert.equal(M.parseAmount(".5"), 500_000n);
  assert.equal(M.parseAmount(" 1.000001 "), 1_000_001n);
  for (const bad of ["", "0", "0.0", "-1", "1e3", "abc", "1.0000001", "NaN", "Infinity", ".", "1..2"]) {
    assert.equal(M.parseAmount(bad), null, bad);
  }
});

test("minOutput = floor(quote × (1 − slippage)), 1% by default", () => {
  assert.equal(M.DEFAULT_SLIPPAGE_BPS, 100);
  assert.equal(M.minOutput(8_484_998n, 100), 8_400_148n);
  assert.equal(M.minOutput(1_000_000n, 50), 995_000n);
  assert.equal(M.minOutput(0n, 100), 0n);
  // Out-of-range slippage is clamped (min 0.1%, max 10%); NaN falls back to the default.
  assert.equal(M.minOutput(1_000_000n, 5_000), 900_000n);
  assert.equal(M.minOutput(1_000_000n, 0), 999_000n);
  assert.equal(M.minOutput(1_000_000n, Number.NaN), 990_000n);
});

test("direction: buy/sell × yes/no", () => {
  assert.equal(M.direction("buy", "yes"), "usdcToYes");
  assert.equal(M.direction("buy", "no"), "usdcToNo");
  assert.equal(M.direction("sell", "yes"), "yesToUsdc");
  assert.equal(M.direction("sell", "no"), "noToUsdc");
});

// ---- fee display ---------------------------------------------------------

test("the 2% fee: off the input on a buy, grossed up from the output on a sell", () => {
  assert.equal(M.feePercentLabel(), "2%");
  assert.equal(M.buyFee(5_000_000n), 100_000n);
  assert.equal(M.buyFee(1n), 0n);
  // Selling for 9.80 net means 10.00 gross, so the fee is 0.20.
  assert.equal(M.sellFee(9_800_000n), 200_000n);
  assert.equal(M.sellFee(0n), 0n);
});

test("summarizeQuote: shares, average price (fee included), payout and minOut", () => {
  const buy = M.summarizeQuote("buy", "yes", 5_000_000n, 8_000_000n, 100);
  assert.equal(buy.feeRaw, 100_000n);
  assert.equal(buy.avgPrice, 0.625);
  assert.equal(buy.payoutIfWinRaw, 8_000_000n);
  assert.equal(buy.minOutRaw, 7_920_000n);
  const sell = M.summarizeQuote("sell", "no", 4_000_000n, 1_960_000n, 200);
  assert.equal(sell.feeRaw, 40_000n);
  assert.equal(sell.avgPrice, 0.49);
  assert.equal(sell.payoutIfWinRaw, null);
  assert.equal(sell.minOutRaw, 1_920_800n);
  assert.equal(M.summarizeQuote("buy", "yes", 5_000_000n, 0n, 100).avgPrice, null);
});

test("estimateTrade is fee-aware and moves the price the right way", () => {
  const pool = { reserveYes: 100e6, reserveNo: 100e6, lZero: 1e6 / Math.sqrt(86_400), endTs: 2_000_000_000 };
  const now = pool.endTs - 86_400;
  const p0 = M.yesPrice(pool, now);
  const buyYes = M.estimateTrade(pool, now, "buy", "yes", 5_000_000n);
  const buyNo = M.estimateTrade(pool, now, "buy", "no", 5_000_000n);
  assert.ok(buyYes.outRaw > 4_900_000n, "a 5 mUSDC buy at ~50% returns more than 4.9 shares");
  assert.ok(buyYes.priceAfter > p0 && buyNo.priceAfter < p0);
  assert.equal(M.estimateTrade(pool, now, "buy", "yes", 0n), null);
});

test("positionValue at the current price", () => {
  assert.equal(M.positionValue(10_000_000n, 0n, 0.6), 6);
  assert.equal(M.positionValue(0n, 10_000_000n, 0.6), 4);
  assert.equal(M.positionValue(10_000_000n, 10_000_000n, 0.3), 10);
  assert.equal(M.positionValue(10_000_000n, 0n, 1.5), 10); // clamped
});

test("formatting helpers", () => {
  assert.equal(M.formatRaw(1_234_567_890n, "en"), "1,234.57");
  assert.equal(M.shortAddress(MARKET), "sjMw…zo8w");
  assert.equal(M.formatChance(0.623, "en"), "62.3%");
});

// ---- prepare-trade event payload --------------------------------------------

test("PREPARE_TRADE_EVENT name is stable", () => {
  assert.equal(Ticket.PREPARE_TRADE_EVENT, "nearcast:prepare-trade");
  assert.equal(TT.PREPARE_TRADE_EVENT, Ticket.PREPARE_TRADE_EVENT);
  assert.equal(TT.MAX_TICKET_USDC, 100);
});

test("parsePrepareTradeDetail accepts a good ticket and rounds to 6 decimals", () => {
  assert.deepEqual(TT.parsePrepareTradeDetail({ pmMarket: MARKET, side: "yes", amountUsdc: 5 }), { pmMarket: MARKET, side: "yes", amountUsdc: 5 });
  assert.deepEqual(TT.parsePrepareTradeDetail({ pmMarket: MARKET, side: "no", amountUsdc: 100 }), { pmMarket: MARKET, side: "no", amountUsdc: 100 });
  assert.equal(TT.parsePrepareTradeDetail({ pmMarket: MARKET, side: "no", amountUsdc: 1.23456789 }).amountUsdc, 1.234568);
});

test("parsePrepareTradeDetail rejects bad sides, NaN, negative, zero, over-cap and junk", () => {
  const bad = [
    null,
    "yes",
    {},
    { pmMarket: MARKET, side: "YES", amountUsdc: 5 },
    { pmMarket: MARKET, side: "maybe", amountUsdc: 5 },
    { pmMarket: MARKET, side: "yes", amountUsdc: Number.NaN },
    { pmMarket: MARKET, side: "yes", amountUsdc: Infinity },
    { pmMarket: MARKET, side: "yes", amountUsdc: -1 },
    { pmMarket: MARKET, side: "yes", amountUsdc: 0 },
    { pmMarket: MARKET, side: "yes", amountUsdc: 100.01 },
    { pmMarket: MARKET, side: "yes", amountUsdc: "5" },
    { pmMarket: "not-an-address", side: "yes", amountUsdc: 5 },
    { pmMarket: "../../admin", side: "yes", amountUsdc: 5 },
  ];
  for (const b of bad) assert.equal(TT.parsePrepareTradeDetail(b), null, JSON.stringify(b));
});

test("the agreed contract: dispatchPrepareTrade fires the event; dispatchValidPrepareTrade validates first", () => {
  assert.equal(TT.dispatchValidPrepareTrade({ pmMarket: MARKET, side: "yes", amountUsdc: 5 }), false); // no window in node
  const seen = [];
  globalThis.window = new EventTarget();
  globalThis.window.addEventListener(TT.PREPARE_TRADE_EVENT, (e) => seen.push(e.detail));
  try {
    assert.equal(TT.dispatchValidPrepareTrade({ pmMarket: MARKET, side: "no", amountUsdc: 7.5 }), true);
    assert.equal(TT.dispatchValidPrepareTrade({ pmMarket: MARKET, side: "no", amountUsdc: 500 }), false);
    Ticket.dispatchPrepareTrade({ pmMarket: MARKET, side: "yes", amountUsdc: 3 });
    assert.deepEqual(seen, [{ pmMarket: MARKET, side: "no", amountUsdc: 7.5 }, { pmMarket: MARKET, side: "yes", amountUsdc: 3 }]);
    // Whatever arrives on the event is re-validated by listeners.
    assert.equal(TT.parsePrepareTradeDetail({ pmMarket: MARKET, side: "yes", amountUsdc: 1000 }), null);
  } finally {
    delete globalThis.window;
  }
});

// ---- query-param prefill ---------------------------------------------------

test("parsePrefillParams reads ?side=…&amount=…", () => {
  assert.deepEqual(TT.parsePrefillParams({ side: "yes", amount: "5" }), { side: "yes", amountUsdc: 5 });
  assert.deepEqual(TT.parsePrefillParams({ side: "NO", amount: "12.25" }), { side: "no", amountUsdc: 12.25 });
  assert.deepEqual(TT.parsePrefillParams({ side: ["no", "yes"], amount: ["3"] }), { side: "no", amountUsdc: 3 });
  assert.deepEqual(TT.parsePrefillParams({}), {});
  assert.deepEqual(TT.parsePrefillParams({ side: "maybe", amount: "-5" }), {});
  assert.deepEqual(TT.parsePrefillParams({ side: "yes", amount: "101" }), { side: "yes" });
  assert.deepEqual(TT.parsePrefillParams({ amount: "1e2" }), {});
  assert.deepEqual(TT.parsePrefillParams({ amount: "0" }), {});
  assert.deepEqual(TT.parsePrefillParams({ side: null, amount: null }), {});
});

test("prefillHref round-trips through parsePrefillParams", () => {
  const href = TT.prefillHref("en", { pmMarket: MARKET, side: "no", amountUsdc: 2.5 });
  assert.equal(href, `/en/m/${MARKET}?side=no&amount=2.5`);
  const q = new URL(href, "https://x.test").searchParams;
  assert.deepEqual(TT.parsePrefillParams({ side: q.get("side"), amount: q.get("amount") }), { side: "no", amountUsdc: 2.5 });
});

// ---- burner storage format -------------------------------------------------

test("burner storage: versioned JSON with a base58 64-byte secret key", () => {
  const secret = Uint8Array.from({ length: 64 }, (_, i) => (i * 7 + 3) % 256);
  const raw = B.encodeBurner(secret, 1_764_000_000_000);
  assert.equal(B.BURNER_STORAGE_KEY, "nearcast:burner:v1");
  const parsed = JSON.parse(raw);
  assert.deepEqual(Object.keys(parsed).sort(), ["createdAt", "secretKey", "v"]);
  assert.equal(parsed.v, 1);
  assert.equal(parsed.secretKey, base58Encode(secret));
  const back = B.decodeBurner(raw);
  assert.deepEqual([...back.secretKey], [...secret]);
  assert.equal(back.createdAt, 1_764_000_000_000);
});

test("burner storage: leading zero bytes survive base58", () => {
  const secret = new Uint8Array(64);
  secret[63] = 9;
  assert.deepEqual([...B.decodeBurner(B.encodeBurner(secret, 1)).secretKey], [...secret]);
});

test("burner storage: malformed entries are refused", () => {
  assert.throws(() => B.encodeBurner(new Uint8Array(32), 1));
  for (const raw of [null, "", "not json", "{}", '{"v":2,"secretKey":"abc","createdAt":1}', '{"v":1,"secretKey":"0OIl","createdAt":1}', JSON.stringify({ v: 1, secretKey: base58Encode(new Uint8Array(32).fill(1)), createdAt: 1 })]) {
    assert.equal(B.decodeBurner(raw), null, String(raw));
  }
});

// ---- faucet answers ----------------------------------------------------------

test("parseFaucetResponse: success, SOL skipped, rate limit, refusal", () => {
  assert.deepEqual(F.parseFaucetResponse(200, { ok: true, signature: "sig", amount: 1000, sol: 0.02 }, null), { ok: true, signature: "sig", usdc: 1000, sol: 0.02 });
  assert.deepEqual(F.parseFaucetResponse(200, { ok: true, signature: "sig", amount: 1000, sol: 0, solSkipped: "reserve" }, null), { ok: true, signature: "sig", usdc: 1000, sol: 0, solSkipped: "reserve" });
  assert.deepEqual(F.parseFaucetResponse(429, { error: "This wallet already used the faucet — try again in 60 min" }, "3600"), {
    ok: false,
    reason: "rateLimited",
    message: "This wallet already used the faucet — try again in 60 min",
    retryAfterS: 3600,
  });
  assert.deepEqual(F.parseFaucetResponse(500, "oops", null), { ok: false, reason: "refused", message: "HTTP 500" });
});
