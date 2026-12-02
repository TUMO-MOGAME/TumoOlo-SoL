# Nearcast

Prediction markets about the place you live. Will it rain in Nairobi on Friday? Will 1 USD buy more than
1,650 NGN at Friday noon? Nearcast shows markets for your own city, lets you take a small position in a few
taps, and settles each market by a rule stored on-chain, not by a person's say-so. Every market is a
[PREDICT pm-AMM](https://github.com/sparkfun-labs/pm-amm) market. You can also ask a voice agent about any market,
in your own language. **Devnet and test money only.**

Built for the Solana "Perps & Prediction Markets" hackathon (Dec 2026).

## How it works

1. **Our program creates the market.** The `nearcast_resolver` Anchor program creates each pm-AMM market by CPI
   and seeds it in the same instruction. The pm-AMM `authority` is our program's PDA (`["authority"]`), so no
   person holds the key that resolves the market.
2. **The rule is on-chain.** Each market has a `MarketRule` account: city and coordinates, metric (rain, max/min
   temperature, local currency per USD), comparison, threshold (×10⁶), date, `end_ts`, `settle_after`, the
   pinned data-feed hash and a **fallback side declared up front**. The market id is a hash of the question,
   so the same question can't be opened twice.
3. **It resolves only by rule.** Two routes, both permissionless and both signed by the PDA through one shared
   `cpi_resolve`:
   - **settle** from a data reading: the program checks the reading and decides the side with `decide()`
     (pure integer maths). See [Oracle route status](#oracle-route-status) for which source of readings ships.
   - **fallback**: if no reading arrives by `settle_after + 3 days`, anyone can call `resolve_fallback` and the
     market resolves to its declared side. YES+NO pairs can always be redeemed for 1 mUSDC.

   There is no instruction that lets a person pick the winner, and pm-AMM's own `resolve_market` rejects
   anyone but our PDA.
4. **Fees.** Our PDA is the market creator on pm-AMM, so it receives the creator share of swap fees.

## Architecture

```mermaid
flowchart LR
  user([User + own wallet]) -->|signs trades| app[Next.js app]
  agent[ElevenLabs voice agent] -->|client tools: find, explain, quote, prepare| app
  app -->|swap / claim| pmamm[pm-AMM program]
  keeper[Keeper - Node] -->|create_market, settle| resolver[nearcast_resolver]
  resolver -->|CPI, PDA signs: initialize_market, deposit, resolve_market| pmamm
  keeper -->|reads| data[(Open-Meteo, Frankfurter)]
```

| Part | Where | What |
|---|---|---|
| Program | `programs/nearcast_resolver` | Anchor 1.2.2. `create_market` (admin only), `settle_attested` (live), `resolve_fallback`; rule storage; events for /stats |
| Keeper | `keeper/` | 40 cities, pinned data feeds, market templates, a day planner (`pnpm plan <date>`) |
| App | `app/` | Next 16, React 19, Tailwind 4, next-intl (8 locales). All copy in `app/src/content` |
| Voice agent | `docs/voice-agent.md` | Explains markets and fills the trade ticket. Never signs |

## Devnet addresses

| What | Address |
|---|---|
| Nearcast resolver program | `CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX` |
| Authority PDA (`["authority"]`) | `DY4x2ZX26Y1BP7aZ86wVfxw3fu3cGjKVkXvJHHM3Mymj` |
| pm-AMM program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| mUSDC mint (devnet test USDC) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |

## Build and test

The Solana toolchain (Rust, Agave CLI 3.1, Anchor 1.2.2, Surfpool) runs in WSL2 Ubuntu. The app and keeper
run on Windows or Linux with Node 24 and pnpm. The WSL scripts hard-code this repo's Windows path
(`/mnt/c/Users/tumom/Hackathons/nearcast`); change it if your checkout lives elsewhere.

**Program** (in WSL):

```bash
source scripts/wsl-env.sh       # throwaway Solana HOME (~/nearcast-home), devnet, optional private RPC from outside the repo
bash scripts/dump-fixtures.sh   # once: dumps pm-AMM, Metaplex and the mUSDC mint from devnet into tests/fixtures
source scripts/wsl-sync.sh      # mirrors the repo to ~/nearcast-build (fast native builds) and cds there
anchor build
cargo test                      # unit tests + LiteSVM tests against the real dumped pm-AMM program
anchor deploy --provider.cluster devnet
```

- Use `anchor deploy`, not `solana program deploy`: the plain CLI rejects our SBF v3 ELF. Larger builds need
  `solana program extend` first. The IDL upload step fails under WSL; clients read `idls/nearcast_resolver.json`.
- The LiteSVM tests load the program from `target/deploy`, so build before testing.

**Keeper:**

```bash
cd keeper && pnpm install
pnpm test                       # templates, feed ids, market-id parity with Rust, timezone maths
pnpm plan 2026-12-04            # dry run: lists the markets for a day, sends nothing
```

**App:**

```bash
cd app && pnpm install
pnpm test && pnpm typecheck && pnpm lint && pnpm build
pnpm dev
```

## Safety

- **Devnet only.** pm-AMM runs on mainnet under the same program ID with real USDC, so the code pins the
  devnet mUSDC mint. The program rejects any other mint, and repo-wide guard tests (in the Rust suite and
  the app suite) fail if the mainnet USDC mint appears anywhere in the repo.
- `node scripts/check-rpc.mjs` (with `RPC_URL` set) refuses any RPC whose genesis hash isn't devnet's. It never
  prints the URL, because the URL holds the API key.
- `scripts/wsl-env.sh` uses a throwaway Solana HOME, so no personal keypair is ever used.
- No personal data on-chain. A market stores a city and a rule. "Near me" runs in the browser, is rounded to
  the nearest listed city, and is never sent or stored.
- The voice agent explains and prepares trades. Only the user's wallet signs; only the program settles.
- **Security review (2 Dec 2026): see [docs/security-review.md](docs/security-review.md).** After the fixes,
  only the program's Config admin can create markets, so nobody can claim a question with their own rule or spend
  the authority PDA's SOL. A market's `settle_after` can't fall before its date can have ended anywhere (the
  program checks the timezone-free bound; the keeper checks the city's exact local midnight plus a margin before it
  signs), and `end_ts` is at most 30 days out. The keeper and the app only trust rules created by the admin
  (`app/src/lib/admin.ts`). The fee sponsor and the voice-token route accept same-origin browser requests only,
  pay each wallet once, and the sponsor stops at 40 payouts a day per server instance. Turnstile and a shared
  rate-limit store are still to come.

## Oracle route status

_Last checked: 2 Dec 2026, 10:08 UTC with `node scripts/check-switchboard.mjs` → **DOWN**._

- **Plan A, Switchboard On-Demand.** Each market pins the hash of an exact data job (URL + JSON path). `settle`
  verifies a Switchboard quote in the same transaction and requires its feed id to match. The crate builds
  with Anchor 1.2.2 (via its `solana-v3` feature). Switchboard's off-chain servers (Crossbar and the devnet
  oracle gateways) have been unreachable since 1 Dec 16:20 UTC, so this route is untested end to end.
