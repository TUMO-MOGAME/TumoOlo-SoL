# Nearcast keeper

Plans each day's markets from live forecasts and rates, and opens them on **devnet** through the
`nearcast_resolver` program (`CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX`). The program's authority PDA
(`DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj`) becomes each pm-AMM market's authority, so no person can resolve it.

Plain TypeScript run by Node 24 (type stripping): no build step.

## Run

```sh
pnpm install
pnpm test                                        # node:test, pure logic only (no network)

node src/plan.ts 2026-12-04 --focus              # print the plan (forecasts + rates), nothing on-chain
node src/open.ts 2026-12-04 --focus --dry-run    # what would be opened, and what is skipped
WALLET=/path/to/devnet-keypair.json node src/open.ts 2026-12-04 --focus [--limit N]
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

## Layout

| File | What |
|---|---|
| `src/cities.ts`, `src/focus.ts` | 40 launch cities; the 10 focus ids |
| `src/feeds.ts`, `src/sources.ts` | Pinned oracle jobs (feed hash); live forecast and rate fetches |
| `src/templates.ts`, `src/marketId.ts`, `src/time.ts` | Pure planning: thresholds, times, names, market id |
| `src/chain.ts` | Pure: PDAs, `create_market` bytes, too-soon filter, rule/market decoding |
| `src/day.ts` | Fetches inputs and plans one day |
| `src/plan.ts`, `src/open.ts` | CLIs (print the plan / open on devnet) |
