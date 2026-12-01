use anchor_lang::prelude::*;

/// Seed of the data-less, SOL-funded PDA that is every market's pm-AMM authority and payer.
pub const AUTHORITY_SEED: &[u8] = b"authority";
/// Seed of our per-market rule account: `["rule", pm_amm_market]`.
pub const RULE_SEED: &[u8] = b"rule";
/// pm-AMM's market PDA seed: `["market", market_id.to_le_bytes()]`.
pub const PM_MARKET_SEED: &[u8] = b"market";
/// Domain separator for market ids.
pub const MARKET_ID_DOMAIN: &[u8] = b"nearcast:market:v1";

/// Devnet mock USDC (mUSDC). The only collateral this program accepts.
/// pm-AMM mainnet shares the program id and holds real money, so the mint is pinned here.
pub const MUSDC_MINT: Pubkey = pubkey!("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

/// Metaplex Token Metadata program (pm-AMM creates YES/NO metadata through it).
pub const METAPLEX_PROGRAM_ID: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

/// Smallest seed deposit, in mUSDC base units (6 dp): 10 mUSDC.
pub const MIN_SEED_AMOUNT: u64 = 10_000_000;
/// Longest city label stored on-chain.
pub const MAX_CITY_LEN: usize = 32;
