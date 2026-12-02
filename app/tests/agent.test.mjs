// Voice agent: client tool validation and wording, market summaries, session helpers, the token route's logic and
// rate limiter, the agent definition vs the code, and the self-hosted resampler (CSP: no cdn.jsdelivr.net).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTranslator } from "next-intl";
import { CITIES } from "../src/content/cities.ts";
import { exampleMarkets } from "../src/lib/fixtures.ts";
import { toAgentMarkets } from "../src/lib/agent/summaries.ts";
import {
  explainMarket, findMarkets, MAX_TRADE_USDC, normalize, parseAmount, parseSide, prepareTrade, quote, resolveCity, resolveTopics, TOOL_NAMES,
} from "../src/lib/agent/tools.ts";
import { contextFor, formatClock, LIBSAMPLERATE_PATH, marketIdFromPath, secondsLeft, SESSION_SECONDS, sessionLanguage } from "../src/lib/agent/session.ts";
import { clientIp, createRateLimiter } from "../src/lib/agent/rateLimit.ts";
import { ELEVENLABS_TOKEN_URL, handleTokenRequest } from "../src/lib/agent/token.ts";
import { PREPARE_TRADE_EVENT } from "../src/lib/tradeTicket.ts";

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..");
const repo = join(app, "..");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const en = json(join(app, "src/content/messages/en.json"));

/** A translator that throws on any missing key or missing value, so tests prove the wording comes from en.json. */
const strict = (namespace) => {
  const t = createTranslator({
    locale: "en",
    messages: en,
    namespace,
    onError: (e) => {
      throw e;
    },
  });
  return (key, values) => t(key, values);
};
const tTools = strict("agent.tools");
const tContext = strict("agent.context");
const tMarket = strict("market");

const CITY_REFS = CITIES.map((c) => ({ id: c.id, name: c.name }));
const NOW = 1_800_000_000;

/** Hand-made public summaries (the shape GET /api/agent/markets returns). */
const mk = (o) => ({
  id: "M_open",
  cityIds: ["nairobi"],
  topic: "rain",
  question: "Will at least 1 mm of rain fall in Nairobi on Fri 4 Dec?",
  rule: "YES if at least 1 mm of rain falls in Nairobi on Fri 4 Dec, local time.",
  yesChance: 0.6,
  phase: "open",
  endTs: NOW + 3600,
  tradingEnds: "Fri 4 Dec, 00:00 (Nairobi time)",
  settlesFrom: "Weather data by Open-Meteo (CC BY 4.0).",
  sourceUrl: "https://archive-api.open-meteo.com/",
  fallbackSide: "NO",
  example: false,
  ...o,
});
const MARKETS = [
  mk({}),
  mk({ id: "M_heat", topic: "heat", question: "Will Nairobi reach 26 °C on Fri 4 Dec?", endTs: NOW + 7200, yesChance: 0.4 }),
  mk({ id: "M_fx", topic: "currency", cityIds: ["nairobi"], question: "Will 1 US dollar buy at least 129 KES on Fri 4 Dec?", endTs: NOW + 100 }),
  mk({ id: "M_closed", phase: "closed", endTs: NOW - 10 }),
  mk({ id: "M_settled", phase: "settled", yesChance: 1 }),
  mk({ id: "M_noprice", yesChance: null }),
  mk({ id: "M_example", example: true }),
  mk({ id: "M_lagos", cityIds: ["lagos"], question: "Will at least 1 mm of rain fall in Lagos on Fri 4 Dec?" }),
  mk({ id: "M_sp", cityIds: ["sao-paulo"], question: "Will at least 1 mm of rain fall in São Paulo on Fri 4 Dec?" }),
];
const ctx = (o = {}) => ({ markets: MARKETS, cities: CITY_REFS, currentCityId: null, t: tTools, ...o });

