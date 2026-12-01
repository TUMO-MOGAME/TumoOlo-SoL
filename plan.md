# Nearcast — plan

**Prediction markets about the place you live.** Will it rain on my farm this weekend? Will my currency fall
against the dollar by Friday? Will tomorrow be a heatwave? Nearcast finds where you are, shows markets for
your own city, lets you take a position in a few taps, and settles each one from public data, not from a
person's say-so. You can also just talk to it, in your own language.

Hackathon: Solana "Perps & Prediction Markets". Submissions close **Tue 8 Dec 2026, 4:00pm ET (23:00 SAST)**.
**Our own deadline: submit Sun 6 Dec (day 6).** Tumo works 8 h/day, so 48 h in total.

---

## 1. What the judges want (from the hackathon page)

- **Main track ($50k, 6 prizes; 1st place $9,900):** "could this be a real product that people will actually use?"
  Judges look for four things:
  - a real user and a real problem
  - a working end-to-end demo
  - a reason it belongs on Solana
  - quality of execution
- **Eligibility:** only work built during the hackathon is scored. Nearcast is new, so all of it counts.
  Open-source parts are fine if we say so.
- **Bounty 1, PREDICT pm-AMM ($1,000 investment, plus help raising up to $25k):**
  - The pm-AMM has to be the core of the product.
  - Judging criteria, highest weight first:
    - traction: real on-chain users, trades, volume and fees
    - why the pm-AMM
    - narrative
    - depth of integration
    - what works today
    - standalone potential
- **Bounty 2, OrbitFlare:** free Developer RPC for 7 days. It isn't judged; we mention them in the submission.

**Our wedge** (the page says "pick one wedge and make it excellent"): *resolution and oracles*, delivered as a
*consumer* product. Local markets that settle themselves.

## 2. Why this can win first place

Most entries will be trading tools for people who already trade: another perp DEX, another order book, another
terminal. Nearcast is aimed at people who have never traded and still carry real local risk: farmers, market
traders, people who earn in a weak currency, and anyone planning an event outdoors.

| Judge question | Our answer |
|---|---|
| Real user, real problem | Weather and currency moves hurt ordinary people, and nobody sells them a cover small enough to fit. A market on your own city's rain or exchange rate is the first version of that cover. |
| Works end to end | Pick a city, see its markets, buy, watch the price, let the market settle itself from public data, claim. All live on devnet. |
| Why Solana | Positions worth a few dollars, fees under a cent, settled in seconds, in USDC, from a phone. Doing this through a bank or a card network is impossible. |
| Execution | A program that settles markets with no admin (§4), tests on every on-chain check, a site in 8 languages, and a voice agent in 30+. |
| Unique | pm-AMM's biggest gap is that **one admin key decides who won** ("no oracle, timelock or dispute process yet"). Nearcast fills that gap for everyone who builds on pm-AMM. |

## 3. Why the pm-AMM, and not an order book, LMSR or parimutuel pool (the bounty asks)

- **Our questions behave like random walks.** A temperature reading, a running rain total and an exchange rate
  all drift towards their final value over the days before the deadline. The pm-AMM is designed for exactly
  this kind of outcome: its liquidity shrinks as √(time left), so LP losses stay even across prices and time
  instead of blowing up just before expiry.
- **There are hundreds of thin local markets.** One per city per question cannot each have market makers. An
  AMM quotes every market from the first second, and an order book in Harare would sit empty.
- **Prices move with the news.** A parimutuel pool only pays out at the end. With pm-AMM, a farmer who bought "rain"
  can sell early if the forecast changes, so the position works as cover, not as a lottery ticket.
- **Real YES/NO tokens.** Positions are ordinary SPL tokens: they show up in any wallet, you can move them, and
  you can redeem a YES/NO pair for 1 USDC at any time.
- **The creator earns fees.** pm-AMM sends 50% of the 2% swap fee to whoever created the market. Our resolver
  vault is that creator, so Nearcast has income from its first day (good for "standalone potential").

## 4. The core idea: markets that settle themselves

Today, **pm-AMM** (program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, the same ID on devnet and mainnet) lets
only `market.authority` call `resolve_market`.

**Nearcast's resolver** is our own Anchor program:

