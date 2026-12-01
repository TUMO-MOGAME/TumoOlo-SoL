# Voice agent (ElevenLabs Agents)

Design for the Nearcast voice agent (plan.md §6, research.md §5). Status: **design only**, not built yet (day 4).

**The rule:** the agent explains and prepares. It never signs, never sends a transaction and never holds a key.
The user presses Confirm in their own wallet, and only the resolver program settles a market.

API names below were checked against the ElevenLabs docs on 1 Dec 2026 (links in [Sources](#sources)).

## 1. Shape

```
Browser (Next.js page)
  ConversationProvider / useConversation   <-- WebRTC voice -->  ElevenLabs agent (private)
     |  client tools run here, in the page,                       system prompt, guardrails,
     |  reading the same data the UI shows                        language_detection tool
     v
  Trade ticket (UI state)  -->  user taps Confirm  -->  own wallet signs  -->  pm-AMM swap

Server: GET /api/agent/token  -->  ElevenLabs  GET /v1/convai/conversation/token?agent_id=...
        (API key stays here)       returns { token }  -->  startSession({ conversationToken })
```

- The agent is **private** (authentication on), so a page can only start it with a token from our server.
- Client tools are browser functions. They read data the page already has (market list, prices, quotes)
  and change only UI state. None of them can reach a wallet's signing method.

## 2. System prompt

Draft. Keep it short; the Focus guardrail reinforces it.

```text
You are Nearcast's guide. Nearcast is a demo of prediction markets about weather and exchange rates in the
user's city, on Solana devnet. All money here is test money with no real value.

Your job:
- Help the user find markets for their city (findMarkets), explain one in plain words (explainMarket),
  give a price for a trade (quote), and fill in the trade ticket (prepareTrade).
- Explain a market like this: what YES means, what NO means, the current price as a chance
  ("the market thinks about 62% likely"), when trading ends, where the data comes from, and what happens if
  the data never arrives (the fallback side).
- Every time you talk about a trade, state the risk: "You can lose the whole amount you put in."
- Say "test money, no real value" whenever you mention an amount.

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

First message (per locale, from `app/src/content`): "Hi, I can explain the markets for your city. Which city
should I look at? Everything here uses test money."

## 3. Client tools

Each tool is configured in the agent's dashboard with the **same name and parameters** as the code, and set to
**wait for the response** (blocking); otherwise the agent assumes success and talks over the result. Tools
return small JSON objects; on error they return `{ "error": "<plain reason>" }` and never throw.

In the app they are registered with `useConversationClientTool(name, handler)` inside the
`ConversationProvider`, so each handler sees the current page state.

### findMarkets(city, topic)

```json
{
  "name": "findMarkets",
  "description": "List open Nearcast markets for a city. Use when the user names a city or asks what they can trade.",
  "parameters": {
    "type": "object",
    "properties": {
      "city":  { "type": "string", "description": "City name as the user said it, e.g. 'Nairobi'. Use 'near me' for the city the page already shows." },
      "topic": { "type": "string", "enum": ["rain", "heat", "currency", "any"], "description": "Kind of market. Default 'any'." }
    },
    "required": ["city"]
  }
}
```

Returns up to 5: `{ "city": "Nairobi", "markets": [{ "id": "…", "question": "Will 1 mm of rain fall in Nairobi on Fri 4 Dec?", "yesChance": 0.71, "tradingEnds": "2026-12-04T00:00+03:00" }] }`.
Unknown city → `{ "error": "No markets for that city yet", "nearest": ["Nairobi", "Kampala"] }`. Side effect: the page
navigates to that city's list.

### explainMarket(id)

```json
{
  "name": "explainMarket",
  "description": "Get the facts needed to explain one market in plain words.",
  "parameters": {
    "type": "object",
    "properties": { "id": { "type": "string", "description": "Market id from findMarkets or the page context." } },
    "required": ["id"]
  }
}
```

Returns the on-chain rule in words, not raw fields: `question`, `yesMeans`, `noMeans`, `yesChance`, `tradingEnds`,
`settlesFrom` (e.g. "Open-Meteo daily rain total for Nairobi, ECMWF model"), `fallbackSide` ("NO"), `status`.
Side effect: opens the market page.

### quote(id, side, amount)

```json
{
  "name": "quote",
  "description": "Price a trade without placing it. Amount is in test USDC (mUSDC).",
  "parameters": {
    "type": "object",
    "properties": {
      "id":     { "type": "string" },
      "side":   { "type": "string", "enum": ["YES", "NO"] },
      "amount": { "type": "number", "minimum": 1, "maximum": 100, "description": "Test USDC to spend." }
    },
    "required": ["id", "side", "amount"]
  }
}
```

Uses the same quote as the trade panel (simulate the swap, never pm-AMM's `estimateSwapOutput`). Returns
`{ "spend": 5, "shares": 7.9, "payoutIfRight": 7.9, "lossIfWrong": 5, "priceAfter": 0.66, "unit": "test USDC, no real value" }`.

### prepareTrade(id, side, amount)

```json
{
  "name": "prepareTrade",
  "description": "Fill in the trade ticket on screen. Does NOT place the trade: the user reviews it and confirms in their own wallet.",
  "parameters": {
    "type": "object",
    "properties": {
      "id":     { "type": "string" },
      "side":   { "type": "string", "enum": ["YES", "NO"] },
      "amount": { "type": "number", "minimum": 1, "maximum": 100 }
    },
    "required": ["id", "side", "amount"]
  }
}
```

Sets the ticket state and scrolls to it. Returns `{ "ticketReady": true, "nextStep": "User reviews and taps Confirm in their wallet" }`
or `{ "error": "No wallet connected" }`. It has no code path to `signTransaction`/`sendTransaction`.

The amount cap (100) is a suggestion to keep the demo small; take it from app config.

## 4. Guardrails

| Layer | What |
|---|---|
| Code | Tools can't sign. `prepareTrade` only writes UI state. Amount and side validated again in the handler, not trusted from the model |
| Prompt | §2: risk line, "test money", no advice, no keys or seed phrases, tools-only numbers |
| ElevenLabs | **Focus** (keeps to the prompt) and **Manipulation** (prompt injection) guardrails on; both included at no extra cost. Pre-built guardrails end the call when triggered. Optional **Custom** guardrail "never ask for or repeat a seed phrase or private key" (billed as extra LLM usage) |
| UI | Every amount on screen carries "test money, no real value"; the ticket shows "You can lose the whole amount" next to Confirm |
| Privacy | No user id or location sent to the agent; contextual updates name only the city on screen and public market data |

## 5. Contextual updates

`sendContextualUpdate(text)` adds context without making the agent reply. Send one when the page changes:

- city chosen: `"User is viewing markets for Nairobi."`
- market opened: `"User is viewing market <id>: 'Will 1 mm of rain fall in Nairobi on Fri 4 Dec?' YES 62%."`
- price moved by ≥5 points while on the page
- ticket filled or cleared; wallet connected or not (yes/no only, never the address)
- trade confirmed: `"User's trade was confirmed."` (no amounts or address)

`sendUserMessage(text)` is not used for this, because it counts as a user turn.

## 6. Server route that mints a conversation token

`app/src/app/api/agent/token/route.ts` (proposed). The API key is server-only: `ELEVENLABS_API_KEY` and
`ELEVENLABS_AGENT_ID` in Vercel's Production env, never `NEXT_PUBLIC_*`.

```ts
export async function GET(req: Request) {
  // Same-origin only, plus a per-IP rate limit (e.g. 5/min): every token costs agent minutes.
  const res = await fetch(
    `https://api.elevenlabs.io/v1/convai/conversation/token?agent_id=${process.env.ELEVENLABS_AGENT_ID}`,
    { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY! }, cache: "no-store" },
  );
  if (!res.ok) return Response.json({ error: "agent unavailable" }, { status: 502 });
  const { token } = await res.json();
  return Response.json({ token }, { headers: { "cache-control": "no-store" } });
}
```

Client:

```ts
const conversation = useConversation({ onError: (m) => setAgentError(m) });
const { token } = await fetch("/api/agent/token").then((r) => r.json());
await conversation.startSession({ conversationToken: token }); // WebRTC; resolves to a conversationId
// later: conversation.endSession()
```

Set `overrides.agent.language` from the page locale. The CSP must allow the agent's connection hosts
(check the exact WebRTC/WebSocket domains in devtools on day 4).

## 7. Languages to test

Agents support 31 languages when "All" is selected; the docs don't list Swahili or Zulu on the language page,
so check the dashboard dropdown. Adding any non-English language moves the agent to the Multilingual v2.5 TTS model.

Test, in this order: English, French, Portuguese, Spanish, Arabic, Hindi, Mandarin (our 8 UI locales), then
Swahili (UI locale; agent support unconfirmed), Indonesian, Turkish, Filipino, Zulu.

For each: find, explain, quote and prepare one market; check the risk line and "test money" are said; check
numbers and dates are read correctly. Also test a mid-call switch: the `language_detection` system tool says
it switches when the user changes language, but the language page says the language is fixed for the call.

## 8. What Tumo must decide

| Option | Cost | Fits |
|---|---|---|
| Free | $0, about 15 agent minutes a month | Building and the demo video only. A traction push would run out on day 1 |
| Creator | $22/month (first month $11 at the time of checking) | About 275 agent minutes, which covers the demo plus a capped public trial |

Recommendation: start on Free for building; move to Creator on Thu 3 Dec if the agent is public during the
traction push, with the token route rate-limited and a per-session time cap (e.g. 3 minutes).
Minute figures are from research.md §1 and the API pricing table (15 / 75 / 275 … minutes by tier); confirm on the
ElevenLabs billing page before paying.

Also to decide: the agent's voice, and whether the agent is shown on every page or only on market pages.

## Sources

- React SDK (`ConversationProvider`, `useConversation`, `useConversationClientTool`, `startSession`, `sendContextualUpdate`, `overrides`): https://elevenlabs.io/docs/agents-platform/libraries/react
- Conversation token (WebRTC): https://elevenlabs.io/docs/eleven-agents/api-reference/conversations/get-webrtc-token
- Signed URL / allowlist (WebSocket alternative): https://elevenlabs.io/docs/agents-platform/customization/authentication
- Languages: https://elevenlabs.io/docs/agents-platform/customization/language
- Language detection tool: https://elevenlabs.io/docs/agents-platform/customization/tools/system-tools/language-detection
- Guardrails: https://elevenlabs.io/docs/eleven-agents/best-practices/guardrails
- Pricing: https://elevenlabs.io/pricing and https://elevenlabs.io/pricing/api
