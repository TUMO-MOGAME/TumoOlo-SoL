# Nearcast security review (2 Dec 2026)

Scope: `programs/nearcast_resolver/**` (devnet `CCxdxnma…iVUX`, CPI into pm-AMM `GV1FMG…N16y`), `keeper/src/**`,
`app/src/app/api/**` and `app/src/lib/sponsor/**`. Adversarial review. **Fixes applied on branch `agent/sec-fix`
(2 Dec 2026), merged and deployed to devnet and Vercel on 2 Dec ~13:00 UTC** (program upgrade `2b4CRTgq…Zfvo`, slot 528664805): see "Status after fixes" below and the deploy notes at the end.

Reproductions (test names carry the finding id). They were written to pass while each issue was present; after the
fixes they are flipped and now **assert that the attack fails** (SR-03 and SR-07 stay as documentation):

- `programs/nearcast_resolver/tests/test_security_review.rs` (LiteSVM, real pm-AMM + Metaplex `.so` from devnet)
- `keeper/tests/security-review.test.ts` (node:test)
- `app/tests/security-review.test.mjs` (node:test)

Classification: **CONFIRMED** = a test demonstrates it; **PLAUSIBLE** = reasoned, not demonstrated end to end;
**NOT AN ISSUE** = checked and safe.

## Summary

| Id | Severity | Finding | Status | Status after fixes |
|---|---|---|---|---|
| SR-01 | **High** | Anyone can front-run `create_market` and own the canonical question with their own `end_ts`, `settle_after`, `feed_hash` and fallback side | CONFIRMED | **FIXED**: `create_market` takes the Config PDA (seeds + bump checked) and requires `creator == config.admin` (`NotAdmin`). Keeper `open.ts` classifies any pre-existing rule (HIJACKED? / MISMATCH, run fails); keeper `settle.ts` and the app only use rules created by the admin (`app/src/lib/admin.ts`) |
| SR-01b | **High** | …and with the honest feed hash but a mid-day `settle_after`, the keeper attests a partial/forecast reading | CONFIRMED | **FIXED** (two layers): the program requires a valid `date` and `settle_after ≥ date 00:00 UTC + 10 h` (the earliest end of any local day, UTC+14); the keeper refuses to sign before the exact local midnight + 8 h (weather) or the next 00:00 UTC (FX) |
| SR-02 | Medium | Anyone can spend the authority PDA's SOL (it pays pm-AMM rent for every `create_market`) | CONFIRMED | **FIXED** by SR-01 (only the admin can create) |
| SR-04 | Medium | Sponsor/token "same-origin only" check passes when `Sec-Fetch-Site` is absent | CONFIRMED | **FIXED**: the header must be present and `same-origin`, else 403. This stops browser CSRF only; scripts can send it (hence SR-06) |
| SR-06 | Medium | Sponsor drain: fresh wallets are free; limits are per-instance memory | CONFIRMED (logic) | **MITIGATED**: a per-instance cap of 40 payouts per UTC day (logged when hit) on top of 3/IP/hour and the 0.05 SOL floor. The real fix (Turnstile + a shared Upstash store) needs keys that aren't set up yet |
| SR-05 | Low | Sponsor "once per wallet" races | CONFIRMED | **FIXED**: the wallet is claimed before any network call and released on every refusal or failure |
| SR-03 | Low | Attestations have no nonce/expiry | CONFIRMED (mechanism) | **ACCEPTED** by design: the keeper signs one reading per market per run; settle is first-valid-reading-wins |
| SR-08 | Low | Attacker-controlled rule strings reach the UI and the voice agent's context | PLAUSIBLE | **MITIGATED** by SR-01: only the admin creates rules, and the app lists only admin rules |
| SR-09 | Low | No upper bound on `end_ts` | PLAUSIBLE | **FIXED**: `end_ts ≤ now + 30 days` (`EndTooFar`); with SR-01 only the admin can create anyway |
| SR-07 | Info | `clientIp` trusts the first `x-forwarded-for` entry | CONFIRMED (code) / not exploitable on Vercel | Unchanged (Vercel overwrites XFF) |
| SR-10 | Info | Trust dependencies | Informational | Unchanged; the admin key now also gates market creation |
| NA-1…NA-8 | — | Checked and safe | NOT AN ISSUE | — |
---

## SR-01 (High) — question hijack by front-running `create_market` — CONFIRMED

