# Submission draft: Solana Perps & Prediction Markets

Fill the form from this file on day 6. `TODO` marks what we only know after building; replace every one
with real, checked numbers. Limits: one-liner 280 characters, description 5,000.

## Step 1: Project info

**Project name:** Nearcast

**One-liner** (196/280 characters, counted 2 Dec; recount if edited):
> Prediction markets about the place you live: rain, heat and your currency, in your own city and your own language. Built on pm-AMM. Each market settles by a rule stored on-chain, from public data.

**Description** (markdown; refresh the Traction numbers from /stats on submit day):

```markdown
## The problem
A farmer in Kenya loses a harvest to a dry week. A trader in Lagos loses a month's margin when the naira falls.
A family in Manila cancels a wedding in the rain. Local risk is real, but nobody offers a position small enough for
one person, one city, one week.

## What Nearcast does
- **Your city, first.** Pick your city (or tap "near me"; your location never leaves the browser) and see
  markets about it: *Will it rain in Nairobi on Friday?* *Will 1 USD buy at least 1,375 NGN on Tuesday?*
- **Take a position in seconds.** A test wallet with test USDC: no install, no sign-up, and we sponsor the network fee.
  Or connect Phantom, Solflare or Backpack. Sell early when the forecast changes, claim when it settles.
- **In your language.** The site runs in 8 languages (7 machine-drafted, labelled). A voice agent that explains any
  market and fills in the trade is built; it launches once its key is set. The AI never signs; only your wallet does.
- **Settles by rule.** Every market's rule (city, metric, threshold, date, pinned data source, fallback side) is stored
  on-chain. A keeper reports the raw number from Open-Meteo or Frankfurter and our program applies the rule.

## How it works
- **pm-AMM is the core.** Every market is a PREDICT pm-AMM market (`GV1FMG…N16y`). Rain, temperature and exchange
  rates drift towards their final value like random walks, which is what the pm-AMM's time-decaying liquidity
  (L·√(T−t)) is built for. One AMM quotes hundreds of thin local markets from the first second, where an order book
  would sit empty, and unlike a parimutuel pool you can sell early when the forecast changes.
- **pm-AMM's missing piece, added.** pm-AMM today lets one admin key resolve a market by picking a side. Nearcast's
  Anchor program (`CCxdxn…iVUX`, devnet) creates each market by CPI with a **PDA as the authority** and seeds it in the
  same instruction, so no person holds the resolving key. A market resolves only by its stored rule, through one of
  two routes: *settle* from a signed reading (the program verifies the ed25519 signature on-chain, checks it is bound
  to that market and its pinned source hash, then decides YES/NO itself and resolves by CPI), or, if no reading
  arrives within 3 days, a permissionless *fallback* to the side declared at creation. No instruction takes a side.
- **Oracle route.** We built for Switchboard On-Demand first (every market pins its feed hash), but Switchboard's
  servers were unreachable for the whole build window, so today's reading is signed by a keeper key, labelled
  "trusted fallback (admin key)" on every market page. Moving to Switchboard is the next step.
- **Tested against the real pm-AMM.** 283 tests: 55 in the program (LiteSVM against pm-AMM dumped from devnet: only our
  PDA can resolve, not before the window, not twice, mUSDC only, signature-offset spoofing, id squatting), 38 in the
  keeper and 190 in the app (swap and claim instructions byte-for-byte against the SDK). An adversarial security
  review found 2 high issues; both are fixed and deployed, with reproduction tests.
- **Daily local markets.** A keeper opens rain, heat and currency markets for 10 focus cities on 5 continents
  (templates for 40), priced to open near the forecast. 175 markets opened so far, and it settles them every hour.
- **Earns from day one.** As market creator, our PDA receives pm-AMM's creator-fee share (test money so far).

## Why Solana
Positions worth a few dollars, network fees under a cent (pm-AMM's own trading fee is 2%), settled in seconds in
USDC, from a phone, anywhere.

## Traction (devnet, counted on-chain; live at /stats)
175 markets in 10 cities and 10 countries · 1 settled by rule · trades and wallets so far are our own tests
(4 trades, 3 wallets, 17.63 mUSDC volume, 0.23 mUSDC creator fees; 2 Dec). External users: posting from 3 Dec.

## Built during the hackathon
Everything: the resolver program, keeper, web app, voice agent and stats. Open-source parts we use: pm-AMM
(MIT, sparkfun-labs/pm-amm), Open-Meteo and Frankfurter data. RPC by OrbitFlare.

## Honest notes
- Devnet and test money only. Real-money prediction markets are regulated differently in each country; a real
  launch would go country by country under local licences.
- Trust today: the reading key (attester) and market creation are admin-held, and the program is upgradeable by the
  dev wallet. The program never lets anyone choose a side, but a wrong reading would settle wrongly. Switchboard
  readings, a timelock on key changes and a dispute window are the plan.
- One proof market ("Nairobi rain, Sat 28 Nov") was created after its date only to prove settlement end to end.
```

## Step 2: Links
- GitHub: https://github.com/TUMO-MOGAME/TumoOlo-SoL (public)
- Live demo: https://nearcast-mu.vercel.app (Vercel, deployed 2 Dec)
- Video: TODO YouTube (unlisted), after narration
- Extra: https://nearcast-mu.vercel.app/en/stats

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