/** Every string anywhere in a tool result. */
const strings = (v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
const assertCleanWording = (result) => {
  for (const s of strings(result)) {
    assert.doesNotMatch(s, /agent\.tools|errors\.|\{[a-zA-Z]+\}/, `raw key or placeholder in "${s}"`);
  }
};

// ---- argument validation ----

test("parseSide accepts YES/NO in any case and nothing else", () => {
  assert.equal(parseSide("YES"), "yes");
  assert.equal(parseSide(" no "), "no");
  for (const bad of ["maybe", "", "Y", 1, null, undefined, {}, ["yes"]]) assert.equal(parseSide(bad), null);
});

test("parseAmount: positive, finite, at most the cap", () => {
  assert.deepEqual(parseAmount(5), { ok: true, value: 5 });
  assert.deepEqual(parseAmount("12.5"), { ok: true, value: 12.5 });
  assert.deepEqual(parseAmount(MAX_TRADE_USDC), { ok: true, value: 100 });
  for (const bad of [NaN, Infinity, -Infinity, -1, 0, "", "abc", null, undefined, {}, 0.0000001]) {
    assert.deepEqual(parseAmount(bad), { ok: false, reason: "amountInvalid" }, String(bad));
  }
  assert.deepEqual(parseAmount(100.01), { ok: false, reason: "amountTooBig" });
  assert.deepEqual(parseAmount(1e9), { ok: false, reason: "amountTooBig" });
});

for (const tool of [quote, (a, c) => prepareTrade(a, c, () => assert.fail("must not dispatch"))]) {
  test(`${tool === quote ? "quote" : "prepareTrade"} rejects bad arguments with en.json wording`, () => {
    const cases = [
      [{ id: "M_open", side: "maybe", amount: 5 }, en.agent.tools.errors.side],
      [{ id: "M_open", amount: 5 }, en.agent.tools.errors.side],
      [{ id: "M_open", side: "YES", amount: NaN }, en.agent.tools.errors.amountInvalid],
      [{ id: "M_open", side: "YES", amount: -3 }, en.agent.tools.errors.amountInvalid],
      [{ id: "M_open", side: "YES", amount: 0 }, en.agent.tools.errors.amountInvalid],
      [{ id: "M_open", side: "YES", amount: 101 }, "The amount can be at most 100 test USDC."],
      [{ id: "nope", side: "YES", amount: 5 }, en.agent.tools.errors.unknownMarket],
      [{ side: "YES", amount: 5 }, en.agent.tools.errors.unknownMarket],
      [{ id: "M_closed", side: "YES", amount: 5 }, en.agent.tools.errors.closed],
      [{ id: "M_settled", side: "NO", amount: 5 }, en.agent.tools.errors.closed],
      [{ id: "M_example", side: "YES", amount: 5 }, en.agent.tools.errors.example],
      [{ id: "M_noprice", side: "YES", amount: 5 }, en.agent.tools.errors.noPrice],
      [null, en.agent.tools.errors.side],
    ];
    for (const [args, error] of cases) assert.deepEqual(tool(args, ctx()), { error }, JSON.stringify(args));
  });
}

test("prepareTrade dispatches exactly the ticket detail and returns the confirm-in-wallet message", () => {
  const sent = [];
  const r = prepareTrade({ id: "M_open", side: "No", amount: "7.5" }, ctx(), (d) => sent.push(d));
  assert.deepEqual(sent, [{ pmMarket: "M_open", side: "no", amountUsdc: 7.5 }]);
  assert.equal(r.ticketReady, true);
  assert.equal(r.message, "The ticket is filled in; please check it and confirm in your wallet.");
  assert.equal(r.risk, en.agent.tools.risk);
  assertCleanWording(r);
});

test("prepareTrade reports a failed dispatch instead of throwing", () => {
  const r = prepareTrade({ id: "M_open", side: "YES", amount: 5 }, ctx(), () => {
    throw new Error("no window");
  });
  assert.deepEqual(r, { error: en.agent.tools.errors.ticket });
});

test("the tools module has no path to a wallet: no sign/send calls", () => {
  for (const f of ["tools.ts", "summaries.ts", "session.ts"]) {
    const src = readFileSync(join(app, "src/lib/agent", f), "utf8");
    assert.doesNotMatch(src, /signTransaction|signAllTransactions|sendTransaction|signMessage|sendRawTransaction/, f);
  }
  const widget = readFileSync(join(app, "src/components/voice/VoiceSession.tsx"), "utf8");
  assert.doesNotMatch(widget, /signTransaction|signAllTransactions|sendTransaction|signMessage|sendRawTransaction|useWallet/);
});

test("the ticket event name matches the trade panel contract", () => {
  assert.equal(PREPARE_TRADE_EVENT, "nearcast:prepare-trade");
});

// ---- findMarkets ----

test("findMarkets filters by city (case and accents ignored) and topic, open only, soonest first", () => {
  const r = findMarkets({ city: "nairobi", topic: "any" }, ctx());
  assert.equal(r.city, "Nairobi");
  // Closed and settled markets are left out; examples are listed (and flagged), since they show how markets work.
  assert.deepEqual(r.markets.map((m) => m.id), ["M_fx", "M_open", "M_noprice", "M_example", "M_heat"]);
  assert.equal(r.markets.find((m) => m.id === "M_example").example, true);
  assert.equal(r.exampleNote, en.agent.tools.examples);
  assert.equal(r.markets[0].yesPercent, 60);
  assert.equal(r.markets.find((m) => m.id === "M_noprice").yesPercent, null);

  assert.deepEqual(findMarkets({ city: "NAIROBI", topic: "heat" }, ctx()).markets.map((m) => m.id), ["M_heat"]);
  assert.deepEqual(findMarkets({ city: "Nairobi", topic: "currency" }, ctx()).markets.map((m) => m.id), ["M_fx"]);
  assert.deepEqual(findMarkets({ city: "Nairobi", topic: "weather" }, ctx()).markets.map((m) => m.id), ["M_open", "M_noprice", "M_example", "M_heat"]);
  assert.deepEqual(findMarkets({ city: "Sao Paulo" }, ctx()).markets.map((m) => m.id), ["M_sp"]);
  assert.deepEqual(findMarkets({ city: "são paulo" }, ctx()).markets.map((m) => m.id), ["M_sp"]);
  assert.deepEqual(findMarkets({ city: "Lag" }, ctx()).markets.map((m) => m.id), ["M_lagos"]);
});

test("findMarkets: at most 5, never closed or settled markets", () => {
  const many = Array.from({ length: 9 }, (_, i) => mk({ id: `M${i}`, endTs: NOW + 1000 - i }));
  const r = findMarkets({ city: "Nairobi" }, ctx({ markets: [...many, mk({ id: "X", phase: "closed" })] }));
  assert.equal(r.markets.length, 5);
  assert.deepEqual(r.markets.map((m) => m.id), ["M8", "M7", "M6", "M5", "M4"]);
  const all = findMarkets({ city: "Nairobi" }, ctx()).markets.map((m) => m.id);
  assert.ok(!all.includes("M_closed") && !all.includes("M_settled"));
});

test("findMarkets: 'near me' uses the city on the page; unknown city and topic are errors", () => {
  assert.equal(findMarkets({ city: "near me" }, ctx({ currentCityId: "lagos" })).city, "Lagos");
  const none = findMarkets({ city: "near me" }, ctx());
  assert.equal(none.error, en.agent.tools.errors.unknownCity);
  const atlantis = findMarkets({ city: "Atlantis" }, ctx());
  assert.equal(atlantis.error, en.agent.tools.errors.unknownCity);
  assert.ok(atlantis.citiesWithMarkets.includes("Nairobi"));
  assert.ok(!atlantis.citiesWithMarkets.includes("Tokyo"));
  assert.deepEqual(findMarkets({ city: "Nairobi", topic: "volcanoes" }, ctx()), { error: en.agent.tools.errors.topic });
  const empty = findMarkets({ city: "Tokyo" }, ctx());
  assert.deepEqual(empty.markets, []);
  assert.equal(empty.note, "No markets are open for Tokyo right now. New markets open every day.");
  assertCleanWording(empty);
});

test("city and topic resolution helpers", () => {
  assert.equal(normalize("Bogotá"), "bogota");
  assert.equal(resolveCity("bogota", ctx())?.id, "bogota");
  assert.equal(resolveCity("Ho Chi Minh City", ctx())?.id, "ho-chi-minh-city");
  assert.equal(resolveCity("ab", ctx()), null); // too short for a prefix match
  assert.equal(resolveCity(42, ctx()), null);
  assert.deepEqual(resolveTopics(undefined), ["rain", "heat", "cold", "currency"]);
  assert.deepEqual(resolveTopics("FX"), ["currency"]);
  assert.equal(resolveTopics("sports"), null);
  assert.equal(resolveTopics(3), null);
});

// ---- explainMarket and quote wording ----

test("explainMarket uses only en.json wording and the market's own facts", () => {
  const r = explainMarket({ id: "M_open" }, ctx());
  assert.equal(r.yesMeans, MARKETS[0].rule);
  assert.equal(r.noMeans, en.agent.tools.noMeans);
  assert.equal(r.chance, "The market thinks YES is about 60% likely.");
  assert.equal(r.fallback, "If the data never arrives, this market resolves NO.");
  assert.equal(r.status, en.agent.tools.status.open);
  assert.equal(r.risk, en.agent.tools.risk);
  assert.equal(
    r.whatYouWinOrLose,
    "Roughly: 10 test USDC on YES pays about 16.67 if YES wins; 10 on NO pays about 25 if NO wins. If your side loses, you lose the whole 10.",
  );
  assert.equal(r.settlesFrom, MARKETS[0].settlesFrom);
  assertCleanWording(r);

  for (const id of ["M_closed", "M_settled", "M_noprice"]) {
    const x = explainMarket({ id }, ctx());
    assert.equal(x.whatYouWinOrLose, en.agent.tools.noStakeExample, id);
    assertCleanWording(x);
  }
  assert.equal(explainMarket({ id: "M_example" }, ctx()).exampleNote, en.agent.tools.examples);
  assert.equal(explainMarket({ id: "M_noprice" }, ctx()).chance, en.agent.tools.noPrice);
  assert.deepEqual(explainMarket({ id: "zzz" }, ctx()), { error: en.agent.tools.errors.unknownMarket });
  assert.deepEqual(explainMarket({}, ctx()), { error: en.agent.tools.errors.unknownMarket });
});

test("quote is indicative, from the side's price, and states the risk", () => {
  const yes = quote({ id: "M_open", side: "YES", amount: 6 }, ctx());
  assert.equal(yes.indicative, true);
  assert.equal(yes.approxShares, 10); // 6 / 0.6
  assert.equal(yes.payoutIfRight, 10);
  assert.equal(yes.profitIfRight, 4);
  assert.equal(yes.lossIfWrong, 6);
  assert.equal(yes.note, en.agent.tools.indicative);
  const no = quote({ id: "M_open", side: "no", amount: 4 }, ctx());
  assert.equal(no.approxShares, 10); // 4 / 0.4
  assertCleanWording(yes);
});

test("every agent.tools message key used in tools.ts exists in en.json", () => {
  const src = readFileSync(join(app, "src/lib/agent/tools.ts"), "utf8");
  const keys = [...src.matchAll(/\bt\(\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length > 10);
  const get = (path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), en.agent.tools);
  for (const k of keys) assert.equal(typeof get(k), "string", k);
  for (const reason of ["amountInvalid", "amountTooBig"]) assert.equal(typeof en.agent.tools.errors[reason], "string");
  for (const p of ["open", "closed", "settled", "fallback"]) assert.equal(typeof en.agent.tools.status[p], "string");
});

// ---- server summaries ----

test("toAgentMarkets turns example markets into public summaries in plain English", () => {
  const nowS = 1_764_633_600; // 2 Dec 2025 00:00 UTC
  const sums = toAgentMarkets(exampleMarkets(nowS), nowS, CITIES, tMarket, "en");
  assert.ok(sums.length > 10);
  for (const s of sums) {
    assert.ok(s.question.endsWith("?"), s.question);
    assert.ok(s.rule.startsWith("YES if"), s.rule);
    assert.ok(["rain", "heat", "cold", "currency"].includes(s.topic));
    assert.ok(s.cityIds.length >= 1);
    assert.equal(s.example, true);
    assert.ok(s.yesChance === null || (s.yesChance >= 0 && s.yesChance <= 1));
    assert.match(s.tradingEnds, /\((.+ time|UTC)\)$/);
    assert.ok(["YES", "NO"].includes(s.fallbackSide));
    // Public data only: nothing that could be a key, an RPC URL or a creator wallet.
    assert.equal(Object.keys(s).sort().join(), "cityIds,endTs,example,fallbackSide,id,phase,question,rule,settlesFrom,sourceUrl,topic,tradingEnds,yesChance");
  }
  // FX markets belong to every listed city with that currency.
  const eur = sums.find((s) => s.topic === "currency" && s.cityIds.includes("paris"));
  if (eur) assert.ok(eur.cityIds.includes("berlin") && eur.cityIds.includes("madrid"));
  const nairobiRain = sums.find((s) => s.topic === "rain" && s.cityIds.includes("nairobi"));
  assert.match(nairobiRain.question, /Nairobi/);
});

// ---- session helpers ----

test("session helpers: clock, cap, market path, language", () => {
  assert.equal(SESSION_SECONDS, 180);
  assert.equal(formatClock(180), "3:00");
  assert.equal(formatClock(163), "2:43");
  assert.equal(formatClock(9), "0:09");
  assert.equal(formatClock(-5), "0:00");
  assert.equal(secondsLeft(0, 0), 180);
  assert.equal(secondsLeft(0, 61_500), 119);
  assert.equal(secondsLeft(0, 999_999), 0);
  assert.equal(marketIdFromPath("/m/AbC123"), "AbC123");
  assert.equal(marketIdFromPath("/m/AbC123/"), "AbC123");
  assert.equal(marketIdFromPath("/"), null);
  assert.equal(marketIdFromPath("/m/a/b"), null);
  assert.equal(sessionLanguage("en"), undefined);
  assert.equal(sessionLanguage("fr"), "fr");
  assert.equal(sessionLanguage("sw"), undefined); // no preset yet
});

test("contextual updates name only public data", () => {
  assert.equal(
    contextFor({ pathname: "/m/M_open" }, MARKETS, tContext),
    'User is viewing market M_open: "Will at least 1 mm of rain fall in Nairobi on Fri 4 Dec?", YES chance 60%.',
  );
  assert.match(contextFor({ pathname: "/m/M_noprice" }, MARKETS, tContext), /no price yet/);
  assert.equal(contextFor({ pathname: "/m/unknown" }, MARKETS, tContext), null);
  assert.equal(contextFor({ pathname: "/", cityName: "Lagos" }, MARKETS, tContext), "User is viewing markets for Lagos.");
  assert.equal(contextFor({ pathname: "/privacy" }, MARKETS, tContext), null);
});

// ---- token route logic ----

const okFetch = (calls) => async (url, init) => {
  calls.push({ url, init });
  return new Response(JSON.stringify({ token: "tok_123", conversation_id: "conv_1" }), { status: 200 });
};
const ENV = { ELEVENLABS_API_KEY: "sk_secret_key_value", ELEVENLABS_AGENT_ID: "agent_secret_id" };

test("token route: 503 not_configured when either env var is missing, without calling ElevenLabs", async () => {
  for (const env of [{}, { ELEVENLABS_API_KEY: "k" }, { ELEVENLABS_AGENT_ID: "a" }, { ELEVENLABS_API_KEY: " ", ELEVENLABS_AGENT_ID: "a" }]) {
    const calls = [];
    const r = await handleTokenRequest({ env, ip: "1.1.1.1", limiter: createRateLimiter(), fetchImpl: okFetch(calls) });
    assert.equal(r.status, 503);
    assert.equal(r.body.error, "not_configured");
    assert.equal(r.headers["cache-control"], "no-store");
    assert.equal(calls.length, 0);
  }
});

test("token route: returns only the token, sends the key as a header, never leaks key or agent id", async () => {
  const calls = [];
  const r = await handleTokenRequest({ env: ENV, ip: "1.1.1.1", secFetchSite: "same-origin", limiter: createRateLimiter(), fetchImpl: okFetch(calls) });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { token: "tok_123" });
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal(calls[0].url, `${ELEVENLABS_TOKEN_URL}?agent_id=agent_secret_id`);
  assert.equal(calls[0].init.headers["xi-api-key"], "sk_secret_key_value");
  assert.equal(calls[0].init.cache, "no-store");
  const out = JSON.stringify(r);
  assert.ok(!out.includes("sk_secret_key_value") && !out.includes("agent_secret_id"));
});

test("token route: upstream failures are 502 without detail; cross-site is 403", async () => {
  const bad = async () => new Response("{\"detail\":\"invalid key sk_secret_key_value\"}", { status: 401 });
  const errSpy = console.error;
  console.error = () => {};
  try {
    const r = await handleTokenRequest({ env: ENV, ip: "a", secFetchSite: "same-origin", limiter: createRateLimiter(), fetchImpl: bad });
    assert.deepEqual([r.status, r.body], [502, { error: "agent_unavailable" }]);
    const noToken = await handleTokenRequest({ env: ENV, ip: "a", secFetchSite: "same-origin", limiter: createRateLimiter(), fetchImpl: async () => new Response("{}") });
    assert.equal(noToken.status, 502);
    const thrown = await handleTokenRequest({ env: ENV, ip: "a", secFetchSite: "same-origin", limiter: createRateLimiter(), fetchImpl: async () => { throw new Error("net"); } });
    assert.equal(thrown.status, 502);
  } finally {
    console.error = errSpy;
  }
  const calls = [];
  const cross = await handleTokenRequest({ env: ENV, ip: "a", secFetchSite: "cross-site", limiter: createRateLimiter(), fetchImpl: okFetch(calls) });
  assert.equal(cross.status, 403);
  assert.equal(calls.length, 0);
});

test("token route: 5 a minute per IP, then 429 with Retry-After", async () => {
  const limiter = createRateLimiter({ capacity: 5, windowMs: 60_000 });
  const calls = [];
  const req = (ip, nowMs) => handleTokenRequest({ env: ENV, ip, secFetchSite: "same-origin", limiter, fetchImpl: okFetch(calls), nowMs });
  for (let i = 0; i < 5; i++) assert.equal((await req("9.9.9.9", 1000)).status, 200);
  const limited = await req("9.9.9.9", 1000);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers["retry-after"], "12");
  assert.equal(calls.length, 5);
  assert.equal((await req("8.8.8.8", 1000)).status, 200); // another IP has its own bucket
  assert.equal((await req("9.9.9.9", 13_000)).status, 200); // one token back after 12 s
});

