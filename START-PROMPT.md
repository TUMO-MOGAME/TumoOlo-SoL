You are building **Nearcast** with me (Tumo) for the Solana "Perps & Prediction Markets" hackathon.
We submit on **Sun 6 Dec 2026**; the hackathon closes Tue 8 Dec at 4:00pm ET. I work 8 hours a day.

**First, read these in this folder, in order:**
1. `CLAUDE.md`
2. `status.md`
3. `plan.md`
4. `research.md`
5. `submission.md`

They are the source of truth. Don't re-plan or re-research what they already settle.

**What Nearcast is:** prediction markets about the place you live (weather and local currency, any city in the world), built on
the PREDICT pm-AMM. Our own Anchor program is each market's authority (a SOL-funded PDA). It creates markets by CPI and
settles them from Switchboard On-Demand oracle quotes (Open-Meteo, Frankfurter), so no admin picks the winner. There's also an
ElevenLabs multilingual voice agent that explains markets and prepares trades, and the user always signs. The front end follows
world.xyz's style in our own brand (plan §6a).

**Today is day 1 (plan §8): prove the risky parts before building anything else.** Work through these in order and tell me
the result of each before moving on:

1. **Check the environment.** C: has at least 8 GB free. WSL2 Ubuntu has Rust, Agave CLI, Anchor 1.0 and Surfpool (the same
   toolchain as Heirloom). Node and pnpm are on Windows. Use a throwaway HOME/keypair for the Solana CLI, never my real keys,
   and never read `.env*` files.
2. **Check the pm-AMM.** Find which program ID is live on devnet: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` or
   `8V872cTKfH1gC5zBvQhrQN2DXSmRNokPPjPsBE46MZNj`. Then run their devnet quickstart flow (mUSDC faucet → create market →
   buy → sell → resolve → claim) with `@pm-amm/sdk` 0.2.0. Record the program ID, the transaction signatures and any gotchas.
3. **Spike 1, CPI with a PDA authority.** Scaffold the Anchor workspace `programs/nearcast_resolver`. Our program must:
   - create a pm-AMM market by CPI, with a data-less, SOL-funded `["authority"]` PDA as authority and payer
   - derive `market_id = hash(city, metric, threshold, date)`, and seed liquidity in the same transaction
   - resolve the market by CPI (`invoke_signed`) after a short `end_ts`

   Test it in LiteSVM or Surfpool against a dumped copy of the real pm-AMM program (the pattern from gabchess/worldcup-pari-market).
   Then do it once on devnet.
4. **Spike 2, oracle.** Build a Switchboard On-Demand Oracle Quote for an Open-Meteo archive URL (one city, one past date,
   `models=ecmwf_ifs`, `daily=precipitation_sum`), verified in our program with `switchboard-on-demand` 0.13.0. Check that
   `feed_id` equals the hash of the pinned job.
   - First find out whether that crate builds with Anchor 1.0. If it doesn't, propose the smallest working option (e.g.
     Anchor 0.31/0.32 for our program with a hand-encoded pm-AMM CPI) and ask me before switching.
   - Also fetch the same past day from Open-Meteo twice, a few hours apart, to see whether the value changes.
5. **Gate.**
   - If spikes 1 and 2 pass, we take the **oracle route**.
   - If either fails, we take the **keeper fallback** (research.md §4.4), clearly labelled as an admin key in the UI and the submission.

   Write the decision, with the evidence, into `status.md`.
6. **Scaffold the app** if time is left: Next.js + TypeScript + Tailwind in `app/`, design tokens from plan §6a, all copy in
   `app/src/content`, next-intl with `[locale]` routes. Just the skeleton.

**Rules for the whole build:**
- **Devnet and mUSDC only.** Never use the mainnet USDC mint: pm-AMM mainnet shares the program ID and holds real money.
  Add a test that fails if the mainnet mint appears.
- **Licences:**
  - Copy code only from MIT/Apache repos (pm-amm, Hedgehog, RedDuck, worldcup-pari-market, Manifold, uma-ctf-adapter as design)
    and credit them in the README.
  - Repos with no licence, and GPL repos, are ideas only.
- **Privacy:** no personal data on-chain. The user's location stays in the browser.
- **The AI never signs.** The agent's client tools only return data or fill the trade ticket.
- **Tests:** write a test for every on-chain check (authority, timing, `feed_id`, `max_age`, fallback side, id squatting).
- **Small commits, as me.** No Claude co-author lines. Ask before pushing to a public repo, and before anything outward-facing.
- **Keep the docs current:**
  - Update `status.md` after every milestone: Done, Next up, Decisions log and Blockers.
  - Fill in `submission.md` as facts become real (signatures, numbers, links).
- **Keep replies to me short.** One thing at a time; tell me when you need something from me (repo, keys, Phantom appId,
  ElevenLabs plan).

Start with step 1.
