# Nearcast keeper

Plans each day's markets from live forecasts and rates, opens them on **devnet** through the
`nearcast_resolver` program (`CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX`), and settles them from the pinned
source once the day is over. The program's authority PDA (`DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj`) becomes
each pm-AMM market's authority, so no person can resolve a market directly: only the program does, from a reading
(see [Settle](#settle)) or, if none arrives in time, to the side declared at creation.

Plain TypeScript run by Node 24 (type stripping): no build step.

## Run

```sh
pnpm install
pnpm test                                        # node:test, pure logic only (no network)

node src/plan.ts 2026-12-04 --focus              # print the plan (forecasts + rates), nothing on-chain
node src/open.ts 2026-12-04 --focus --dry-run    # what would be opened, and what is skipped
WALLET=/path/to/devnet-keypair.json node src/open.ts 2026-12-04 --focus [--limit N]

node src/settle.ts --dry-run                     # every open market: wait / would settle (with the reading) / would fall back
ATTESTER=/path/to/attester.json WALLET=/path/to/devnet-keypair.json node src/settle.ts [--market <pm-AMM market>]
```

- `--focus`: the 10 focus cities in `src/focus.ts` (about 29 markets a day). Without it, all 40 cities in `src/cities.ts`.
- `--limit N`: open at most N markets this run.
- `RPC_URL` (optional): your devnet RPC; defaults to `https://api.devnet.solana.com`. It is never printed.
- From Windows, the WSL dev wallet path is `//wsl.localhost/Ubuntu/home/tumo/nearcast-home/.config/solana/id.json`
  (forward slashes under Git Bash).

Each opened market is appended to `out/opened-<date>.json` (market id, pm-AMM market, rule account, name, signature).
These files are committed as public evidence of what was opened.

## What one market is

One transaction: `[ComputeBudget 1.4M CU, create_market]`. `create_market` checks the hashed market id, creates the
pm-AMM market by CPI with the PDA as authority and payer, seeds it with **10 mUSDC** (the program minimum) from the
wallet, and stores the settlement rule (`["rule", pm_market]`): city, coordinates, metric, comparison, threshold ×1e6,
date, `end_ts`, `settle_after`, pinned feed hash, fallback side.

**Cost: about 0.03 SOL + 10 mUSDC per market** (measured on 1 Dec: 58 markets used 1.77 SOL and 580 mUSDC).
Most SOL is pm-AMM rent paid by the authority PDA (~0.027); the wallet pays the rule, LP position and fees (~0.002).

## Safety checks

- **Devnet only.** Before anything is sent, the RPC's genesis hash must equal devnet's
  (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`); otherwise it refuses. pm-AMM mainnet uses the same program id with real money.
- **mUSDC only** (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`), pinned here and in the program. A test guards against the mainnet USDC mint.
- **Idempotent.** A market is skipped if its rule account already exists, or if `out/opened-<date>.json` already has a
  market for the same city, metric, comparison and date (thresholds move with the forecast, so a re-run would otherwise
  open a twin with a new id). A pm-AMM market at our id without our rule (squatted) is reported and skipped.
- **Too soon.** Plans whose `end_ts <= chain now + 330 s` are skipped (pm-AMM needs `end_ts > now + 300` by the chain clock).
- **Wallet floor.** Stops if the wallet would go below 3.2 SOL plus one top-up (the wallet is shared).
- **Authority PDA** is topped up with 0.5 SOL when below 0.2 SOL. **mUSDC**: the faucet is claimed when the wallet has
  under 50 mUSDC (1,000 per wallet per hour); stops if it still can't seed.
- **Pacing.** ≥ 1.1 s between sends; 429s and timeouts retry with backoff; stops after 3 failures in a row and prints the program logs.
- **Verified after each create:** pm-AMM market authority == our PDA, the vault holds ≥ 10 mUSDC, and every rule field equals the plan.

## Settle

Today markets settle through the keeper-attested route, labelled **"trusted fallback (admin key)"** everywhere it
is shown, because Switchboard (the oracle route) has been unreachable since 1 Dec. `settle.ts` lists every
`MarketRule` account (by discriminator and the current 198-byte size; older-layout accounts are skipped), and for
each **Open** rule:

| Chain time | What the keeper does |
|---|---|
| before `settle_after` | nothing; prints the time left and re-checks the rule's feed hash |
| `settle_after` ≤ now < `settle_after` + 3 days | reads the pinned source and sends `settle_attested` |
| ≥ `settle_after` + 3 days | sends `resolve_fallback` (permissionless): the side declared at creation, NO for all ours |

One settle is one transaction: `[ComputeBudget 400k CU, Ed25519 verify, settle_attested(value_e6, observed_at)]`. The
Ed25519 instruction must sit **immediately** before `settle_attested`. The attester signs exactly 98 bytes:
`"nearcast:attest:v1" | pm_market | feed_hash | value_e6 (i64 LE) | observed_at (i64 LE)`, where `value_e6` is the raw
reading × 1,000,000 (`Math.round`) and `observed_at = max(chain now, settle_after)`.

Before signing, the keeper:

1. **Rebuilds the feed from the rule itself** (city label → `CITIES` entry with matching coordinates, metric, date;
   FX uses the city's currency), recomputes its hash, and **refuses** unless it equals the pinned `feed_hash`. So the
   URL it reads is exactly the one the market pinned at creation.
2. Reads the number at the feed's pinned JSON path (`$.daily.<field>[0]` for Open-Meteo, `$[0].rate` for Frankfurter).
   `null` or missing means "no data yet" (the archive lags for recent days): it waits and tries next run. Anything that
   is not a finite number is rejected. Open-Meteo's row must be for the market's date; Frankfurter's `date` must be the
   market's date or the latest earlier publication (weekends; a weekday gap is accepted only a day after `settle_after`).
3. After sending, reads the rule back and checks: status Settled, `settled_value_e6` equals what it signed, `yes_won`
   equals its own copy of the program's `decide()` (AtLeast ⇒ value ≥ threshold, Below ⇒ value < threshold), and the
   pm-AMM market is resolved to that side.

Each result is appended to `out/settled-<market date>.json` (pm-AMM market, name, value, value_e6, yes_won, source URL
and JSON path, the source's date, observed_at, signature). Same pacing, 429 back-off and 3-strikes stop as `open.ts`.

**Keys.** `ATTESTER` is the attester keypair (`yGeh1t5cybNSSSSZsrX61xRXZW2GDSi2SUJaJL2WjxM`, kept in WSL at
`~/nearcast-home/keys/attester.json`, mode 600, never in the repo). It needs no SOL and only signs the reading; the
keeper refuses to run if it isn't `Config.attester` on-chain. `WALLET` pays the fee.

### What the keeper can and cannot do

- **Can:** submit a signed raw reading for an open market inside its 3-day window; trigger `resolve_fallback` after it.
- **Cannot:** choose a side (the program decides from the value); settle before `settle_after` or after the window;
  settle against a different source (the message binds the pinned `feed_hash`); settle a market twice; move anyone's
  funds; edit a rule. The fee payer can be anyone: the program only checks the attester's signature.
- **Trust:** whoever holds the attester key could sign a **false** reading for an open market, and the program cannot
  tell. That is why this route is labelled "trusted fallback (admin key)". Anyone can check a settlement: the source
  URL is public and `out/settled-*.json` records the value used. The admin can rotate the attester (`set_attester`).
  The oracle route (Switchboard, no single trusted key) replaces it when available.

### Scheduling

`.github-workflow-example.yml` is a **draft** showing `open.ts` daily and `settle.ts` hourly on GitHub Actions, with
the keys and RPC URL as repository secrets. It is not enabled; putting the attester key in GitHub secrets extends the
trust above to everyone who can run or edit the repo's workflows (see the comment in the file).

### Proof on devnet (2 Dec)

`src/proof-market.ts` opens one short-lived market for a past day whose archive value is already known, through the
same `create_market` path (only `end_ts = settle_after = chain now + 360 s` differ). On 2 Dec it was the **first
Nearcast market settled by rule**:

- Market "Will it rain in Nairobi on Sat 28 Nov? (settle proof)": pm-AMM `ChHh28qMEfCRczceiMe3SE6BdKEfoSXiHocq5LF131TG`,
  rule `GtrnQaXBRcZbwCNgRDuyrs3hXxWFmjoG2cBLuwDJycqi`. RainMm AtLeast 1.000000 mm, fallback NO, feed `82da2ce3…9999`.
- Create: `P342W8wVJNfWExBQxQDAdt9PcVZQMwmQmdGe5pproN6Sp2iTRHEQktu9NasXHYTNBFB88wQzLd7iwLpbVVjrdYr` (`out/opened-2026-11-28.json`).
- Settle: `5fPx53TjUYebyYWzhpTPkErzsdQ85Hkc4sMLBKsmnQhLnigZQBe3q9V2Q35BmFvpEgjR4ftBUwfWSGL8hYN1n5M7` (`out/settled-2026-11-28.json`).
  Open-Meteo archive read 3.00 mm, so the attester signed `value_e6 = 3000000`. Read back: rule Settled,
  `settled_value_e6 = 3000000`, `yes_won = true` (equal to the keeper's own `decide()`), pm-AMM market resolved YES
  (log "winning_side=Yes"). 21,521 CU in total, 8,959 of them in pm-AMM's `resolve_market`.
- Gotcha: pm-AMM stores `Market.winning_side` as a byte with **1 = YES, 2 = NO** (0 = unresolved), not the `Side`
  enum index. The first run assumed YES = 0 and reported its pm-AMM check as failed; fixed and re-verified read-only.

## Layout

| File | What |
|---|---|
| `src/cities.ts`, `src/focus.ts` | 40 launch cities; the 10 focus ids |
| `src/feeds.ts`, `src/sources.ts` | Pinned oracle jobs (feed hash); live forecast and rate fetches |
| `src/templates.ts`, `src/marketId.ts`, `src/time.ts` | Pure planning: thresholds, times, names, market id |
| `src/chain.ts` | Pure: PDAs, `create_market` bytes, too-soon filter, rule/market decoding |
| `src/day.ts` | Fetches inputs and plans one day |
| `src/plan.ts`, `src/open.ts` | CLIs (print the plan / open on devnet) |
| `src/settleLogic.ts` | Pure: attestation bytes, `decide()` mirror, pinned JSON path, feed rebuilt from a rule, settle window, instructions |
| `src/rpc.ts` | Devnet guard, retry/back-off, chain clock, key loading, paced send |
| `src/settle.ts`, `src/proof-market.ts` | CLIs (settle / fall back on devnet; open the settle-proof market) |