test("rate limiter: refill, cap, and bounded memory", () => {
  const l = createRateLimiter({ capacity: 2, windowMs: 1000, maxKeys: 3 });
  assert.equal(l.take("a", 0).ok, true);
  assert.equal(l.take("a", 0).ok, true);
  assert.deepEqual(l.take("a", 0), { ok: false, retryAfterS: 1 });
  assert.equal(l.take("a", 500).ok, true);
  assert.equal(l.take("a", 10_000).ok, true); // never more than capacity
  assert.equal(l.take("a", 10_000).ok, true);
  assert.equal(l.take("a", 10_000).ok, false);
  for (const k of ["b", "c", "d", "e", "f"]) l.take(k, 20_000);
  assert.ok(l.size() <= 3);
  assert.equal(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" })), "203.0.113.7");
  assert.equal(clientIp(new Headers({ "x-real-ip": "198.51.100.2" })), "198.51.100.2");
  assert.equal(clientIp(new Headers()), "unknown");
});

// ---- agent definition vs code ----

test("agent.json: the 4 client tools match the code, wait for a response, and auth + guardrails are on", () => {
  const def = json(join(repo, "scripts/elevenlabs/agent.json"));
  assert.deepEqual(def.tools.map((t) => t.name), [...TOOL_NAMES]);
  for (const tool of def.tools) {
    assert.equal(tool.type, "client");
    assert.equal(tool.expects_response, true, tool.name);
    assert.equal(tool.parameters.type, "object");
    for (const r of tool.parameters.required) assert.ok(tool.parameters.properties[r], `${tool.name}.${r}`);
  }
  const byName = Object.fromEntries(def.tools.map((t) => [t.name, t.parameters]));
  assert.deepEqual(Object.keys(byName.findMarkets.properties), ["city", "topic"]);
  assert.deepEqual(byName.findMarkets.properties.topic.enum.filter((x) => x !== "any").every((x) => resolveTopics(x)), true);
  for (const name of ["quote", "prepareTrade"]) {
    assert.deepEqual(Object.keys(byName[name].properties), ["id", "side", "amount"]);
    assert.deepEqual(byName[name].properties.side.enum, ["YES", "NO"]);
  }
  const cc = def.conversation_config;
  assert.equal(cc.conversation.max_duration_seconds, SESSION_SECONDS);
  assert.equal(cc.agent.prompt.built_in_tools.language_detection.params.system_tool_type, "language_detection");
  assert.match(cc.agent.prompt.prompt, /You can lose the whole amount you put in/);
  assert.match(cc.agent.prompt.prompt, /seed phrase/);
  assert.match(cc.agent.prompt.prompt, /financial advice/);
  assert.match(cc.agent.first_message, /test money/);
  assert.equal(def.platform_settings.auth.enable_auth, true);
  assert.equal(def.platform_settings.guardrails.focus.is_enabled, true);
  assert.equal(def.platform_settings.guardrails.prompt_injection.is_enabled, true);
  // The session's language override only uses languages the agent has presets for.
  for (const lang of ["es", "fr", "pt", "ar", "hi", "zh"]) {
    assert.equal(sessionLanguage(lang), lang);
    assert.ok(cc.language_presets[lang].overrides.agent.first_message, lang);
  }
});

test("create-agent.mjs never prints or logs the API key", () => {
  const src = readFileSync(join(repo, "scripts/elevenlabs/create-agent.mjs"), "utf8");
  const keyLines = src.split("\n").filter((l) => l.includes("ELEVENLABS_API_KEY"));
  for (const l of keyLines) assert.doesNotMatch(l, /console\.|stdout|stderr\.write\(.*ELEVENLABS_API_KEY\}/, l);
  assert.doesNotMatch(src, /console\.log/);
});

test("no ElevenLabs secret is ever exposed as a NEXT_PUBLIC_ variable", () => {
  const walk = (dir) =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|mjs|js|json)$/.test(f) ? [p] : [];
    });
  for (const f of walk(join(app, "src"))) assert.doesNotMatch(readFileSync(f, "utf8"), /NEXT_PUBLIC_ELEVENLABS/, f);
});

