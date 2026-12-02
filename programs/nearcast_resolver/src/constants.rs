use anchor_lang::prelude::*;

/// Seed of the data-less, SOL-funded PDA that is every market's pm-AMM authority and payer.
pub const AUTHORITY_SEED: &[u8] = b"authority";
/// Seed of our per-market rule account: `["rule", pm_amm_market]`.
pub const RULE_SEED: &[u8] = b"rule";
/// pm-AMM's market PDA seed: `["market", market_id.to_le_bytes()]`.
pub const PM_MARKET_SEED: &[u8] = b"market";
/// Domain separator for market ids.
pub const MARKET_ID_DOMAIN: &[u8] = b"nearcast:market:v2";

/// Devnet mock USDC (mUSDC). The only collateral this program accepts.
/// pm-AMM mainnet shares the program id and holds real money, so the mint is pinned here.
pub const MUSDC_MINT: Pubkey = pubkey!("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

/// Metaplex Token Metadata program (pm-AMM creates YES/NO metadata through it).
pub const METAPLEX_PROGRAM_ID: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

/// Smallest seed deposit, in mUSDC base units (6 dp): 10 mUSDC.
pub const MIN_SEED_AMOUNT: u64 = 10_000_000;
/// Longest city label stored on-chain.
pub const MAX_CITY_LEN: usize = 32;

/// If no reading settles a market within this long after `settle_after`, anyone may resolve it to its fallback side.
pub const FALLBACK_DELAY_SECS: i64 = 3 * 24 * 60 * 60;
/// `settle_after` may be at most this long after trading ends (keeps rules sane).
pub const MAX_SETTLE_GAP_SECS: i64 = 7 * 24 * 60 * 60;
/// `end_ts` may be at most this far ahead of the chain clock when a market is created (SR-09; pm-AMM allows ~50 years).
pub const MAX_END_AHEAD_SECS: i64 = 30 * 24 * 60 * 60;
/// The earliest moment ANY local calendar day `D` can end, measured from `D` 00:00 UTC: in UTC+14 (the most eastern
/// offset) day `D` ends at `D+1` 00:00 local = `D` 10:00 UTC. So `settle_after >= D 00:00 UTC + 10 h` is the tightest
/// bound the program can enforce without knowing the timezone (SR-01b). The keeper enforces the exact local bound.
pub const EARLIEST_LOCAL_DAY_END_SECS: i64 = 24 * 60 * 60 - 14 * 60 * 60;
/// Dates outside this year range are rejected (keeps the calendar maths trivially in range).
pub const MIN_YEAR: u32 = 2000;
pub const MAX_YEAR: u32 = 2199;

/// Seed of the single `Config` account: `["config"]`.
pub const CONFIG_SEED: &[u8] = b"config";
/// Domain separator of the keeper attestation message (see `state::attest_message`).
pub const ATTEST_DOMAIN: &[u8] = b"nearcast:attest:v1";
/// Length of the attestation message: domain | pm_market | feed_hash | value_e6 | observed_at.
pub const ATTEST_MSG_LEN: usize = 18 + 32 + 32 + 8 + 8;
/// Native Ed25519 signature-verify precompile.
pub const ED25519_PROGRAM_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
