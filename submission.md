# Submission draft: Solana Perps & Prediction Markets

Fill the form from this file on day 6. `TODO` marks what we only know after building; replace every one
with real, checked numbers. Limits: one-liner 280 characters, description 5,000.

## Step 1: Project info

**Project name:** Nearcast

**One-liner** (204/280 characters, counted 1 Dec; recount if edited):
> Prediction markets about the place you live: rain, heat and your currency, in your own city and your own language. Built on pm-AMM. Each market settles by a rule stored on-chain, never by an admin's pick.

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
- **Settles by rule.** Every market is settled by our resolver program from public data (Open-Meteo weather,
  Frankfurter exchange rates). A keeper reports the raw number and the program decides the side, so no admin
  picks the winner. Today the reporting key is a labelled "admin key"; Switchboard oracles are the next step.

## How it works
- **pm-AMM is the core.** Every market is a PREDICT pm-AMM market (`GV1FMG…N16y`). Our questions (temperature,
  rainfall, exchange rates) drift towards their final value like random walks, which is what the pm-AMM's
  time-decaying liquidity (L·√(T−t)) is built for. One AMM quotes hundreds of thin local markets from the first second,
  where an order book would sit empty, and unlike a parimutuel pool you can sell early when the forecast changes.
- **The missing piece of pm-AMM, added.** pm-AMM today lets one admin key resolve a market. Nearcast's Anchor
  program (`CCxdxn…iVUX` on devnet) creates each market by CPI with a **PDA as the authority** and seeds it in the
  same instruction, so no person holds the resolving key. It stores the market's rule on-chain: city, metric,
  threshold, date, the pinned data source and a fallback side declared up front. The market id is a hash of
  the question. A market resolves only by that rule, through one of two permissionless routes: *settle* from a
  data reading (the program applies the rule and resolves by CPI), or, if no reading arrives within 3 days,
  *fallback* to the declared side. No instruction lets anyone pick the winner. YES+NO pairs can always be
  redeemed for 1 mUSDC. **Reading route shipped: keeper-attested, labelled "trusted fallback (admin key)".** The keeper
  signs the raw reading (ed25519, bound to the market and its pinned source hash); the program verifies the signature
  on-chain and applies the stored rule itself. We built the Switchboard On-Demand route first (each market pins the
  feed hash), but Switchboard's servers were unreachable for the whole build window. Moving to it is the next step.
- **Tested against the real pm-AMM.** LiteSVM tests run our program against pm-AMM dumped from devnet: only our
  PDA can resolve, not before the end time, not twice, mUSDC only, fallback timing, id squatting. TODO: final test count.
- **Daily local markets.** A keeper opens markets from templates for 40 cities (rain, heat, local currency per USD)
  using Open-Meteo and Frankfurter data, priced to open near the forecast. TODO: markets opened so far.
- **Earns from day one.** As market creator, the resolver vault receives pm-AMM's creator fee share.

## Why Solana
Positions worth a few dollars, fees under a cent, settled in seconds in USDC, from a phone, anywhere.

## Traction (devnet, counted on-chain; see /stats)
TODO: unique wallets · trades · volume · fees · markets settled without an admin · cities · countries.

## Built during the hackathon
Everything: the resolver program, keeper, web app, agent and stats. Open-source parts we use: pm-AMM
(MIT, sparkfun-labs/pm-amm), Open-Meteo and Frankfurter data, Switchboard On-Demand (if the oracle route ships). RPC by OrbitFlare.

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