// ---- self-hosted resampler (CSP has no cdn.jsdelivr.net) ----

test("the libsamplerate worklet is self-hosted, byte-identical to the version @elevenlabs/client pins", () => {
  // pnpm layout: @elevenlabs/client sits next to the real @elevenlabs/react folder.
  const reactDir = realpathSync(join(app, "node_modules/@elevenlabs/react"));
  const clientDir = join(dirname(reactDir), "client");
  const resamplerDir = join(app, "node_modules/@alexanderolsen/libsamplerate-js");
  const loader = readFileSync(join(clientDir, "dist/platform/web/addLibsamplerateModule.js"), "utf8");
  const pinned = /libsamplerate-js@([\d.]+)\/dist\/libsamplerate\.worklet\.js/.exec(loader)?.[1];
  assert.ok(pinned, "the client's CDN fallback URL changed: re-check the libsampleratePath option");
  assert.ok(LIBSAMPLERATE_PATH.includes(`libsamplerate-js-${pinned}/`), `self-hosted copy must be version ${pinned}`);
  const hosted = readFileSync(join(app, "public", LIBSAMPLERATE_PATH));
  const pkg = readFileSync(join(resamplerDir, "dist/libsamplerate.worklet.js"));
  assert.ok(hosted.equals(pkg));
  assert.equal(json(join(resamplerDir, "package.json")).version, pinned);
});
