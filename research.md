# Nearcast — research (1 Dec 2026)

Three web research passes:
1. open-source prediction markets
2. oracles and weather insurance
3. voice agent, wallets and growth

Facts are as found on 1 Dec. "Unverified" means we test it before relying on it.

## 1. What changes the plan

| Finding | Effect on Nearcast |
|---|---|
| pm-AMM `resolve_market` only checks `market.authority == signer` and `now >= end_ts` | ✅ Our program can resolve by CPI, signing with its PDA (`invoke_signed`). The core idea works |
| The market's authority is also the **payer** for the market account, mints, vault and metadata | The authority must be a **SOL-funded PDA that holds no data** (seeds `["authority"]`), separate from our config account. About 0.05 SOL per market |
| Market PDA seeds are `[Market::SEED, market_id]`, **not tied to the authority** | Anyone could take an id first. Derive `market_id` from `hash(city, metric, threshold, date)`; create and seed in **one transaction** |
| pm-AMM has **no void outcome** (Yes/No only) | We need our own refund rule (see §4). Never pretend a market resolved when the data never came |
| pm-AMM's HACKATHON.md §7 asks for "an oracle adapter (Pyth/Switchboard), a dispute window, an AI or multisig resolver" | That's exactly our wedge. The bounty authors asked for it |
| Two program IDs in their docs: `GV1FMG…N16y` (SDK 0.2.0 README, hackathon.md) and `8V872c…MZNj` (repo README) | Day 1: check which one is live on devnet before wiring anything |
| **Pyth has no USD/NGN, KES, GHS or EGP.** Hermes needs a paid key since 26 Aug 2026, and no FX feed is pushed on devnet | FX goes through **Switchboard HTTP jobs**, not Pyth |
| Switchboard On-Demand **Oracle Quotes** can prove a value came from an exact URL (feed id = hash of the job definition) | We pin the exact data URL into each market at creation, so nobody can swap the source |
| Switchboard keeps no history | The date goes **in the URL** (`start_date=end_date=D`); our program decides when settling is allowed |
| **Blinks are dead in Phantom** ("no plans to resume"); Dialect's own sites were paused in Nov 2026 | No Blinks. Use a share page per market with a preview image + a Solana Pay QR |
| Phantom's embedded wallet (`@phantom/react-sdk`) supports **devnet** with Google/Apple login | The best onboarding: no extension, a brand people know. Burner wallet as the fallback |
| ElevenLabs agents: 31 languages; free plan = 15 min/month | 15 min won't survive a traction push. Budget for **Creator ($22/month, 275 min)**: Tumo decides |

## 2. Repos: what we take

Licences decide what we copy:

- **Copy code** only from MIT or Apache-2.0 projects, and credit them in the README.
- **Ideas only** from GPL projects and from projects with no licence.

