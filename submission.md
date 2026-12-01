# Submission draft: Solana Perps & Prediction Markets

Fill the form from this file on day 6. `TODO` marks what we only know after building; replace every one
with real, checked numbers. Limits: one-liner 280 characters, description 5,000.

## Step 1: Project info

**Project name:** Nearcast

**One-liner** (TODO: recount characters at the end):
> Prediction markets about the place you live: rain, heat and your currency, in your own city and your own language. Built on pm-AMM, settled by on-chain oracles, not by an admin.

**Description** (markdown; TODO: final numbers and links):

```markdown
## The problem
A farmer in Kenya loses a harvest to a dry week. A trader in Lagos loses a month's margin when the naira falls.
A family in Manila cancels a wedding in the rain. Local risk is real, but nobody sells cover small enough for
one person, one city, one week.

## What Nearcast does
- **Your city, first.** Pick your city (or tap "near me"; your location never leaves the browser) and see
  markets about it: *Will Nairobi reach 28 °C on Friday?* *Will 1 USD buy more than 1,650 NGN at Friday noon?*
- **Take a position in seconds.** A burner wallet with test USDC: no install, no sign-up. Or connect Phantom / Solflare.
- **Talk to it.** An ElevenLabs voice agent explains any market in your language (30+ languages) and fills in
  the trade, and you sign. The AI never signs.
- **Settles itself.** Every market is settled by our resolver program from public data (Open-Meteo weather,
  FX feeds) through on-chain oracles. No admin picks the winner.

## How it works
- **pm-AMM is the core.** Every market is a PREDICT pm-AMM market (`GV1FMG…N16y`). Our questions (temperature,
  rainfall, exchange rates) drift towards their final value like random walks, which is what the pm-AMM's
  time-decaying liquidity (L·√(T−t)) is built for. One AMM quotes hundreds of thin local markets from the first second,
  where an order book would sit empty, and unlike a parimutuel pool you can sell early when the forecast changes.
- **The missing piece of pm-AMM, added.** pm-AMM today lets one admin key resolve a market. Nearcast's Anchor
  program creates each market by CPI with a **PDA as the authority**, stores its settlement rule on-chain, and lets
  *anyone* trigger `settle`, which checks the oracle reading and resolves by CPI. If the feed never reports,
  the market falls back to a refund path. TODO: confirm the route we shipped (program or keeper) and describe it here.
- **Earns from day one.** As market creator, the resolver vault receives pm-AMM's creator fee share.

## Why Solana
Positions worth a few dollars, fees under a cent, settled in seconds in USDC, from a phone, anywhere.

## Traction (devnet, counted on-chain; see /stats)
TODO: unique wallets · trades · volume · fees · markets settled without an admin · cities · countries.

## Built during the hackathon
Everything: the resolver program, keeper, web app, agent and stats. Open-source parts we use: pm-AMM
(MIT, sparkfun-labs/pm-amm), Open-Meteo data, Switchboard / Pyth oracles. RPC by OrbitFlare.

## Honest notes
Devnet and test money only. Real-money prediction markets are regulated differently in each country;
a real launch would go country by country under local licences.
```

## Step 2: Links
- GitHub: https://github.com/TUMO-MOGAME/TumoOlo-SoL (public)
- Live demo: TODO https://nearcast.vercel.app (or a tumoolo.tech subdomain)
- Video: TODO YouTube (unlisted)
- Extra: TODO the /stats page

## Step 3: Team & contact
- Tick "Use my email" (tumomogame9@gmail.com). Solo.

## Step 4: Bounty tracks (up to 3)
- ✅ **Best use of the pm-AMM by PREDICT.** Eligible only if pm-AMM is core (it is), with a public repo and a short demo.
- OrbitFlare: not judged. Tick it only if it's listed as a selectable track, and mention it in the description either way.

## Step 5: Before pressing Submit
- [ ] Every TODO above replaced with checked facts
- [ ] Links open in a private window; the demo works on a phone
- [ ] Video ≤3 min, unlisted, plays
- [ ] One-liner ≤280, description ≤5,000 characters