**What.** `create_market` is permissionless. The pm-AMM market address is derived from
`market_id = sha256(domain | city | 0 | metric | comparison | threshold | date)[..8]`, and the rule PDA from that
market. Everything else in the rule — `end_ts`, `settle_after`, `feed_hash`, `fallback_yes`, `lat/lon`, `name`,
`initial_price_bps` — is **not** in the hash and is taken from whoever calls first. The keeper's templates are fully
predictable (rain ≥ 1 mm, heat ≥ rounded forecast max, FX ≥ today's rate to 4 s.f.), so an attacker can compute
tomorrow's ids and create them first. The result is a market under **our** authority PDA with **our** rule
account, i.e. indistinguishable from a real Nearcast market to the program, the app (lists every rule) and the
keeper (`open.ts` sees the rule PDA exists and logs `exists`, without comparing fields; `settle.ts` processes
every rule regardless of `creator`).

status.md says "a squatted id is never adopted … only blocks the question (DoS); it never hijacks it". That holds
for a squat made **directly on pm-AMM**, not for one made **through our own `create_market`**.

**Impact.** The attacker picks the outcome or the timing:
- set a garbage `feed_hash` + `fallback_yes = true` → the keeper refuses (feed hash mismatch), nobody can attest,
  and after `settle_after + 3 d` anyone resolves to the attacker's side. The attacker knows the result in advance
  and buys that side cheaply from other traders.
- set `end_ts` days later than the honest close → trading stays open after the weather is known.
- the keeper's honest create for that question fails for the rest of time.

Devnet mUSDC has no value, so the money impact is nil today; the integrity impact on a "markets resolve by rule"
product is the core claim of the submission.

**Reproduction.** `sr01_front_run_create_hijacks_the_canonical_question`: attacker creates the keeper's exact
question with feed `0xEE…`, `fallback_yes = true`, `end_ts + 2 d`; keeper create fails ("already in use"); rule
`creator` = attacker, pm-AMM authority = our PDA; a real attestation over the real feed fails
`AttestationMismatch`; after the window `resolve_fallback` resolves **YES** (pm-AMM `winning_side = 1`).

**Fix (any one, first is simplest).**
1. Gate `create_market` on `config.admin` (or a `creators` allow-list in `Config`): add
   `#[account(seeds=[CONFIG_SEED], bump=config.bump, has_one = admin)]` + `admin: Signer` / `creator == config.admin`.
   This also fixes SR-02.
2. Or put **every** rule field in the hash (end_ts, settle_after, feed_hash, fallback_yes, lat/lon) so a different
   rule is a different market — this stops the hijack but not junk markets or SR-02.
3. Defence in depth in the keeper/app: only trust rules whose `creator` is the keeper wallet; in `open.ts`, when
   the rule exists, run `ruleMismatches` and shout `HIJACKED` instead of `exists`.

**Status after fixes: FIXED.** Program: `CreateMarket` gains `config` (account 2, seeds `["config"]`, bump checked,
`constraint config.admin == creator @ NotAdmin`). Tests: `sr01_front_run_create_hijacks_the_canonical_question` (the
front-run now fails with `NotAdmin`; the keeper's honest create works and settles), `non_admin_cannot_create_a_market`,
`admin_create_works_and_records_the_admin_as_creator`, `create_rejects_a_spoofed_config_account`,
`squatting_a_question_through_our_program_is_impossible`. Keeper: `open.ts` refuses a WALLET that isn't the admin and
classifies existing rules with `classifyExistingRule` (test `SR-01 open.ts flags a pre-existing rule…`); `settle.ts`
ignores rules whose creator isn't `Config.admin` (test `SR-01 keeper refuses to sign for a rule not created by the
Config admin`). App: `getMarkets` lists only rules whose creator is `NEARCAST_ADMIN` in `app/src/lib/admin.ts` (test
`SR-01 app lists only markets created by the Config admin`).

## SR-01b (High) — squatted rule with the honest feed but a mid-day `settle_after` — CONFIRMED

**What.** The program accepts any `settle_after ≥ end_ts` (≤ +7 d) and the keeper only re-derives the **feed**
(city, coordinates, metric, date → URL → hash). Neither checks `settle_after` against the measured date. A squatter
copies the honest feed hash and sets `end_ts = settle_after =` some time **during** the measured day. Open-Meteo's
archive (`models=ecmwf_ifs`) already returns a value for the current day: checked live 2 Dec 2026 11:45 UTC,
Nairobi `2026-12-02 precipitation_sum = 3.70` while the day was still running. `weatherDateOk` only checks the row
date, so the keeper attests that partial/forecast value; the program decides on it.

**Impact.** Market settles on a non-final number; the attacker can fetch the same URL before trading closes
(end_ts = settle_after) and trade knowing what the keeper will sign. The keeper happily spends fees and signs.

**Reproduction.** Program: `sr01b_squatted_market_with_honest_feed_but_mid_day_settle_after_is_settleable`
(settles at `settle_after == end_ts`). Keeper: `SR-01b keeper would attest a squatted rule…` (feed check passes,
window = `settle`, date check passes).

**Fix.** SR-01 fix 1 removes the attacker; additionally the keeper should refuse any rule whose `end_ts` /
`settle_after` differ from what the template computes for `(city, metric, date)` (it already has the template
code), and whose `creator` isn't the keeper.

**Status after fixes: FIXED.** Program: `date` is parsed with integer days-from-civil maths and validated (years
2000–2199, real month and day, leap years; `InvalidDate`), and `settle_after ≥ date 00:00 UTC + 10 h`. A local day `D`
in UTC+14 ends at `D+1 00:00` local = `D 10:00 UTC`, the earliest any local day can end, so this is the tightest bound
without timezones. It does not stop a mid-day `settle_after` in, say, Nairobi (where the day ends at 21:00 UTC), so the
keeper enforces the exact bound before signing: `minSettleAfter` = local midnight + 8 h (weather), the next 00:00 UTC
(FX). Tests: `sr01b_squatted_market_with_honest_feed_but_mid_day_settle_after_is_settleable`,
`rejects_settle_after_before_the_measured_day_can_have_ended`, `rejects_invalid_dates`, unit tests
`date_start_matches_known_unix_days`, `leap_years_and_month_ends`, `invalid_dates_are_rejected`; keeper
`SR-01b keeper would attest…` (now refuses) and `SR-01b FX: the keeper never signs a rate before the next 00:00 UTC`.

## SR-02 (Medium) — anyone can spend the authority PDA's SOL — CONFIRMED

**What.** In `create_market` the PDA is pm-AMM's `authority` **and payer** (market, YES/NO mints, vault, two
Metaplex metadata accounts). Any signer with 10 mUSDC (free from the faucet) can create any question (any city
label) and the PDA pays the rent. The rent is locked in pm-AMM accounts that never close.

**Impact.** The PDA (0.66 SOL on devnet at review time) can be emptied, which stops all market creation; the
keeper's `open.ts` then tops it up 0.5 SOL at a time from the dev wallet until the 3.2 SOL floor stops the run.
Junk markets also appear in the app's lists. Measured in LiteSVM: 5 junk markets cost the PDA 0.1958 SOL
(**0.039 SOL each**) and the attacker 0.0209 SOL (0.004 each) plus 10 mUSDC each — **~9.4× amplification**, so
~17 transactions empty today's 0.66 SOL PDA.

**Reproduction.** `sr02_anyone_can_spend_the_authority_pda_sol` (prints the two totals).

**Fix.** Gate creation (SR-01 fix 1), or make the creator pay: have the creator transfer the measured rent into the
PDA inside `create_market` before the CPI (`system_program::transfer(creator → authority, cost)`).

**Status after fixes: FIXED by SR-01.** `sr02_anyone_can_spend_the_authority_pda_sol` now asserts that 5 junk creates
fail with `NotAdmin` and the PDA's balance is unchanged.

## SR-04 (Medium) — `Sec-Fetch-Site` check is opt-in — CONFIRMED

**What.** `handleSponsorRequest` and `handleTokenRequest` reject only when the header is present and not
`same-origin`. Browsers send it; curl, scripts and server-side clients don't, so they pass.

**Impact.** The "same-origin only" protection does not apply to the realistic attacker (a script). For the token
route, every token is an ElevenLabs conversation (≤ 180 s, `max_duration_seconds` in the agent config) billed to
the Creator plan (~275 min/month ≈ 92 tokens): one IP at 5/min empties a month's quota in ~20 minutes, and
overage may be billed. (Route returns 503 until the ElevenLabs env vars are set.)

**Reproduction.** `SR-04 sponsor…` and `SR-04 token…` in `app/tests/security-review.test.mjs`.

**Fix.** Require `sec-fetch-site === "same-origin"` (reject when missing) — this blocks drive-by browsers, not
scripts. For real protection add Turnstile (planned in the launch standard) and a global store for limits
(Upstash/Vercel KV), plus a daily global cap on tokens and sponsor payouts.

**Status after fixes: FIXED (browser CSRF).** Both handlers now require `sec-fetch-site === "same-origin"`; a missing
header gets 403. Comments in `lib/sponsor/fund.ts`, `lib/agent/token.ts` and the token route say this stops cross-site
browser use only, because scripts can send the header. Tests: `SR-04 sponsor…`, `SR-04 token…` (now 403, with no
payout and no upstream call).

## SR-06 (Medium) — sponsor drain — CONFIRMED (logic)

**What.** Wallets cost nothing to generate, so "once per wallet" limits nothing. The `funded` set and the
limiter are in-memory per serverless instance; cold starts and parallel instances reset both. "Skip wallets with
≥ 0.003 SOL" is defeated by fresh wallets.

**Impact.** 100 requests from ~34 IPs drain the 1 SOL sponsor; the burner onboarding then returns
`sponsor_empty` for real users until someone tops it up. Devnet SOL only.

**Reproduction.** `SR-06 sponsor: fresh wallets from rotating IPs drain the sponsor…`.

**Fix.** Global daily cap (KV counter) and Turnstile on the fund call; optionally only fund wallets that already
hold faucet mUSDC.

**Status after fixes: MITIGATED.** `createDailyCap()` allows 40 payouts per UTC day per server instance and logs
`[sponsor] daily cap … reached`, on top of 3 wallets/IP/hour and the 0.05 SOL floor. The worst case is now 0.4 SOL per
instance per day. Turnstile on the fund call and a shared store (Upstash / Vercel KV) for the limits and the cap are
the real fix; they need keys that aren't set up yet. Test: `SR-06 sponsor…` (stops at the cap).

## SR-05 (Low) — sponsor double-pay race — CONFIRMED

`funded.add(wallet)` runs after three awaits (`genesisHash`, two `balance` calls), so concurrent requests for one
wallet all pass `funded.has`. The comment says the add happens "before sending, so a burst … pays out once"; it
does, but too late. Capped by the per-IP bucket (3 × 0.01 SOL). Fix: `funded.add(wallet)` immediately after the
`funded.has` check (delete on refusal paths). Test: `SR-05 …`.

**Status after fixes: FIXED.** `funded.add(wallet)` (and the daily-cap slot) happen right after the rate limit, before
any network call, and are handed back on every refusal or failure (`already_has_sol` keeps the wallet). Test:
`SR-05 …` (3 concurrent requests: one 200, two 409, one payout).

## SR-03 (Low) — attestation has no nonce / expiry — CONFIRMED (mechanism)

The signed message is `(pm_market, feed_hash, value, observed_at)`. Any validly signed message for an open market
settles it; there is no "latest wins" or expiry. Today the keeper signs once per run, but if a send fails after
broadcast (expired blockhash, RPC error) and a later run signs a revised value (Open-Meteo data revisions are
possible), both signatures exist and any observer submits the one it prefers. Test:
`sr03_any_previously_signed_reading_can_be_chosen_by_the_submitter`. Fix: keeper persists the first signed
attestation per market and re-sends that exact one; or bind a short validity (`observed_at` within N minutes of
`now`, now that the window logic exists).

**Status after fixes: ACCEPTED.** Settle is first-valid-reading-wins by design; the keeper signs one reading per market
per run and re-reads the rule's status first. The test stays as documentation.

## SR-08 (Low) — attacker strings in UI and agent context — PLAUSIBLE

With permissionless create, `rule.city` (≤ 32 bytes) and the pm-AMM `name` (64 bytes) are attacker-chosen.
`describe()` falls back to `rule.city` when the city isn't in `CITIES`, and that string goes into
`/api/agent/markets` questions the voice agent reads. React escapes it (no XSS); the agent can't sign. Impact is
prompt-injection-flavoured misinformation. Fix: SR-01 fix 1; show/hand to the agent only rules whose city is in
`CITIES` and whose creator is the keeper.

**Status after fixes: MITIGATED by SR-01.** Only the admin can create rules, and the app (and so the agent's market list)
shows only rules created by the admin.

## SR-09 (Low) — unbounded `end_ts` — PLAUSIBLE

`create_market` bounds `settle_after − end_ts` but not `end_ts` itself; a squatter can set it decades out (pm-AMM
only requires `> now + 300`), permanently occupying the question; with `settle_after` near `i64::MAX` the
`checked_add` in both resolve paths fails forever. Not tested on pm-AMM's maths. Fix: require
`end_ts ≤ now + 30 d` (or similar).

**Status after fixes: FIXED.** `create_market` requires `end_ts ≤ now + 30 days` (`EndTooFar`). Test:
`rejects_end_ts_more_than_30_days_out`.

## SR-07 (Info) — `clientIp` and `x-forwarded-for`

Takes the first XFF entry. Vercel's edge overwrites `X-Forwarded-For` with the real client IP, so not spoofable on
the current host; behind a proxy that appends it would be. Prefer `x-real-ip` / Vercel's `x-vercel-forwarded-for`.

## SR-10 (Info) — trust dependencies

- pm-AMM's upgrade authority (third party) can change `resolve_market` / market rules under us.
- Our program's upgrade authority = dev wallet; the single attester key decides every attested market (documented
  as "trusted fallback (admin key)"). `set_attester` has no timelock.
- `init_config` is first-caller-wins: **already initialised on devnet** (Config `4vn7dMU9…`: admin
  `CzQ8h5k…eTSZm`, attester `yGeh1t5…JWxM`, read 2 Dec), so not exploitable now; a redeploy at a new program id
  would reopen the race — gate it on the upgrade authority before mainnet.

## Checked and not an issue

- **NA-1 `decide()` / scaling overflow.** `|i64| × 10¹² ≤ 9.3·10³⁰ < i128::MAX (1.7·10³⁸)`; `e18_to_e6` clamps.
  Test `sr_na1_decide_handles_extreme_values_without_overflow` (including an on-chain settle at `i64::MIN`).
  `settle_after − end_ts` could overflow for absurd inputs, but `overflow-checks = true` makes that a failed tx.
- **NA-2 Ed25519 parsing.** Exactly one signature (`data[0] == 1`), all three instruction indexes must be
  `u16::MAX` or the Ed25519 ix's own index, slices are bounds-checked, the message is compared byte-for-byte to the
  98-byte expected message (length mismatch fails). The signature offset isn't checked by us but the precompile
  reads it from the same (self) instruction. Existing tests cover offset spoofing, two signatures, bad signature,
  missing/not-adjacent ix. Invoking `settle_attested` via CPI still uses the top-level index and still needs a valid
  attester signature over this market.
- **NA-3 Replay across markets/feeds/times.** Message binds `pm_market` and `feed_hash` (from the rule) and
  `observed_at`; status prevents a second settle. Front-running a keeper's own tx only submits the same result.
- **NA-4 Settle vs fallback race.** Windows are disjoint: settle `settle_after ≤ now < settle_after + 3 d`,
  fallback `now ≥ settle_after + 3 d`; both require `status == Open`; tests cover the exact boundaries.
- **NA-5 Account substitution.** `rule` is a PDA of `pm_market` with `has_one = pm_market`; `config` and
  `authority` are seed-checked; `pm_amm_program`, token, system, ATA programs are typed; Metaplex is
  address-checked; the CPI program id is the constant `pm_amm::ID`. In `create_market` the market address must
  equal the hashed PDA, and pm-AMM validates mints/vault/metadata/lp seeds (pm-AMM rejects wrong ones; the
  existing tests create real markets through it).
- **NA-6 PDA signer misuse.** The authority PDA signs only `initialize_market` and `resolve_market` on pm-AMM;
  no instruction transfers its lamports elsewhere (SR-02 is the only spend path).
- **NA-7 Keeper trusting chain data / signing for the wrong market.** The keeper rebuilds the feed from the rule
  and refuses on hash mismatch; the attestation binds that rule's `pm_market`, so a forged rule from a bad RPC
  only gets a true reading for its own (fake) market. Gap: timing/creator (SR-01b).
- **NA-8 SSRF / injection.** Server routes call fixed URLs (ElevenLabs token endpoint with an env agent id,
  `encodeURIComponent`-ed; the RPC URL from env). The keeper fetches only URLs rebuilt from `CITIES` and verified
  against the template URL. The wallet input is base58-validated before `new PublicKey`. Errors never echo the RPC
  URL or keys.

## Deploy notes for the fixes (not yet deployed)

- **Interface change.** `create_market` accounts are now: creator, **config**, authority, rule, pm_market,
  collateral_mint, yes_mint, no_mint, vault, yes_metadata, no_metadata, creator_collateral, lp_position,
  authority_collateral, token_metadata_program, pm_amm_program, system_program, token_program,
  associated_token_program, rent. Discriminators and the `MarketRule` (198 bytes) and `Config` layouts are unchanged,
  so existing markets keep settling. Errors `InvalidDate` (6015) and `EndTooFar` (6016) are appended.
- The keeper (`keeper/src/chain.ts`) and both IDL copies already use the new order, so deploy the program and update
  the keeper and app together. An old keeper's `create_market` fails after the upgrade.
- The devnet Config admin (`CzQ8h5k…eTSZm`) must be the WALLET that runs `open.ts`; it is today.
- Rules created by anyone other than the admin are hidden by the app and ignored by `settle.ts`.
- **Program size.** The new release build is 290,864 bytes; the devnet program data account holds 247,288 (read
  2 Dec). Extend it by at least 43,576 bytes before upgrading, e.g.
  `solana program extend CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX 50000` (~0.35 devnet SOL of rent).