| # | Repo | Licence | Take | Improve |
|---|---|---|---|---|
| 1 | [sparkfun-labs/pm-amm](https://github.com/sparkfun-labs/pm-amm) | MIT | `examples/quickstart-devnet`, `examples/burner-wallet`, `app/` components (trade panel, probability bar, price chart, countdown, `use-swap-quote`), the Redis **price-history indexer** (`api/price-snap`, `price-history`), `GroupMarket` for temperature buckets, `pm-amm-helpers.ts` for quotes | Add the oracle resolver they asked for |
| 2 | [Hedgehog-Markets/hedgehog-escrow](https://github.com/Hedgehog-Markets/hedgehog-escrow) | MIT | The exact pattern: a resolver program whose PDA signs `update_state` on the market program by CPI; an `Invalid` outcome that refunds; anyone can trigger auto-finalize after a delay | They took the value as a signer's argument. We read and verify the oracle on-chain |
| 3 | [Polymarket/uma-ctf-adapter](https://github.com/Polymarket/uma-ctf-adapter) | MIT | The dispute state machine: liveness window, the first dispute resets, `flag` → safety period → manual resolve only after it, "unknown" → 50/50 | Rebuild it small in Anchor; the oracle is the default and humans are the last resort |
| 4 | [RedDuckTeam/solana-prediction-market](https://github.com/RedDuckTeam/solana-prediction-market) | MIT | Data sources registered by governance behind a timelock (creators choose from the list); limits on oracle readings; void at par; **keeper paid from a creator bond** (70/25/5) | Apply it to city × metric templates |
| 5 | [gabchess/worldcup-pari-market](https://github.com/gabchess/worldcup-pari-market) | MIT | Check the oracle keys against the market config **before** the CPI; **LiteSVM tests against a dumped copy of the real external program** (we dump pm-AMM) | — |
| 6 | [switchboard-xyz/sb-on-demand-examples](https://github.com/switchboard-xyz/sb-on-demand-examples) `solana/prediction-market` | (check) | Oracle Quotes; the program rebuilds the job definition, hashes it and requires `feed_id` to match | Add `max_age`, no `unwrap()` |
| 7 | [manifoldmarkets/manifold](https://github.com/manifoldmarkets/manifold) | MIT | Market creation UX, bet panel, `resolve-market`/`close-market` flows, a scheduler for closing markets and stats | — |
| 8 | [elevenlabs/elevenlabs-examples](https://github.com/elevenlabs/elevenlabs-examples) `agents/nextjs/quickstart`, `/guardrails` | (check) | Next.js agent setup, conversation-token route, guardrails | No public example pairs an agent with a wallet. We'd be first |
| — | Solana Agent Kit / GOAT | Apache-2.0 / MIT | Tool **schemas and descriptions** only | Their design lets the agent sign. Ours never does |
| — | Drift BET (archived), drift-vaults | Apache-2.0 | PDA-as-authority over CPI, a real-world example | Drift resolves by multisig; we use oracles |
| — | Onyx, Predix, Raydium/Meteora CPI examples | **no licence** | Ideas only (Onyx: session keys that can trade but never withdraw; an honest "demo liquidity" note) | — |
| — | Gnosis CTF, Reality.eth/Kleros, Zeitgeist, Augur | LGPL/GPL/MIT | Ideas: bind the resolver into the market id; bonded disputes | Too heavy for 5 days |

Prior art in **weather**:

- **Etherisc + ACRE Africa** (Kenya crop cover, 17k farmers) relies on a trusted data supplier and has no public dispute process.
- **Arbol/dClimate** pins each contract to a fixed dataset (an IPFS CID) and ignores later revisions.
- **Kalshi/Polymarket** weather markets settle on one named source, and corrections after settlement don't count.

→ **Lesson:** freeze the exact source at creation, and the first valid reading after the settle time wins.

## 3. Data and oracles

| Need | Source | Notes |
|---|---|---|
| Weather (rain total, max temp) | Open-Meteo **archive** API, `models=ecmwf_ifs` (no delay, updated every 6 h), `daily=precipitation_sum,temperature_2m_max`, `timezone=<IANA>` | CC BY 4.0, attribution required; free tier is non-commercial (devnet demo is fine; ask info@open-meteo.com before mainnet). Limits are counted per IP. **Day 1: fetch the same past day a few hours apart to check it doesn't change** |
| FX | **Frankfurter v2** (`api.frankfurter.dev`, 112 central banks, 219 currencies, commercial use OK, past dates via `date=`) | Primary. open.er-api.com forbids redistribution, so **not** on-chain. Pyth: out (paid, no NGN/KES) |
| City list | GeoNames `cities15000` (CC BY 4.0: lat/long, IANA timezone, country); currency from `countryInfo.txt` | We ship ~40 curated cities; search covers the rest later |
| Oracle | Switchboard On-Demand: crate `switchboard-on-demand 0.13.0` (`anchor` feature needs anchor-lang ≥0.31: **unverified with Anchor 1.0**); JS `@switchboard-xyz/on-demand ^3.10.3`, `@switchboard-xyz/common ^5.8.2`; Crossbar `https://crossbar.switchboardlabs.xyz` | Read the devnet program/queue IDs from the SDK, not from docs (sources disagree) |

## 4. Resolver design (chosen)

1. **Create (permissionless, from the approved list).** The market stores:
   - city (lat/long to 2 decimals), IANA timezone, local date, metric, threshold
   - `feed_hash`: the hash of the exact Switchboard job (URL + JSON path)
   - `settle_after`: the end of the local day plus 6–12 h

   The id is `hash(city, metric, threshold, date)`. One transaction creates the pm-AMM market by CPI (authority = our SOL-funded PDA) and seeds liquidity.
   - Creators post a small **bond**, which pays the keeper tip.
2. **Settle (anyone).** A transaction holds two instructions: `[Switchboard quote ix, settle ix]`. Settle checks:
   - now ≥ `settle_after`
   - the quote verifies, with a tight `max_age`
   - `feed_id == feed_hash`

   If all pass, it records the value once and calls `resolve_market` by CPI. The first valid reading wins, and later revisions are ignored.
3. **No data.** pm-AMM can't void. If nobody can settle by `settle_after + 3 days`, our program resolves to the market's **pre-declared fallback side**. That side is shown on the market page from the start ("If the data never arrives, this market resolves NO").
   - Holders can always redeem YES+NO pairs for 1 USDC at any time.
   - It's honest, simple and written into the rule.
4. **Demo fallback** if the Switchboard devnet route fails the day-1 gate:
   - Our keeper signs the Open-Meteo value with ed25519, and the program verifies the signature.
   - The UI and submission label it **"trusted fallback (admin key)"**.
   - Moving to oracles stays the stated next step.

## 5. App stack (versions found)

| Area | Choice |
|---|---|
| AMM | `@pm-amm/sdk` 0.2.0 (`PmAmmClient.fromProvider` / `readOnly`, `client.send.*`, `client.ix.*`, `/math`); peers `@anchor-lang/core ^1.0.1`, `@solana/web3.js ^1.98`, `@solana/spl-token ^0.4`. Under raw Node ESM, import it with `require` (a BN quirk) |
| Wallets | `@phantom/react-sdk` embedded (devnet, Google/Apple; needs an `appId` from Phantom Portal and an allowed redirect URL) + wallet-standard (Phantom/Solflare/Backpack) + Mobile Wallet Adapter (`registerMwa()`) + the pm-AMM burner kit as fallback |
| Voice | `@elevenlabs/react` 1.24.0: `useConversation`, `useConversationClientTool`, `sendContextualUpdate` ("user is viewing market X at 62%"). A private agent with a server route that mints a conversation token. Turn on the Focus guardrail; test whether the language can switch mid-call |
| Charts | `lightweight-charts` (Apache-2.0, needs TradingView attribution: `attributionLogo: true`) |
| i18n | `next-intl`, `app/[locale]`, `<html lang dir>` with RTL for Arabic, CSS logical properties |
| Sharing | `/m/[id]` page per market, with a dynamic preview image + a Solana Pay QR (devnet support unverified) |
| Traction stats | a cron job: `getSignaturesForAddress(program, {until})`, then `getTransaction`, into Supabase; a public `/stats` page with Solscan links. Reuse pm-AMM's Redis price-history indexer for charts |
| RPC | OrbitFlare (the free plan includes devnet gRPC; the hackathon gives Developer for 7 days); Helius free as backup |

## 6. Growth (traction = the bounty's biggest weight)

- Set numeric targets for the week, as Colosseum advises:
  - **≥150 unique wallets**
  - **≥500 trades**
  - **≥40 markets settled by the oracle**
- Daily markets in many cities; free test USDC on login; a share card after each trade; a leaderboard.
- Post every day on X (Superteam says this is non-negotiable). Also post in local Superteam chapters, campus groups and WhatsApp groups.
- The voice agent in local languages is the hook people will clip and share.

## 7. Still unverified (test on day 1; annotated 1 Dec evening)

- [x] Which pm-AMM program ID is live on devnet → `GV1FMG…N16y` (1 Dec; the full flow passed, see status.md).
  Our resolver is deployed at `CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX` (authority PDA `DY4x2ZX2…Mymj`)
- [x] Whether the `switchboard-on-demand` 0.13.0 `anchor` feature builds with Anchor 1.0 → **no** (1 Dec: its glue imports
  `solana_program::sysvar::{clock,slot_hashes,instructions}`, missing from Anchor 1.x). It **does** build with
  `default-features = false, features = ["solana-v3"]` plus getrandom 0.2 `custom`; we use its plain `QuoteVerifier` and stay on Anchor 1.2.2
- [ ] The devnet Switchboard queue/program IDs, the unit of `max_age`, and whether devnet allows ≥2 oracle samples.
  Partly: the devnet queue (`EYiAmGSd…be7`) and its 9 gateways were read on-chain. Crossbar and all gateways have been
  unreachable since 1 Dec 16:20 UTC (`node scripts/check-switchboard.mjs` → DOWN at 20:31 UTC), so quotes are untested. Gate: midday Wed 2 Dec
- [x] Whether Open-Meteo `ecmwf_ifs` past-day values stay stable → Nairobi 2026-11-28 `precipitation_sum` = 3.00 mm at 16:22 and
  20:24 UTC (4 h apart, unchanged). One sample; the rule still takes the first valid reading after `settle_after`
- [x] Frankfurter coverage of KES/GHS → **v2** (`rates?base=USD&quotes=X&date=D`) covers KES, GHS, NGN and all 34 of our
  currencies (v1 has only ECB currencies). A date with no publication returns the latest earlier rate
- [ ] Whether ElevenLabs switches language mid-call, and whether it covers Swahili/Zulu.
  Docs disagree (1 Dec): the `language_detection` system tool says it switches mid-call; the language page says the language
  is fixed per call. Swahili/Zulu aren't named in the docs. Test on day 4 (docs/voice-agent.md §7)
- [ ] Solana Pay transaction requests on devnet in Phantom