1. It creates each pm-AMM market by CPI. Its **PDA is the authority**, so no person holds the key.
2. It stores the **settlement rule** for each market: data feed, threshold, comparison and time.
3. After the market's end time, **anyone** can call `settle`. The resolver reads the oracle feed, checks that the
   reading is fresh and from the agreed time, applies the rule, and calls `resolve_market` by CPI, signing with its PDA.
4. A **dispute window** (e.g. 1 h on devnet) and a **fallback**: if the feed never reports, the market resolves
   to a refund path (holders redeem their YES/NO pairs). Nobody gets to choose the winner.

Data, all global and free:

| Question type | Source | Oracle on-chain |
|---|---|---|
| Rain total, max/min temperature, wind | Open-Meteo (any lat/long worldwide, no key) | Switchboard On-Demand feed with an HTTP job |
| Local currency vs USD | Frankfurter v2 (central-bank rates, 219 currencies, past dates). Not Pyth: no NGN/KES, paid key since Aug 2026 | Switchboard On-Demand HTTP job |

**Updated after research (1 Dec, see research.md §1 and §4):**
- The market authority is a SOL-funded PDA that holds no data, because it also pays rent.
- Market ids come from a hash, so nobody can squat one; create and seed happen in one transaction.
- pm-AMM has no void outcome. A market with no data resolves to a fallback side declared up front, and pairs can always be redeemed.
- Settling is `[Switchboard quote ix, settle ix]`, and `feed_id` must equal the job hash pinned at creation.
| (later) fuel, electricity, crop prices | country-specific APIs | Switchboard |

**Fallback if the CPI or Switchboard route fails the day-1 gate:**

- A keeper key resolves the markets, but it posts the raw data and its SHA-256 on-chain first, in the same transaction.
- Anyone can check the decision against the public API.
- We say this plainly in the submission and keep the program route as the next step.

## 5. Location, without tracking

- The visitor **chooses** a city (search), or presses "Use my location". Location is read in the browser only,
  rounded to the nearest city on our list, and never sent or stored.
- No IP lookup. No personal data on-chain, ever: a market stores a city id and a rule, nothing about the user.
- **Market catalogue:**
  - Launch with ~40 cities across every continent, weighted to places where weather and currency risk
    is real: Lagos, Nairobi, Accra, Johannesburg, Cairo, Mumbai, Dhaka, Jakarta, Manila, Karachi, São Paulo,
    Buenos Aires, Mexico City, Bogotá, Lima, Istanbul, plus big cities so judges see their own: London, New York,
    Berlin, Paris, Tokyo, Seoul, Singapore, Sydney, Dubai, and others.
  - A **keeper** opens fresh markets every day for each city from templates, for example:
    - "Will Nairobi reach 28 °C on Fri 4 Dec?"
    - "Will 5 mm of rain fall in Manila between Sat 00:00 and Sun 23:59 local time?"
    - "Will 1 USD be worth more than 1,650 NGN at Fri 12:00 UTC?"
  - Thresholds come from the current forecast or rate, so each market opens close to 50/50.

## 6. Talk to it: the ElevenLabs agent (Tumo has ElevenLabs)

- An **ElevenLabs Conversational AI agent** on every page. It hears and replies in the visitor's language: English,
  Spanish, French, Portuguese, Arabic, Hindi, Mandarin, Swahili, Indonesian, Turkish and more (automatic
  language detection).
- **What it can do** (client tools, run in the browser):
  - `findMarkets(city, topic)`
  - `explainMarket(id)`: what YES means in plain words, the current price as a chance, and what you win or lose
  - `quote(id, side, amount)`
  - `prepareTrade(...)`: fills in the trade form
- **The agent never signs.** The person always presses Confirm in their own wallet. This is the same rule as
  Heirloom: the AI recommends, the program decides.
- **Guardrails:** no financial advice; it always states the risk ("you can lose the whole amount"); test money only.

## 6a. Look and feel: world.xyz's style, in our own brand

Tumo wants the front end in the style of world.xyz. That site is itself a prediction-market site, and World is a partner
judge. We take its **style language**, but never its logo, name, orb, font file or copy. The brand stays Nearcast.
Measured from the rendered page on 1 Dec. Its content sits behind a Cloudflare check, which we didn't try to
get past, so this brief covers the layout and the computed styles only.