- **Plan B, keeper-attested ("admin key").** If Switchboard is still down at midday Wed 2 Dec, this route
  ships: the keeper signs the **raw reading** from the public API, and the program checks the signature and
  decides the side itself with the stored rule. The keeper can't choose the outcome, only report the number,
  and anyone can compare that number with the public API. It is still a trusted key, and the UI and
  submission label it **"admin key"**. Moving to Switchboard stays the next step.

**Shipped route: Plan B, keeper-attested ("trusted fallback (admin key)")**, decided at the gate on 2 Dec 2026
10:08 UTC because Switchboard was still unreachable. `settle_attested` is live on devnet. The attester key is
`yGeh1t5cybNSSSSZsrX61xRXZW2GDSi2SUJaJL2WjxM` and the admin can rotate it. Every settled market shows the signed
value and the public source URL, so anyone can check it. Plan A stays the next step once Switchboard is back.

## Credits and licences

Licences checked on 1 Dec 2026 with `gh api repos/<owner>/<repo> --jq .license.spdx_id`.

| Project | Licence | What we used |
|---|---|---|
| [sparkfun-labs/pm-amm](https://github.com/sparkfun-labs/pm-amm) | MIT | The AMM itself (CPI via its IDL). The devnet quickstart, adapted into `spikes/pm-amm-quickstart/flow.cjs` (code, credited in the file); quoting by simulating the swap (idea from its `use-swap-quote.ts`) |
| [gabchess/worldcup-pari-market](https://github.com/gabchess/worldcup-pari-market) | MIT | The pattern of LiteSVM tests against a dumped copy of the real external program (idea; our tests are our own) |
| [switchboard-xyz/sb-on-demand-examples](https://github.com/switchboard-xyz/sb-on-demand-examples) | **none stated** | Ideas only: pin the job hash and require the quote's feed id to match. No code copied |
| [Hedgehog-Markets/hedgehog-escrow](https://github.com/Hedgehog-Markets/hedgehog-escrow) | MIT | Idea: a resolver program whose PDA resolves a market program by CPI |
| [Polymarket/uma-ctf-adapter](https://github.com/Polymarket/uma-ctf-adapter) | MIT | Ideas: dispute windows and safe fallbacks |
| [RedDuckTeam/solana-prediction-market](https://github.com/RedDuckTeam/solana-prediction-market) | MIT | Ideas: approved data sources, limits on readings |
| [manifoldmarkets/manifold](https://github.com/manifoldmarkets/manifold) | MIT | Design and UX ideas |

Libraries are used as dependencies under their own licences (Anchor, LiteSVM, `switchboard-on-demand`,
`@switchboard-xyz/common`, Next.js, next-intl, Tailwind).

**Data and services**
- Weather: [Open-Meteo](https://open-meteo.com/) — data under **CC BY 4.0**; attribution required (shown in the app footer).
- Exchange rates: [Frankfurter](https://frankfurter.dev/) (central-bank reference rates; the software is MIT).
- City coordinates and timezones cross-checked against [GeoNames](https://www.geonames.org/) (CC BY 4.0).
- Font: [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk) (SIL Open Font License 1.1), self-hosted.
- RPC: [OrbitFlare](https://orbitflare.com/).

## Licence

[MIT](LICENSE)
