# Voice agent (ElevenLabs Agents)

The Nearcast voice agent (plan.md §6, research.md §5). Status: **built** (2 Dec 2026, branch `agent/app-voice`).
The code is tested offline only: it has not yet run against the live ElevenLabs API. That needs Tumo's key (§9).

**The rule:** the agent explains and prepares. It never signs, never sends a transaction and never holds a key.
The user presses Confirm in their own wallet, and only the resolver program settles a market.

API names were checked against `@elevenlabs/react` 1.24.0 / `@elevenlabs/client` 1.38.0's own type definitions and
against the ElevenLabs API reference on 2 Dec 2026 (links in [Sources](#sources)).

## 1. Shape

```text
Browser (every page)
  VoiceButton (light pill)  --press-->  VoiceSession (lazy chunk: ConversationProvider + useConversation)
     |  1. getUserMedia (mic permission; only after the press)
     |  2. GET /api/agent/token  -> { token }          (server: ElevenLabs GET /v1/convai/conversation/token)
     |  3. startSession({ conversationToken, connectionType: "webrtc", libsampleratePath })
     |  client tools run here, on GET /api/agent/markets (public summaries)
     v
  prepareTrade --> dispatchPrepareTrade() ("nearcast:prepare-trade" event) --> trade panel fills the ticket
                   --> user checks it and taps Confirm --> own wallet signs --> pm-AMM swap
```

| File | What |
|---|---|
| `app/src/components/voice/VoiceButton.tsx` | The "Talk to Nearcast" pill, mounted once in `app/src/app/[locale]/layout.tsx`. Loads the session chunk when the browser is idle or on hover/focus, never on first paint |
| `app/src/components/voice/VoiceSession.tsx` | One conversation: mic → token → session, states, 3-minute countdown, End, contextual updates, the 4 client tools |
| `app/src/lib/agent/tools.ts` | The tools as pure functions (data, translator and dispatcher injected) |
| `app/src/lib/agent/summaries.ts` | Server: rules + prices → public `AgentMarket` summaries |
| `app/src/lib/agent/session.ts` | Session cap, clock, page → contextual update, language override |
| `app/src/lib/agent/token.ts`, `rateLimit.ts` | Token route logic and the per-IP token bucket |
| `app/src/app/api/agent/token/route.ts` | `GET /api/agent/token` |
| `app/src/app/api/agent/markets/route.ts` | `GET /api/agent/markets` |
| `app/src/lib/tradeTicket.ts` | The contract with the trade panel (identical copy on both branches) |
| `app/src/content/messages/en.json` → `agent` | All copy: widget, errors, contextual updates, tool wording |
| `scripts/elevenlabs/agent.json` | The agent definition (prompt, first messages, tools, guardrails) |
| `scripts/elevenlabs/create-agent.mjs` | Creates or updates the agent and its tools from `agent.json` |
| `app/public/vendor/libsamplerate-js-2.1.2/` | Self-hosted resampler worklet (see §7) |
| `app/tests/agent.test.mjs` | 27 tests (§8) |

- The agent is **private** (`platform_settings.auth.enable_auth: true`), so a page can only start it with a token from our server.
- Client tools are browser functions. They read public market data and change only UI state (navigation and the
  ticket event). None of them can reach a wallet's signing method; a test greps for sign/send calls.

## 2. System prompt

The live text is `conversation_config.agent.prompt.prompt` in `scripts/elevenlabs/agent.json`. It is the draft below
plus a few lines learned while building: quotes are indicative, only call `prepareTrade` on a clear request, never read
market ids aloud, tool results are English (translate when speaking), examples can't be traded, and "User is viewing…"
messages are context, not something to read out.

```text
You are Nearcast's guide. Nearcast is a demo of prediction markets about weather and exchange rates in the
user's city, on Solana devnet. All money here is test money with no real value.

Your job:
- Help the user find markets for their city (findMarkets), explain one in plain words (explainMarket),
  give an indicative price for a trade (quote), and fill in the trade ticket (prepareTrade).
- Explain a market like this: what YES means, what NO means, the current price as a chance
  ("the market thinks about 62% likely"), when trading ends, where the data comes from, and what happens if
  the data never arrives (the fallback side).
- Every time you talk about a trade, state the risk: "You can lose the whole amount you put in."
- Say "test money, no real value" whenever you mention an amount.
(+ the build-time lines above)

Never:
- Give financial advice, tell the user which side to pick, or predict the outcome. If asked, say you can explain
  the market but the choice is theirs.
- Sign, send or confirm anything. You can only fill in the ticket. The user confirms in their own wallet.
- Ask for, accept or repeat a seed phrase, private key, password or wallet export. If the user offers one,
  tell them to stop, never share it with anyone, and move on.
- Ask for personal details. You don't need the user's name, address or exact location.
- Invent markets, prices or numbers. Use only what the tools return. If a tool fails, say so.

Reply in the language the user speaks. Use short sentences and plain words. Numbers: say amounts as
"5 test dollars", prices as a percent.
```

First message: "Hi, I can explain the markets for your city. Which city should I look at? Everything here uses test
money." Translations for es, fr, pt, ar, hi and zh are in `conversation_config.language_presets` (machine-drafted:
review before launch).

## 3. Client tools

Created as standalone **client** tools (`POST /v1/convai/tools`, `tool_config.type: "client"`) and attached to the agent
through `conversation_config.agent.prompt.tool_ids` (the inline `tools` field is deprecated). Each has
`expects_response: true` (wait for the result) and `response_timeout_secs: 20`. Names and parameters must match the
code; `tests/agent.test.mjs` checks `agent.json` against `TOOL_NAMES` and the argument names.

In the app they are registered with `useConversationClientTool(name, handler)` inside `ConversationProvider`. A
handler must return `string | number | void`, so each returns `JSON.stringify(result)`. Tools never throw; on failure
they return `{ "error": "<plain reason from en.json>" }`. Every argument is validated again in the code.

Data: `GET /api/agent/markets` → `{ source, nowS, markets: AgentMarket[] }`, built from `getMarkets()` (the same
30-second cache the pages use), so the browser never sees an RPC URL. Fields: `id` (pm-AMM market), `cityIds`,
`topic` (rain/heat/cold/currency), `question`, `rule`, `yesChance`, `phase`, `endTs`, `tradingEnds`, `settlesFrom`,
`sourceUrl`, `fallbackSide`, `example`. English wording from the `market` messages; the agent translates when it speaks.
The widget refetches at most every 30 s.

| Tool | Parameters | Returns | Side effect |
|---|---|---|---|
| `findMarkets` | `city` (string; "near me" = the city on the page), `topic` (rain, heat, cold, currency, any) | Up to 5 **open** markets, soonest to close first: `id`, `question`, `yesPercent`, `closes`. City matching ignores case and accents (Sao Paulo = São Paulo) and accepts a 3+ letter prefix. Unknown city → `error` + `citiesWithMarkets` | Opens that city's list |
| `explainMarket` | `id` | `yesMeans` (the rule sentence), `noMeans`, `chance`, `status`, `tradingEnds`, `settlesFrom`, `sourceUrl`, `fallback`, `whatYouWinOrLose` (per 10 test USDC: 10/p if YES, 10/(1−p) if NO, lose the 10 otherwise), `risk` | Opens the market page |
| `quote` | `id`, `side` (YES/NO), `amount` (0 < amount ≤ 100) | **Indicative**: `approxShares = amount / price`, `payoutIfRight`, `profitIfRight`, `lossIfWrong`, plus a note that it leaves out price impact and fees and that the trade panel shows the exact quote | none |
| `prepareTrade` | `id`, `side`, `amount` (same limits) | `{ ticketReady: true, message: "The ticket is filled in; please check it and confirm in your wallet." }` | `dispatchPrepareTrade({ pmMarket, side: "yes"/"no", amountUsdc })`; if the user is on another page it navigates to the market page first and dispatches 400 ms after it loads |

`quote` and `prepareTrade` reject: a side other than YES/NO; a non-numeric, NaN, infinite, zero, negative or > 100
amount; an unknown market; a closed, settled or fallback-resolved market; an example market; a market with no usable
price. The cap is `MAX_TRADE_USDC` in `tools.ts`.

Why `quote` is indicative and not the panel's exact quote: the exact quote simulates the swap with the user's wallet
(pm-AMM's `estimateSwapOutput` is wrong on short markets, status.md), which belongs to the trade panel. The agent says so.

## 4. Guardrails

| Layer | What |
|---|---|
| Code | Tools can't sign. `prepareTrade` only dispatches a browser event. Side, amount, market and phase validated in the handler, not trusted from the model |
| Prompt | §2: risk line, "test money", no advice, no keys or seed phrases, tools-only numbers |
| ElevenLabs | `platform_settings.guardrails`: `focus` and `prompt_injection` (the dashboard's "Manipulation") enabled, `version: "1"`; both included at no extra cost and end the call when triggered. No custom guardrail (billed per response) |
| Session | 3-minute cap: `conversation.max_duration_seconds: 180` on the agent, plus a client countdown that ends the session at 0. Token route limited to 5 per minute per IP |
| UI | "AI · test money · you sign every trade" on the pill and in the panel; the panel says the voice goes to ElevenLabs |
| Privacy | No user id, wallet or location sent to the agent; contextual updates name only the city or market on screen |

## 5. Contextual updates

`sendContextualUpdate(text)` (from `useConversation`) adds context without making the agent reply. Sent when the
session connects and whenever the page changes (deduplicated):

- market page: `User is viewing market <id>: "<question>", YES chance 62%.` (or "no price yet")
- home page with `?city=`: `User is viewing markets for Nairobi.`
- after `prepareTrade`: `The trade ticket on screen is filled in. The user must check it and confirm in their own wallet.`

Wording is in `en.json` → `agent.context`. Not yet sent (needs the trade panel's events): price moved ≥ 5 points,
wallet connected yes/no, trade confirmed.

## 6. Token route

`GET /api/agent/token` (`dynamic = "force-dynamic"`, `cache-control: no-store` on every response):

| Case | Response |
|---|---|
| `ELEVENLABS_API_KEY` or `ELEVENLABS_AGENT_ID` missing | 503 `{ "error": "not_configured" }`; the widget says "The voice guide isn't set up yet" |
| `Sec-Fetch-Site` present and not `same-origin` | 403 (another site can't spend our minutes from a visitor's browser) |
| More than 5 in a minute from one IP (`x-forwarded-for`) | 429 + `Retry-After` |
| ElevenLabs error, timeout (10 s) or no token | 502 `{ "error": "agent_unavailable" }` (logged with the status only) |
| OK | 200 `{ "token": "…" }`: only the token; never the key or the agent id |

Upstream call: `GET https://api.elevenlabs.io/v1/convai/conversation/token?agent_id=…` with header `xi-api-key`.
The rate limiter is in memory, so it is per server instance; a shared store would make it global.

Client: `startSession({ conversationToken, connectionType: "webrtc", libsampleratePath, overrides? })`. In this SDK
version `startSession` returns `void`; failures arrive through `onError` and the status (`disconnected | connecting |
connected | error`), and `mode` is `speaking | listening`. For non-English UI locales with a preset (es, fr, pt, ar,
hi, zh) the session starts with `overrides.agent.language`, which the agent allows through
`platform_settings.overrides.conversation_config_override.agent.language: true`. Swahili has no preset yet: the
agent starts in English and the `language_detection` tool switches if the user speaks another configured language.

## 7. CSP

Already allowed in `next.config.ts` (no change needed for this branch): `connect-src` `https://api.elevenlabs.io`,
`wss://api.elevenlabs.io`, `https://livekit.rtc.elevenlabs.io`, `wss://livekit.rtc.elevenlabs.io`; `blob:` in
`script-src`/`worker-src` for the client's inline audio worklets; `microphone=(self)` in `Permissions-Policy`.

- **libsamplerate**: `@elevenlabs/client` loads `libsamplerate.worklet.js` from
  `cdn.jsdelivr.net/npm/@alexanderolsen/libsamplerate-js@2.1.2` when the browser can't open the mic at the wanted
  sample rate (e.g. Firefox), unless `libsampleratePath` is set (`platform/web/addLibsamplerateModule.js`). We pass
  `/vendor/libsamplerate-js-2.1.2/libsamplerate.worklet.js`, a copy of the same version (MIT, devDependency
  `@alexanderolsen/libsamplerate-js@2.1.2`). It is wasm2js (plain JS), so no `wasm-unsafe-eval` is needed. A test
  fails if the client's pinned version changes or the copy differs.
- To drop `blob:` from `script-src` later, self-host the worklets too (`workletPaths.rawAudioProcessor` and
  `audioConcatProcessor`).
- Media flows over WebRTC/UDP (not governed by CSP). Check devtools on the first live call for any other host.

## 8. Tests

`app/tests/agent.test.mjs` (node:test; `pnpm test`):
- argument validation for `quote` and `prepareTrade` (bad side, NaN, negative, zero, over the cap, unknown, closed,
  settled, example, no price); `prepareTrade` dispatches the exact detail and reports a failed dispatch
- `findMarkets` by city (case, accents, prefix, "near me") and topic; max 5; open only; unknown city/topic
- `explainMarket` and `quote` wording comes only from `en.json` (a strict translator throws on a missing key) and the
  numbers are right; every `t("…")` key in `tools.ts` exists
- `toAgentMarkets` over the example markets: plain-English questions/rules, only public fields
- session helpers, contextual update text
- token route: 503 when unconfigured (no upstream call), 200 returns only the token, 502/403, 5-per-minute limit with
  `Retry-After`; rate limiter refill and bounded memory
- `agent.json` vs the code; `create-agent.mjs` never logs the key; no `NEXT_PUBLIC_ELEVENLABS*`; the resampler copy

Untested here: the live ElevenLabs API (no key in this environment), a real voice session, mic permission flows on
iOS/Android, the ticket hand-off with the real trade panel, and the 360px layout in a real browser.

## 9. Setup (Tumo)

1. ElevenLabs dashboard → API keys → create a key restricted to the **ElevenAgents** (Conversational AI) permission with
   **write** access (create-agent needs to create tools and agents; the token route needs only agent access, so you may
   make a second, narrower key for Vercel if the dashboard offers read-only for ElevenAgents). Everything else off.
2. Create the agent (from the repo root, in a shell; the key is never printed):
   `ELEVENLABS_API_KEY=… node scripts/elevenlabs/create-agent.mjs` → prints `agent_…`.
   To update later: `ELEVENLABS_API_KEY=… ELEVENLABS_AGENT_ID=agent_… node scripts/elevenlabs/create-agent.mjs`.
   `--dry-run` prints the request bodies without calling anything. If the API rejects a field (HTTP 422), the script
   prints the API's validation detail; the likeliest candidates are the guardrail flags and `language_presets`.
3. Put `ELEVENLABS_API_KEY` and `ELEVENLABS_AGENT_ID` in `app/.env.local` and in Vercel's Production environment
   (never `NEXT_PUBLIC_*`).
4. In the dashboard, check: the agent's voice; Security → authentication is on; the conversation retention period
   (the privacy policy has a `[CONFIGURE]` line for it); which extra languages are enabled.
5. Run `pnpm dev`, press "Talk to Nearcast" and walk through §10.

## 10. Languages to test

Agents support 31 languages when "All" is selected; the docs don't list Swahili or Zulu, so check the dashboard.
For each: find, explain, quote and prepare one market; check the risk line and "test money" are said; check numbers
and dates are read correctly. Order: English, French, Portuguese, Spanish, Arabic, Hindi, Mandarin, then Swahili,
Indonesian, Turkish, Filipino, Zulu. Also test a mid-call switch with `language_detection`.

## 11. Cost

Tumo is on **Creator** (about 275 agent minutes a month at the time of checking). The 3-minute cap and the 5/min/IP
token limit keep one visitor from using more than a few minutes; watch usage in the dashboard during the traction push.

## Sources

- React SDK (`ConversationProvider`, `useConversation`, `useConversationClientTool`, `startSession`, `sendContextualUpdate`, `overrides`): https://elevenlabs.io/docs/agents-platform/libraries/react (and the package's `dist/*.d.ts`)
- Get conversation token (WebRTC): https://elevenlabs.io/docs/eleven-agents/api-reference/conversations/get-webrtc-token
- Create agent: https://elevenlabs.io/docs/eleven-agents/api-reference/agents/create
- Update agent: https://elevenlabs.io/docs/eleven-agents/api-reference/agents/update
- Create / list / update tool: https://elevenlabs.io/docs/eleven-agents/api-reference/tools/create, https://elevenlabs.io/docs/eleven-agents/api-reference/tools/list, https://elevenlabs.io/docs/eleven-agents/api-reference/tools/update
- Authentication (signed URL / allowlist): https://elevenlabs.io/docs/agents-platform/customization/authentication
- Languages: https://elevenlabs.io/docs/agents-platform/customization/language
- Language detection tool: https://elevenlabs.io/docs/agents-platform/customization/tools/system-tools/language-detection
- Guardrails: https://elevenlabs.io/docs/eleven-agents/best-practices/guardrails
- Pricing: https://elevenlabs.io/pricing and https://elevenlabs.io/pricing/api