| Token | world.xyz (measured) | Nearcast |
|---|---|---|
| Page background | `#E4EAEE`, a cool light grey-blue | `--bg: #E4EAEE`; dark theme `#0B0D0F` |
| Surface / cards | white at 60% over the bg; big radius (~32px); no hard borders | `--surface: rgb(255 255 255 / .6)`, `--radius-card: 32px`, backdrop blur |
| Text | `#000`, muted `#3D484F` | `--fg: #000`, `--muted: #3D484F` (check ≥4.5:1 on the bg) |
| Font | "Die Grotesk A" (commercial, Klim): **we can't use it** | a free grotesk, self-hosted: **Schibsted Grotesk** or **Inter Tight** (variable) |
| Display heading | 88px / 700 / letter-spacing −6% (−5.28px) | `clamp(48px, 8vw, 88px)`, −0.06em |
| Section heading | 24px / 700 | same |
| Body | 16px / 400; labels 14px | same |
| Buttons | pills (radius 48px); primary is black with white text; secondary is translucent white (`#F3F5F8` at 60%) | same shapes; our accent only on YES/NO |
| Nav | logo + wide pill search ("Trade the world") + pill links + black "Log in" pill + theme toggle; a tab row with icons (Trending, ● Live, Upcoming, New, then topics) | logo + pill search ("Search your city") + "near me" pill + wallet pill + theme toggle; tabs: Near me, ● Live, Closing soon, New · Weather, Currency |
| Home layout | a large featured market card (left, ~2/3) + a list (right, ~1/3), then rows of cards ("Trending Up & Down"), a big rotating display word ("Discover sports…") | a featured market for **your** city + a list of your city's markets; rows "Moving today", "Your region"; display word rotates through city names ("Discover Lagos / Lima / Seoul") |
| Colour of outcomes | (not visible behind the check) | YES teal `#0E9F6E`, NO coral `#E5484D`; check both against colour-blind safety, and always label them in text too |
| Motion | skeleton loaders, a live dot | CSS-only fade-ins; the rotating word pauses under `prefers-reduced-motion` |

For animation ideas, check the list in the global CLAUDE.md (motion.dev, GSAP showcase) on day 3, and give each one a reduced-motion version.

## 7. Tools and stack

| Area | Tool |
|---|---|
| Chain | Solana devnet; OrbitFlare Developer RPC (free for 7 days), public RPC as fallback |
| AMM | pm-AMM program `GV1FMG…N16y`, `@pm-amm/sdk` (with `@anchor-lang/core ^1.0`, `@solana/web3.js ^1.98`, `@solana/spl-token ^0.4`); the repo helper `pm-amm-helpers.ts` for quotes (never hand-roll minOut: error 6007) |
| Collateral | devnet mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (faucet: 1,000 mUSDC/wallet/hour). **Never the mainnet USDC mint** |
| Our program | Rust + Anchor 1.0 in WSL2 Ubuntu (same toolchain as Heirloom); tests with LiteSVM/Surfpool (a mainnet/devnet fork for CPI into pm-AMM) |
| Oracles | Switchboard On-Demand (HTTP jobs: Open-Meteo, FX API); Pyth pull feeds for FX where they exist |
| Weather data | Open-Meteo forecast + archive APIs (free, global, no key) |
| App | Next.js + TypeScript + Tailwind, design tokens, all copy in `app/src/content` |
| Languages | next-intl, 8 UI languages (en, es, fr, pt, ar with RTL, hi, zh, sw); machine-drafted copy labelled until reviewed |
| Wallets | **Phantom embedded wallet** (`@phantom/react-sdk`, devnet, Google/Apple login) + wallet-standard (Phantom, Solflare: Solflare is a partner judge) + the pm-AMM burner kit as fallback, auto-funded with mUSDC. **No Blinks** (Phantom dropped them); use share pages + a Solana Pay QR instead |
| Research | `research.md`: repos to reuse (pm-AMM app/indexer, Hedgehog resolver CPI, Polymarket dispute machine, RedDuck bonds), oracle facts, versions, open questions |
| Voice | ElevenLabs Agents (multilingual), client tools; ElevenLabs voice for the demo video narration |
| Keeper | a Node script on a schedule (GitHub Actions cron or Vercel cron): opens daily markets, calls `settle` |
| Stats | a public /stats page counting users, trades, volume and fees from our program's and the markets' transactions (`getSignaturesForAddress`), because traction is the bounty's biggest weight |
| Hosting | Vercel; cookie-free Vercel Analytics |
| Video | Playwright recording + the same PIL/ffmpeg pipeline as the Dev3pack video; ElevenLabs narration |

