# Nearcast demo video: script

Target: **under 3 minutes**, for the Solana "Perps & Prediction Markets" judges and the PREDICT pm-AMM bounty.
Everything shown is the **live site** (https://nearcast-mu.vercel.app) on **Solana devnet** with test money.

This file is the single source for the video. `build.py` reads each scene's **Caption** and **Duration**, and
`narrate.mjs` reads each **Narration**. Keep the format: `### <id> · <title> (<seconds> s)`, then the bullets.
Narration is spoken at about 150 words a minute; the whole script stays under ~420 words.

## How the story answers the judges

| Judging question | Where the video answers it |
|---|---|
| A real user and a real problem | s1 (the farmer and the trader), s2 (your own city, location stays in the browser) |
| A working end-to-end demo | s3 → s4 (a real devnet trade from a fresh browser) → s6 (a market settled by rule, shown on-chain) |
| Why it belongs on Solana | s5 (few-dollar positions, sub-cent fees, seconds, a phone) |
| Quality of execution | s3 (rule + pinned source on every market), s7 (honest label), s9 (what's next, clearly marked) |
| Bounty: why pm-AMM | s8 |
| Bounty: depth of integration | s6 (our program holds the pm-AMM authority and resolves by CPI), s10 |
| Bounty: what works today | s4, s6, s10 (live now, with the parts still to come named as such) |

The voice scene (s9) is marked "coming in this build" while the ElevenLabs agent is not configured on the live
site. `/stats` does not exist yet, so there is no stats scene; add one here when it ships (and trim elsewhere).

## Scenes

### s1 · The problem (16 s)
- **Action:** The home page at 1280×720. The big word rotates through city names; the cursor rests, then the
  page scrolls gently to the "Moving today" cards.
- **Caption:** Local risk is real. Cover this small doesn't exist.
- **Narration:** A dry week can ruin a harvest in Kenya. A falling naira can eat a Lagos trader's month. The risk
  is local and real, but nobody sells cover small enough for one person, one city, one week.

### s2 · Your city (15 s)
- **Action:** Type "Nairobi" into "Search your city", pick it from the list. The page shows "Markets in Nairobi":
  a featured market and all of Nairobi's rain, heat and shilling markets.
- **Caption:** Pick your city. Your location never leaves the browser.
- **Narration:** Nearcast is prediction markets about the place you live. Pick your city, or press Near me, which
  finds the nearest city inside your browser and never sends it anywhere. Here are Nairobi's markets: rain, heat
  and the shilling.

### s3 · One market, one rule (15 s)
- **Action:** Click an open Nairobi market (record.mjs prefers rain, priced 15–85%, with ≥2 h left). Show the big chance of YES, then scroll to "The rule" and
  "Where the answer comes from" with the pinned data source.
- **Caption:** Every market stores its rule and its data source on-chain.
- **Narration:** Each market is one plain question: will it rain in Nairobi on that day? The price is the crowd's
  chance. Under it sits the rule, stored on-chain, and the exact public data source it settles from.

### s4 · Buy YES, no install (30 s)
- **Action:** In the Trade panel press "Use a test wallet" (fresh browser: it gets 1,000 test mUSDC from the
  faucet and 0.01 devnet SOL from Nearcast's fee sponsor). Choose Buy · YES, type 5, wait for the live quote,
  press Confirm. "Done. Your trade is on devnet." Then open the transaction on the devnet explorer.
- **Caption:** A test wallet, no install: buy YES with 5 test USDC.
- **Narration:** Taking a position needs no install and no sign-up. Tap Use a test wallet. It gets test USDC, and
  Nearcast sponsors the tiny network fee. Buy five dollars of YES. The quote simulates the real pm-AMM swap.
  Confirm, and the trade lands on Solana devnet in seconds. Here it is on the explorer.

### s5 · Why Solana (14 s)
- **Action:** Phone cut at 390×844: the home page, Nairobi picked, a market opened, scrolled to the trade panel.
- **Caption:** A few dollars. Network fees under a cent. Settled in seconds. On a phone.
- **Narration:** This is why it belongs on Solana. Positions worth a few dollars, network fees under a cent, settled in
  seconds, in USDC, from a phone. A bank or a card network can't do that.

### s6 · Settled by rule, not by a person (22 s)
- **Action:** Open the proof market "Will at least 1 mm of rain fall in Nairobi on Sat 28 Nov?"
  (`ChHh28qMEfCRczceiMe3SE6BdKEfoSXiHocq5LF131TG`): "Settled: the reading was 3 mm, so YES won." Scroll to the
  rule and the pinned source. Then the market account on the devnet explorer, owned by the pm-AMM program, with
  the settle transaction `5fPx53Tj…1n5M7` at the top of its history.
- **Caption:** Settled by its rule: 3.00 mm of rain, so YES won.
- **Narration:** And markets settle themselves. This one asked about rain in Nairobi on the twenty-eighth of
  November. The public weather archive recorded three millimetres. Our resolver program, which holds the pm-AMM
  market's authority, applied the stored rule and resolved it to YES by CPI. Nobody picked the winner.

### s7 · Honest about today (16 s)
- **Action:** The project README on GitHub, scrolled to "Oracle route status": the shipped route is
  keeper-attested, labelled "trusted fallback (admin key)".
- **Caption:** Today the reading is signed by a labelled admin key. Switchboard is next.
- **Narration:** To be straight about today: the reading is reported by a keeper key, labelled admin key. It can
  only report the raw number, which anyone can check; the program decides the side. Switchboard oracles replace
  it next.

### s8 · Why the pm-AMM (20 s)
- **Action:** Back on the home page: the "Moving today" cards across cities, scrolling slowly.
- **Caption:** Why pm-AMM: random-walk questions, hundreds of thin local markets.
- **Narration:** Why the pm-AMM? Rain, heat and exchange rates drift toward their final value like random walks,
  which its time-decaying liquidity is built for. One AMM quotes hundreds of thin local markets from the first
  second, where an order book would sit empty, and you can sell early when the forecast changes.

### s9 · Voice guide (12 s)
- **Action:** The "Talk to Nearcast" button. If the agent is configured, press it and show the panel;
  otherwise just show the button (the caption marks it as coming).
- **Caption:** Voice guide in your language: coming in this build.
- **Narration:** Coming in this build: a voice guide that explains any market in your own language and fills in
  the trade. It never signs. Only your wallet does.

### s10 · Live today (16 s)
- **Action:** Closing card: the Nearcast name, the live link, the GitHub repo, "Devnet test money only".
- **Caption:** nearcast-mu.vercel.app
- **Narration:** Nearcast puts the pm-AMM at the core and adds what it was missing: markets that settle by rule,
  not by an admin's pick. Live on devnet today, for any city. Try it at nearcast-mu dot vercel dot app.
