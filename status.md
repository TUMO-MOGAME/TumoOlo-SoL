# Nearcast — status

**Phase:** day 1 (Tue 1 Dec): pm-AMM ✅, spike 1 ✅, spike 2 ⏸ (Switchboard outage), app skeleton ✅.
**Deadlines:** our submit target is **Sun 6 Dec**. The hackathon closes Tue 8 Dec at 4:00pm ET (23:00 SAST).
Clash: X Layer TapeOut is due Fri 4 Dec at 18:00 SAST.

## Done
- 4 Dec: **voice agent live.** Tumo put the ElevenLabs key in `app/.env.local`. Its `ELEVENLABS_AGENT_ID` pointed at the
  Social Assembly agent ("Emma"), so that agent was left untouched and `create-agent.mjs` made a new **"Nearcast guide"**
  (4 client tools + language detection, auth on, voice from agent.json; no existing tools shared its tool names). Key and
  new agent id are in Vercel Production; prod redeployed; live `/api/agent/token` gives 200 same-origin, 403 cross-site.
  CSP: the client loads libsamplerate from jsdelivr only on websocket connections; we use WebRTC, so no change needed.
  **Tumo: change `ELEVENLABS_AGENT_ID` in `app/.env.local` to the new id (in Vercel) for local dev.** Not yet tested: a
  real spoken session in a browser (mic).
- 2 Dec ~15:30 UTC session:
  - Redeployed `c89234c` (team-wallet update) to Vercel; live 200.
  - **8 Dec markets: 29/29 on devnet** (23 opened today, all verified; 0.53 SOL + 230 mUSDC; 1 authority top-up).
    Wallet now 12.67 SOL, 51.8 mUSDC (**claim the faucet before the next open run**). Keeper runs use Windows Node
    with `WALLET=//wsl.localhost/...` (WSL has no Node).
  - Stats snapshot: public devnet 429'd the first two runs; the offline script now paces at 1 req/s with 8 retries
    (`createStatsRpc({ retry })`, test added). The API route keeps its defaults.
  - Auto-settle: `keeper/scripts/settle-hourly.ps1` (logs to `%LOCALAPPDATA%\nearcast\logs`, outside the repo) and
    `keeper/scripts/register-settle-task.ps1` (hourly from Fri 4 Dec 00:00 UTC = 02:00 SAST, for 10 days; IgnoreNew,
    StartWhenAvailable, WakeToRun, 50-min limit, runs only while Tumo is logged on). Dry run via the wrapper: 175 admin
    rules, 174 open, all feed hashes OK, 0 refused, first settles ~Fri 4 Dec 00:00 UTC. **Not registered yet: Tumo to approve.**
  - **Vercel Git builds fixed.** Every push to main had failed in 2 s ("No Next.js version detected") because the project's
    Root Directory was `.`. Tumo set it to `app` (2 Dec ~17:00 UTC); the next push built Ready in 26 s. Pushing to main now
    deploys production; the old CLI command from `app/` may no longer match the root setting, so prefer a push.
  - Traction post drafts: `docs/traction-posts.md` (X, WhatsApp, Superteam; per-city links). Nothing posted.
  - Stats snapshot refreshed (175 markets, 10 cities/countries, 4 trades and 3 wallets, all team; 17.63 mUSDC volume, 0.23 fees).
  - Judge-style review (agent): engineering strong, loses on traction, "no admin"/"oracles" overclaims and the demo going dark after 8 Dec.
    Fixed: meta description, settlesAuto last sentence, privacy operators (Switchboard out) and sponsor IP disclosure, in all 8 locales;
    README settle status; security-review "deployed"; video script fee/voice wording; submission.md rewritten with honest
    trust notes and real numbers (283 tests = 55 program + 38 keeper + 190 app; description 4,685/5,000; one-liner 196/280).
    Not a bug: the agent's `settlesFrom` is the data-source credit by design. Tests 190/38 pass; deployed and checked live.
- 1 Dec, day 1 step 1 (environment): C: 26.1 GB free. Windows: Node 24.19, pnpm 12.5.1, git 2.55. WSL Ubuntu:
  rustc/cargo 1.99.1, Agave CLI 3.1.10, anchor-cli 1.2.2 (avm, 1.1.2 also installed), Surfpool 1.7.0.
  Throwaway Solana HOME via `source scripts/wsl-env.sh` → `/home/tumo/nearcast-home`, devnet,
  dev wallet `CzQ8h5kPEg7zQAxsd4p18oFh534x5Zx4RZ2JtFzeTSZm` (funded 10 SOL by Tumo). Tumo's real `~/.config/solana` is never used.