## 8. Day-by-day (8 h a day; submit day 6)

| Day | Date | Goal | Done when |
|---|---|---|---|
| 1 | Tue 1 Dec | **Prove the risky parts.** Repo and scaffold; OrbitFlare RPC claimed; pm-AMM quickstart on devnet (create, buy, sell, resolve, claim); spike 1: our program creates a pm-AMM market by CPI with a PDA authority and resolves it; spike 2: a Switchboard On-Demand feed reading Open-Meteo on devnet | **Gate:** both spikes pass → program route; otherwise → keeper route (§4 fallback). Logged in status.md |
| 2 | Wed 2 Dec | Resolver program: `create_market`, `settle`, refund fallback, dispute window; a test for every check; deployed to devnet. Keeper: city list, templates, opens the first ~40 markets | Real markets live on devnet with their rules on-chain |
| 3 | Thu 3 Dec | Web app: city pick and "near me", market list, market page (price chart, rule, data source), buy/sell with quote, burner wallet, positions, claim. Deployed on Vercel. **Traction starts:** share the link | A stranger can trade in under 30 seconds |
| 4 | Fri 4 Dec | ⚠ X Layer is due 18:00 SAST, so Tumo's morning goes there. Nearcast: ElevenLabs agent with client tools; first automatic settlements happen live | The agent finds and explains a market in 3 languages; ≥1 market settled by the program |
| 5 | Sat 5 Dec | 8 UI languages; /stats page; launch standard (privacy page, a11y with axe, Lighthouse ≥90, 360px phone check, CSP); security pass on the program; a strict judge-style review, then fixes | Review score ≥90/100; all launch checks ticked |
| 6 | Sun 6 Dec | Demo video (≤3 min), README, submission form filled from `submission.md`; **submit** | Submitted, links checked in a private window |
| buffer | Mon 7 – Tue 8 Dec | Fixes only; keep pushing traction (the bounty judges real numbers) | — |

## 9. Getting traction (the bounty's biggest weight)

- A burner wallet means no install and no sign-up: open the link, take a position.
- From day 3, post the link where people care about their own city: X, Telegram, Discord, Superteam chapters,
  university groups, and Tumo's own network across Africa. Each post links to the visitor's own city's market.
- Daily markets in many cities give people a reason to come back tomorrow.
- **Show the numbers on /stats:**
  - unique wallets
  - trades
  - volume
  - fees earned by the resolver vault
  - markets settled with no admin

  All of them are counted from the chain, not from our database.

## 10. Rules we keep (house style + safety)

- Devnet and test money only. Write "test money, no real value" on every screen that shows an amount.
- No personal data on-chain; location never leaves the browser.
- The AI agent recommends and explains; the program enforces; the wallet owner signs.
- All UI copy in `app/src/content`; design tokens; a test for every on-chain check; status.md updated every session.
- Launch standard from the global CLAUDE.md:
  - privacy policy (template); consent box on any form; cookie-free stats
  - self-hosted fonts; ECTA footer
  - 360px check; Lighthouse ≥90; WCAG AA; CSP/HSTS
  - sitemap/robots/404
- **Legal line, said honestly in the submission:** prediction markets with real money are regulated differently
  in every country. Nearcast runs on devnet. A real-money version would launch country by country under local
  licences. That is the product roadmap, not something we hide.

## 11. Risks

| Risk | Plan |
|---|---|
| pm-AMM won't accept a PDA authority via CPI | Day-1 gate → keeper route with on-chain data hashes |
| Switchboard devnet setup takes too long | Pyth for FX only, keeper route for weather; say so |
| pm-AMM mainnet shares the program ID | Hard-code the devnet mUSDC mint and devnet RPC; a test fails the build if the mainnet USDC mint appears |
| X Layer due Fri 4 Dec | Day 4 is half Nearcast; buffer days 7–8 |
| Public devnet RPC rate limits (429) | OrbitFlare from day 1 |
| Few real users | Burner wallet, daily local markets, posting from day 3, and an honest /stats page |
| C: drive has 27 GB free | One build dir; check ≥8 GB before Rust/Next builds |