- 1 Dec, day 1 step 2 (pm-AMM on devnet) ✅: both IDs are deployed, but **`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`**
  is the live one (SDK 0.2.0 IDL + quickstart; deployed slot 511M). `8V872c…MZNj` is an older deploy (slot 458M), ignore it.
  Full flow ran via `spikes/pm-amm-quickstart/flow.cjs`: faucet → create+seed 50 → buy 5 → sell half → resolve YES → claim.
  Signatures in `spikes/pm-amm-quickstart/results.json` (market `7LCevQH4xSKnLpNe6RDrawBK4d5fR4QJ5aGtZm7KEZ7n`).
  Gotchas:
  - `end_ts > now + 300` strictly. The SDK uses the local clock, so ask for ≥330 s.
  - The SDK's `estimateSwapOutput` ignores the accrual that runs before each swap → error 6007 on short markets.
    Quote by simulating the swap with `minOutput 0` (as pm-AMM's `use-swap-quote.ts` does).
  - When the trader is also the market creator, the simulated USDC delta includes the 1% creator fee. `minOutput` must leave it out.
  - ~0.03 SOL per market (create, seed and ATAs). The faucet is `POST https://pm-amm-devnet.vercel.app/api/faucet {wallet}`.
  - The pm-AMM source is in `anchor/programs/pm_amm/` in the repo (MIT). `initialize_market`: the authority signs and
    pays for the market, mints, vault and 2 Metaplex metadata accounts. `resolve_market` checks only the authority and `now >= end_ts`.
- 1 Dec, day 1 step 3 (spike 1: CPI with a PDA authority) ✅ **PASS**
  - Program `nearcast_resolver` (Anchor 1.2.2, `declare_program!(pm_amm)` from the real IDL) deployed on devnet:
    **`CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX`**. Authority PDA `["authority"]` = `DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj`
    (data-less, SOL-funded; pays rent and signs by `invoke_signed`).
  - `create_market`: hashes `market_id` on-chain (`sha256("nearcast:market:v1"|city|0|metric|threshold|date)[..8]`) and requires the
    pm-AMM market PDA to match. It then CPIs `initialize_market` (PDA as authority and payer) and `deposit_liquidity` (from the creator)
    in one instruction, and creates the PDA's mUSDC ATA, which collects the creator fees. Swaps need that account to exist.
  - `resolve_market`: for the spike only, the market's creator picks the side after `end_ts`, then the CPI is signed by the PDA. Spike 2 replaces this with the oracle check.
  - 13 LiteSVM tests pass, run against the pm-AMM and Metaplex `.so` files dumped from devnet. They cover:
    - the PDA is the authority, and the market is seeded in the same instruction
    - resolving: not before `end_ts`, not by a stranger, not directly on pm-AMM (Unauthorized), not twice
    - ids: the id must match the hash, a duplicate question fails, a squatted id is never adopted
    - inputs: mUSDC only, the minimum seed, the city length
    - id hash stability, and a repo-wide guard against the mainnet USDC mint
  - Devnet run (`spikes/pm-amm-quickstart/resolver-flow.cjs` → `resolver-results.json`): market `4UonzwBhxUCfwmED9kKrvt3XU2JvFrB9964xbt95wcfJ`,
    create `5ihmfUS5…WahE`, buy `5b6CwyMk…pA5Q`, resolve-by-CPI `EStnYxyz…ZT`, claim `3CYohpJ5…3TwDh`.
  - Build gotchas:
    - Use the Anchor template's pinned `Cargo.lock` (LiteSVM 0.15 only resolves with it) and toolchain 1.89.
    - Build in the WSL mirror (`scripts/wsl-sync.sh` → `~/nearcast-build`); the program keypair lives there, with a backup in `~/nearcast-home/keys`.
    - `anchor deploy`'s IDL upload fails under WSL (it calls a Windows tool). Harmless: clients use `idls/nearcast_resolver.json`.
    - In Anchor 1.x, `CpiContext::new` takes the program id (a `Pubkey`).
  - Squatting: anyone can create a pm-AMM market at our hashed id first. That only blocks the question (DoS); it never hijacks it,
    because our rule account is never created for a market whose authority isn't our PDA. Day 2: add a salt or nonce if this matters.
- 1 Dec, day 1 step 4 (spike 2: oracle) ⏸ **BLOCKED by a Switchboard outage** (16:20–16:30 UTC); partial results:
  - Crate: `switchboard-on-demand` 0.13.0 with `features=["anchor"]` does **not** build with Anchor 1.2.2. Its glue imports
    `solana_program::sysvar::{clock,slot_hashes,instructions}`, which Anchor 1.x's re-export lacks.
    **It does build** with `default-features = false, features = ["solana-v3"]` plus `getrandom = { version = "0.2", features = ["custom"] }`
    (cargo build-sbf OK). Plan: use its plain-Solana `QuoteVerifier` (queue, slothashes, ix sysvar as raw accounts). **No need to leave Anchor 1.x.**
  - Feed id: `FeedHash.computeOracleFeedId` (JS, offline) is deterministic, and a different date gives a different id. Nairobi 2026-11-28 rain feed id =
    `82da2ce3…9999` (`spikes/oracle/quote-results.json`).
  - Outage, confirmed through 1.1.1.1 too: `crossbar.switchboardlabs.xyz` refuses TCP 443; `crossbar.switchboard.xyz` has no A record;
    all 9 devnet oracle gateways (`*.xip.switchboard-oracles.xyz`, read on-chain from queue `EYiAmGSd…be7`) return SERVFAIL.
    So no quote can be fetched yet, and the on-chain verification and `feed_id` checks are untested.
  - Open-Meteo: Nairobi 2026-11-28 `precipitation_sum` = 3.00 mm at 16:22 UTC (`spikes/oracle/openmeteo-fetch-1.txt`); a re-fetch runs at ~19:23 UTC.
- 1 Dec, day 1 step 6 (app skeleton) ✅
  - `app/`: Next 16.4.6, React 19.3, Tailwind 4 (Turbopack loader in `next.config.ts`), next-intl 4.16 with `[locale]` routes for
    8 locales. Only `en` is written; the others are `{}` and fall back to en. `src/proxy.ts` (Next 16's name for middleware) only picks the locale.
  - Tokens from plan §6a in `src/app/globals.css`, with a dark theme. Schibsted Grotesk is self-hosted via @fontsource. All copy is in
    `src/content/messages`. CSS-only fade-in and a rotating city word, both off under reduced motion. Arabic gets `dir="rtl"`.
  - `pnpm test` (node:test) checks three things: a repo-wide mainnet-mint guard (the Rust guard can't see `app/`), that mUSDC is pinned,
    and that translation keys are a subset of en. Typecheck, lint and `next build` are clean.
    Smoke-tested: `/` → `/en`, Accept-Language fr → `/fr`, `/ar` is RTL.
- 1 Dec, route-independent resolver work (day 2 pulled forward) ✅ (local build; not yet redeployed to devnet)
  - `MarketRule` stores the full rule: city label and coordinates ×100, `Metric` (RainMm, TempMaxC, TempMinC, FxPerUsd),
    `Comparison` (AtLeast = value ≥ threshold; Below = value < threshold), threshold ×100, date, `end_ts`, `settle_after`,
    `feed_hash` (pinned job), `fallback_yes`, status (Open / Settled / FallbackResolved), settled value and outcome.
    The id hash (v2) now includes the comparison.
  - Create checks: coordinates in range; `end_ts ≤ settle_after ≤ end_ts + 7 days`.
  - `resolve_fallback`: anyone may call it once `now ≥ settle_after + 3 days`; it resolves to the declared side, once only.
  - The creator-gated `resolve_market` from spike 1 is **removed**: no person can pick a winner.
  - All resolution goes through `cpi_resolve` (PDA-signed).
  - `decide(value_e18, threshold_e2, cmp)` is pure integer maths, shared by both settle routes.
  - Events `MarketCreated` and `MarketResolved` feed /stats.
  - Tests: 5 unit tests (decide boundaries, negatives, ×100 conversion, id hash) and 16 LiteSVM tests (create and rule storage,
    fallback timing, fallback sides, permissionless, once only, rule/market mismatch, no direct pm-AMM resolve, ids, squatting,
    mUSDC, seed, city, coordinates, settle window, mainnet guard). All pass.
  - Update: thresholds and values are now **×1,000,000** (`threshold_e6`, `settled_value_e6`). With ×100, FX on strong currencies
    (GBP 0.77, EUR 0.92, SGD 1.29) couldn't open near 50/50. Rust tests: 7 unit + 16 LiteSVM pass.
- 1 Dec, step 5: keeper market list ✅ (`keeper/`, plain TypeScript run by Node 24, `pnpm test` = 14 node:test tests)
  - 40 cities across Africa (14), Asia/Middle East (13), the Americas (8), Europe (4) and Oceania (1), each with coordinates (2 dp),
    IANA timezone and currency.
  - Feeds (`src/feeds.ts`): Open-Meteo archive `ecmwf_ifs` (rain, tmax, tmin) and Frankfurter **v2** `rates?base=USD&quotes=X&date=D`
    (path `$[0].rate`). v1 has only ECB currencies; v2 covers all 34 of ours, including KES, GHS, NGN, UGX, TZS, ETB, CDF, RWF and ZWG.
    A date with no publication returns the latest earlier rate, so an FX market means "the rate as published for D".
  - Templates (`src/templates.ts`, pure):
    - rain: ≥ 1 mm; opens at the forecast `precipitation_probability_max`, clamped to 5–95%.
    - heat: ≥ the forecast max, rounded; opens at 50%.
    - FX: ≥ today's rate to 4 s.f.; opens at 50%; one market per currency (EUR is labelled Paris).
    - All markets: trading ends at local 00:00 on the day (FX at 00:00 UTC). Settle is allowed from local midnight + 8 h
      (FX from 06:00 UTC the next day). Fallback is NO.
  - Cross-checks:
    - the feed id reproduces the spike's `82da2ce3…`
    - the JS `marketId` equals the Rust `market_id` (vectors pinned in both test suites)
    - the timezone maths is right across DST, +5:30 and +11
  - Dry run `node src/plan.ts 2026-12-04`: 114 markets (80 weather + 34 FX), no city skipped. Opening examples: Nairobi rain 71%,
    26 °C; Lagos rain 69%, 30 °C.
  - Cost check for day 2: ~0.03 SOL rent + 10 mUSDC minimum seed per market, so 114 markets ≈ 3.4 SOL + 1,140 mUSDC a day.
    Start with a subset.
- 1 Dec 20:30 UTC: resolver **upgraded on devnet** with create (full rule) + resolve_fallback (sig 5oJ6R1KN…, slot 528424665).
  Gotcha: plain `solana program deploy` rejects our SBF v3 ELF ("sbpf_version … not enabled"); `anchor deploy --provider.cluster devnet`
  works. Bigger builds need `solana program extend` first.
- 1 Dec: Open-Meteo stability ✅ Nairobi 2026-11-28 `precipitation_sum` = 3.00 mm at 16:22 and at 20:24 UTC (4 h apart, unchanged).
  Switchboard is still down at 20:24 UTC.
- 1 Dec: Tumo chose **10 focus cities** for daily markets (about 29 markets/day ≈ 0.9 SOL + 290 mUSDC): Lagos, Nairobi, Accra,
  Johannesburg, Cairo, Mumbai, Manila, São Paulo, London, New York.
- 1 Dec ~21:00 UTC, Agent A: **keeper-attested settle route ("trusted fallback (admin key)") live on devnet** ✅
  - `Config` PDA `["config"]` = `4vn7dMU9FTE6qbc1kHB1f3koiLn2ihTpyifWEWfDLHPo`.
    Admin = dev wallet `CzQ8h5k…eTSZm`; attester = `yGeh1t5cybNSSSSZsrX61xRXZW2GDSi2SUJaJL2WjxM`
    (key at `~/nearcast-home/keys/attester.json`, mode 600, needs no SOL). `set_attester` is admin-only.
  - `settle_attested(value_e6, observed_at)` needs an Ed25519 verify instruction immediately before it, with exactly one signature
    whose offsets stay inside that instruction (anti-spoofing). The signer must be the attester, and the message must be the 98 bytes
    `"nearcast:attest:v1" | pm_market | feed_hash | value_e6 i64 LE | observed_at i64 LE`.
    Timing: `settle_after ≤ now < settle_after + 3 d` and `observed_at ≥ settle_after`.
  - The attester signs the RAW reading; the program decides the side with `decide()`.
  - 40 tests pass (8 unit + 16 market + 16 settle, including a real offset-spoof attempt). I reproduced them myself.
  - Devnet: extended to 247,288 bytes. Upgrade sig `2cCrNA6o…B5u` (slot 528427459), init_config sig `4ngZB6f7…UftKh`.
  - Gotchas: LiteSVM needs `features=["precompiles"]`; the program uses `solana-instructions-sysvar = "3"` (the Anchor
    re-export lacks the loaders); nothing may sit between the Ed25519 ix and settle.
- 1 Dec, Agent B: **58 real markets live on devnet** ✅. All 10 focus cities for Thu 3 Dec (29) and Fri 4 Dec (29): rain, heat,
  and FX per currency. Re-verified by the lead on-chain: 58/58 have our rule account and the PDA as pm-AMM authority.
  - `keeper/src/open.ts YYYY-MM-DD --focus [--dry-run] [--limit N]`. It is idempotent: it checks the rule PDA and the
    city/metric/date already in `out/`. It also has a devnet genesis guard, a post-create check of authority, vault and rule
    fields, a SOL floor (stops below 3.2 SOL), 429 back-off and a 3-strikes stop. Evidence: `keeper/out/opened-2026-12-0{3,4}.json`.
  - Cost measured: 0.0305 SOL + 10 mUSDC per market, so ~0.88 SOL + 290 mUSDC per focus day. The authority PDA is topped up 0.5 SOL at a time.
    Wallet now ~7.38 SOL and 221.8 mUSDC: **claim the faucet before the next day's run**.
  - Gotcha: under Git Bash pass `WALLET=//wsl.localhost/Ubuntu/home/tumo/nearcast-home/.config/solana/id.json`.
  - 23 keeper tests pass. Addresses are pinned against a live devnet market; args are round-tripped through the IDL coder.
- 2 Dec ~13:20 UTC: translations live in 7 locales, machine-drafted and labelled, 408 strings each, tests check
  keys/placeholders/ICU/brands. The review list is `docs/i18n-review.md`; the new /stats snapshot strings also need review.
- 2 Dec: **/stats fixed for Vercel**. It serves a committed snapshot (`app/src/content/stats-snapshot.json`,
  computedAt 12:51 UTC) in <1 s. A live recount runs only if `STATS_HISTORY_RPC_URL` (e.g. a Helius devnet key) or
  `STATS_LIVE_REFRESH=1` is set.
  - Refresh: `cd app && node scripts/stats-snapshot.mjs` (~4 min on public devnet), then commit the JSON and redeploy.
    Make this part of every keeper run.
  - Counting logic is shared (`lib/chainRead.ts`, `lib/stats/compute.ts`). App: 189 tests.
- 2 Dec ~13:00 UTC: **security fixes merged and deployed** ✅ (program upgrade sig `2b4CRTgq…Zfvo`, slot 528664805; app redeployed).
  - SR-01/02: `create_market` is admin-only (`config` is the 2nd account). **Verified on live devnet:** a non-admin create
    simulates to `NotAdmin` (6008).
  - SR-01b: `settle_after` ≥ date 00:00 UTC + 10 h; the keeper also refuses to sign before local midnight + 8 h (FX: next 00:00 UTC).
  - SR-09: `end_ts` ≤ now + 30 days. New errors: InvalidDate 6015, EndTooFar 6016.
  - Keeper: refuses a non-admin WALLET; open.ts flags HIJACKED?/MISMATCH on existing rules (dry run 8 Dec: 6 ours verified,
    0 foreign); settle.ts ignores non-admin rules; dry-run creator fix.
  - App: lists only admin-created rules (`app/src/lib/admin.ts`).
  - SR-04: sponsor and token routes require `Sec-Fetch-Site: same-origin` (live: curl without it gets 403).
  - SR-05: race fixed. SR-06: daily cap of 40 payouts per instance. Turnstile + Upstash remain the real fix (needs keys).
  - Tests on merged main: program 55, keeper 38, app 135 (228 total). Report: `docs/security-review.md`, with a "Status after fixes" column.
- 2 Dec: **/stats** merged (counted from the chain).
  - Markets created/open/settled/fallback, cities, trades, wallets (team vs external, `app/src/content/teamWallets.ts`),
    volume, PDA fee balance, seeding shown separately.
  - Layered cache, throttled RPC, last-good fallback.
  - OrbitFlare free devnet keeps **no transaction history**, so history calls go to public devnet (`STATS_HISTORY_RPC_URL` optional).
  - Honest count today: **0 external wallets**. Every trade so far is ours (e2e burner, video recorder).
- 2 Dec: polish merged and deployed.
  - Voice pill: a round mic on phones, with space reserved under the page, so nothing important is covered at 360 or 1280.
  - Redeem YES+NO pairs: builder byte-for-byte vs the SDK; a devnet simulation paid exactly 1.000000 per pair.
  - /positions: won/lost/claimed from pm-AMM `winning_side`.
  - Privacy policy now discloses the burner key and claim record kept in localStorage.
  - App: 108 tests.
  - The market page now labels settlement honestly: "keeper reports the number, signed with our trusted fallback key
    (an admin key); the program applies the rule".
- 2 Dec: **demo video pipeline** merged (`video/`).
  - `script.md` has 10 scenes mapped to the judging criteria, 397 words of narration (~158 s).
  - `record.mjs` drives headless Edge against the live site (max 2 real trades per run); `build.py` adds PIL captions and
    uses ffmpeg; `narrate.mjs` does ElevenLabs TTS (not run).
  - The first silent cut was 176 s. The recording trade was buy YES 5 mUSDC on Nairobi rain Fri 4 Dec,
    sig `wQCSdZnNRabxCwEjidNGVvpoZkhS94jYi7bgkAaeedovJVuR4kR4VRDcwQHeMmfh9gB2CAxmYPa2daq2j1f5zTg`.
  - The lead's worktree cleanup deleted the git-ignored `video/out/`. Re-recorded in the main checkout and rebuilt
    (176.0 s, 2 Dec 13:16 UTC; s4 trade sig `4HjmWkww…`, wallet `FxEDfe…` added to teamWallets). Backup outside the repo:
    `C:\Users\tumom\Hackathons\nearcast-video\nearcast-demo-silent-2026-12-02.mp4`.
    **Lesson: copy ignored outputs out before removing a worktree.**
  - Solscan blocks headless browsers (Cloudflare), so the video uses Solana Explorer.
  - For narration: Tumo picks a voice, then runs `node narrate.mjs <voice_id>` and `python build.py --runs …`.
- 2 Dec: **security review** (agent; report `docs/security-review.md` on branch agent/review, reproduction tests included).
  - **2 High CONFIRMED:**
    - SR-01: anyone could call our `create_market` first and squat a predictable market id under our PDA with their own
      settle time, feed hash and fallback side. This means the earlier "squatted id is never adopted" note was only true for
      squats made directly on pm-AMM.
    - SR-01b: a squatter could get a market settled on a mid-day reading.
  - Medium: SR-02 PDA rent drain via junk markets; SR-04 a missing `Sec-Fetch-Site` passes the same-origin check;
    SR-06 sponsor drain with fresh wallets.
  - Low: SR-05 double-pay race; SR-03 a signed reading has no expiry.
  - Checked OK: the ed25519 parsing, replay, the settle/fallback windows and decide() overflow.
  - **No exploitation:** all 128 rule accounts on devnet were created by the keeper wallet (checked 2 Dec).
  - Fixes in progress on agent/sec-fix: admin-only create, a settle_after bound, keeper and app trust only admin-created rules,
    strict same-origin, a sponsor daily cap and an end_ts cap. Deploy after the 5–8 Dec market run (the create interface changes).
- 2 Dec ~11:30 UTC: **LIVE on Vercel → https://nearcast-mu.vercel.app** ✅ (project `nearcast`, account tumo-mogame, linked from `app/`).
  - Production env (values hidden): `SOLANA_RPC_URL` (OrbitFlare devnet), `SPONSOR_SECRET_KEY`, `NEXT_PUBLIC_SOLANA_RPC_URL`
    (public devnet), `NEXT_PUBLIC_SITE_URL`. ElevenLabs vars are not set yet, so voice returns 503.
  - Live checks:
    - home and market pages 200 with **real devnet markets**; privacy, positions, sitemap, robots 200; unknown path 404
    - all security headers served; **no cookies**; the canonical uses the live domain; no RPC key in the HTML
    - sponsor route live
  - **Lighthouse (live):** desktop 100/100/100/100 (LCP 0.7 s); mobile slow-4G 95/100/100/100 (LCP 2.1 s, TBT 200 ms).
  - Redeploy: `cd app && pnpm dlx vercel@68.2.0 deploy --prod --yes`. `vercel link` also added a `VERCEL_OIDC_TOKEN` line to
    app/.env.local; Tumo to confirm `SOLANA_RPC_URL` is still there.
  - Launch standard still open:
    - 360px check on a real phone
    - the `legal.*` placeholders (deferred)
    - a live form-delivery test (not applicable: no forms)
- 2 Dec: **real devnet trade proven** ✅ with a fresh burner sponsored by the dev wallet (Tumo approved) on "Will Manila reach
  31 °C on Thu 3 Dec?" (`8aXAR7Vm…Qf3`).
  - Buy 5 mUSDC: quoted 7.85369 YES, got 7.853616 YES (sig `4GGZKNs4…nczTrN`). The simulated quote was accurate to 0.001%.
  - Sell 3.93 YES → ~2.63 mUSDC (sig `3Mr6UHQu…qPbEJ8`). Evidence: `keeper/out/e2e-trade-2026-12-02.json`.
- 2 Dec: **fee sponsor for test wallets** ✅ (Tumo chose this over manual faucet).
  - `POST /api/burner/fund {wallet}` sends 0.01 devnet SOL from a dedicated sponsor
    `ArZQsEiHduwgofbNrBxif1S9dhTWbsggNE8UGVikGHTS` (funded 1 SOL ≈ 100 users; key at `~/nearcast-home/keys/sponsor.json`,
    mode 600; env `SPONSOR_SECRET_KEY`, server-only).
  - Rules: once per wallet, 3 per IP per hour, same-origin only, devnet genesis guard, skips wallets with ≥0.003 SOL, and the
    sponsor keeps a 0.05 SOL floor.
  - The burner flow calls it automatically after the faucet when SOL is short. 8 tests (app now 95).
  - Live test: fresh wallet funded (sig `3HnnaYSg…Jnjri`); repeat 409, cross-site 403, bad address 400.
  - Top up the sponsor at faucet.solana.com when it runs low.
- 2 Dec, trading merged ✅ (app 87 tests, lint, typecheck, build clean; headless 360px check by the agent)
  - Wallets: wallet-standard (Phantom/Solflare/Backpack) and a burner test wallet (localStorage `nearcast:burner:v1`, faucet-funded mUSDC).
    The Phantom embedded wallet has a reserved slot (needs an appId).
  - Trade panel: buy/sell YES/NO with a quote from simulating the real swap (refreshed every 5 s), 2% fee shown, slippage 0.5–5%.
    Confirm re-simulates, then the user signs. Panel closes after end_ts; Claim appears after resolve. Plus a positions section
    and a `/positions` page.
  - Voice hand-off works: the `nearcast:prepare-trade` event prefills (also across pages via query), is capped at 100, never submits.
  - pm-AMM swap/claim instructions are hand-built and tested byte-for-byte against the SDK builders.
  - **No real devnet trade yet.** New burners can't get SOL: the pm-AMM faucet SOL reserve is empty, and public `requestAirdrop`
    returns 410. The UI tells the user to use faucet.solana.com or a real wallet. Decision needed: a sponsor route, see Next up.
  - Small follow-ups: no redeemPair button; /positions doesn't distinguish losing sides; the voice pill overlaps the Status block at 360px.
- 2 Dec, keeper settle: **first market settled by rule on devnet** ✅ (re-verified by the lead on-chain).
  - Proof market "Will it rain in Nairobi on Sat 28 Nov? (settle proof)": pm-AMM `ChHh28qMEfCRczceiMe3SE6BdKEfoSXiHocq5LF131TG`,
    rule `GtrnQaXB…Jycqi`. The Open-Meteo archive said 3.00 mm; the attester signed value_e6 = 3000000.
    Settle sig `5fPx53Tj…n5M7`: rule Settled, 3.000000, YES won, pm-AMM "resolved: winning_side=Yes".
  - `keeper/src/settle.ts [--dry-run] [--market <pm>]` checks, for every market, that:
    - the rebuilt feed hash equals `rule.feed_hash`
    - the attester equals `Config.attester`
    - FX has the right base/quote/date
  - It sends `[CU, Ed25519, settle_attested]`, or `resolve_fallback` after 3 days, reads each result back, and records it in
    `out/settled-<date>.json`.
  - Dry run: all 58 live markets have a valid feed hash; the first ones become settleable around **Fri 4 Dec 00:00 UTC**.
  - Gotcha: the pm-AMM `winning_side` byte is 1 = YES, 2 = NO, 0 = unresolved (not the Side enum index).
    NO = 2 is not yet proven on-chain.
  - Draft scheduler `keeper/.github-workflow-example.yml` is not enabled. **Tumo decides**: it would put the attester key in GitHub secrets.
  - 33 keeper tests pass.
- 2 Dec, voice agent merged: `/api/agent/token` (503 until configured, same-site only, 5/min/IP), `/api/agent/markets`,
  the "Talk to Nearcast" widget (3-min cap twice, mic only on press, contextual updates), 4 validated client tools
  (prepareTrade only dispatches `nearcast:prepare-trade`; it never signs), self-hosted libsamplerate (no CSP change), and
  `scripts/elevenlabs/{agent.json,create-agent.mjs}`. **Not yet run against the live ElevenLabs API**: Tumo needs to create
  the key, run the script and add `ELEVENLABS_API_KEY` + `ELEVENLABS_AGENT_ID`. App: 59 tests, build clean.
- 1 Dec, Agent C: **live market browsing** merged ✅
  - Home `/[locale]?city=…&tab=…`: city search (accessible combobox), "Near me" (haversine in the browser; coordinates
    never sent), featured market, all of the city's markets incl. its currency, "Moving today", working tabs.
  - Market page `/[locale]/m/[pmMarket]`: big % with text YES/NO labels, rule in plain words, the pinned source link,
    fallback sentence, countdown, status, Solscan devnet link.
  - Server-only chain reads (getProgramAccounts by discriminator + size, batched pm-AMM reads, price via `priceFromReserves`,
    30 s cache). The RPC URL is never sent to the browser. Example markets show (badged) only if devnet is empty or unreachable.
  - Lead merge: resolved the en.json conflict (no key clashes); added `pageMetadata` canonicals on home and market pages;
    refreshed the app's IDL copies (a test caught the stale one).
  - Smoke test against real devnet data: home 200, market page 200 with its own canonical, bad id 404, **no Set-Cookie**,
    no RPC key in the HTML. App: 32 tests, lint, typecheck, build clean.
  - Deferred to the trading pass: the wallet pill is disabled ("Trading opens here soon"); countdowns aren't announced to screen readers.
- 1 Dec, Agent D: launch standard merged.
  - Pages and files: privacy policy (TEMPLATE, POPIA, Information Regulator details verified), ECTA footer with placeholders,
    localised 404, sitemap (8 locales × home and privacy), robots.
  - Security headers: HSTS, nosniff, Referrer-Policy, Permissions-Policy (geolocation and mic self only), frame DENY, COOP.
  - Static CSP. A nonce CSP would kill static rendering; the reason is in a comment in `next.config.ts`.
  - The lead then set `localeCookie: false`, so **the site sets no cookies**.
  - Still to do:
    - fill `legal.*` placeholders (see Blockers)
    - ~~self-host ElevenLabs `libsamplerate` or add its CDN to the CSP~~ not needed: only the websocket path loads it; we use WebRTC (4 Dec)
    - set `NEXT_PUBLIC_SITE_URL` in production
  - 11 app tests, lint, typecheck and a 21-page build all clean.
- 1 Dec, Agent E: README, MIT LICENSE, docs/voice-agent.md, scripts/check-switchboard.mjs (DOWN at 20:31 UTC); research §7
  annotated; submission "How it works" updated; one-liner 204/280. sb-on-demand-examples has **no licence**, so ideas only.
- 1 Dec: pushed to https://github.com/TUMO-MOGAME/TumoOlo-SoL (public). History was scanned first: no keys, no `.env`, no mainnet mint.
- 1 Dec: research (3 passes) → research.md; plan updated (FX via Switchboard+Frankfurter not Pyth; no Blinks; Phantom embedded wallet; PDA authority must be SOL-funded; hash ids; fallback side). START-PROMPT.md written.
- 1 Dec: read the hackathon page and the pm-AMM docs. Wrote plan.md, submission.md and this file.

## Next up (as of 2 Dec ~17:00 UTC)
1. Settle task **registered** (hourly, 4 Dec 00:00 UTC → 21 Dec). The PC must be on and logged in. Its first run is the first
   time it loads the keys: check `%LOCALAPPDATA%\nearcast\logs` on Fri 4 Dec and commit `keeper/out/settled-*.json`.
2. Markets for the judging window: 9, 10 and 11 Dec are 29/29; 12 Dec is 18/29; 13–15 Dec are queued for ~18:15 UTC
   (the pm-AMM faucet gives 1,000 mUSDC per wallet per hour, about 100 markets). Then refresh the stats snapshot and push.
3. Fill the `legal.*` placeholders (they show in the live footer), then post `docs/traction-posts.md`. Check the sponsor balance (1 SOL ≈ 100 users) first.
4. ElevenLabs: agent ✅ and Vercel env ✅ (4 Dec). Left: a spoken test on the live site, then narrate and **rebuild the video**
   (`video/script.md` captions changed: "network fees", "voice guide in your language") and put the YouTube link in submission.md.
5. On submit day: refresh the stats snapshot and the Traction line in submission.md; tick Step 5.
6. Retry Switchboard daily; native review of translations (`docs/i18n-review.md`, incl. the 4 strings changed 2 Dec).

Older notes:
- Tumo: hackathon registration ✅ and OrbitFlare account ✅ (1 Dec). OrbitFlare Solana Free has a devnet tab in API-key mode
   (no IPs whitelisted). Limits: 10 req/s and 1 tx/s, shared with mainnet; no gRPC; websockets on. Fine for building; ask for
   Developer from about Thu 3 Dec for the traction push. It has "Devnet Allowed Domains": on day 3, lock it to localhost and the Vercel
   domain so the browser can use OrbitFlare directly. ✅ 1 Dec: the devnet endpoint works (616 ms vs ~1,080 ms public); WSL loads it from `~/nearcast-home/.rpc` (mode 600, outside the repo) via `scripts/wsl-env.sh`. Devnet URL: `https://devnet.rpc.orbitflare.com?api_key=<License Key>` (or the `x-api-key` header); `{region}.rpc.orbitflare.com` is MAINNET. Check any URL with `node scripts/check-rpc.mjs` (devnet only). Still to do: put the devnet URL in `app/.env.local` + WSL `.profile`, open the
   Discord ticket for the free Developer plan, and check Switchboard's Discord or status page for the outage.

## Decisions log
| Date | Decision | Why |
|---|---|---|
| 1 Dec | Global, location-based markets (weather and currency first), not South Africa only | Tumo: works wherever the visitor is; more real users → traction |
| 1 Dec | Our resolver program is the pm-AMM market authority and settles from oracles | pm-AMM's own gap: admin-only resolution, no oracle. This makes the integration deep (the bounty's criteria) |
| 1 Dec | Devnet and mUSDC only | pm-AMM's mainnet runs on the same program ID with real USDC; there's no audit and the regulation question is unsettled |
| 1 Dec | ElevenLabs multilingual agent explains markets and fills in trades; it never signs | Same rule as Heirloom: AI recommends, the program and the user decide |
| 1 Dec | pm-AMM program `GV1FMG…N16y`, not `8V872c…` | SDK 0.2.0's IDL and quickstart use it; it's the newest deploy |
| 1 Dec | Stay on Anchor 1.2.2; use switchboard-on-demand without its `anchor` feature (`solana-v3` + getrandom `custom`) | The `anchor` feature doesn't compile on Anchor 1.x; the plain build does |
| 1 Dec | Oracle gate postponed to midday Wed 2 Dec, not failed | Switchboard's Crossbar and devnet gateways are down (evidence in `spikes/oracle/quote-results.json`) |
| 1 Dec | Repo: github.com/TUMO-MOGAME/TumoOlo-SoL (public) | Tumo created it |
| 2 Dec | **Gate: keeper route** ("trusted fallback (admin key)") | Switchboard still DOWN at 10:08 UTC (DNS SERVFAIL, Crossbar refusing connections). settle_attested is already live and tested; the README and submission are updated. Retry Switchboard daily |
| 2 Dec | ElevenLabs: Tumo has a **Creator** account (~275 min/month) | Enough for the traction push; still cap sessions at ~3 min and rate-limit the token route |
| 2 Dec | Legal details deferred; placeholders stay | Tumo will fill them before launch |
| 1 Dec | YES/NO pills use black text | White on #0E9F6E/#E5484D fails WCAG AA (~3.3:1 and 3.9:1); black passes (~6.3:1 and 5.3:1) |

## Blockers
- Switchboard's off-chain servers have been unreachable since 1 Dec 16:20 UTC, which blocks spike 2 end to end. Retry tonight and Wed morning.
  The keeper-attested route is live as the fallback.
- ECTA/POPIA details: **deferred by Tumo (2 Dec)**. The `legal.*` placeholders stay until launch; fill them before any public post.
