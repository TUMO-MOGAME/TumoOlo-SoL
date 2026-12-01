use anchor_lang::prelude::*;

use crate::constants::{MARKET_ID_DOMAIN, MAX_CITY_LEN};

/// The settlement rule for one pm-AMM market. Holds no personal data: a city label and a rule.
#[account]
#[derive(InitSpace)]
pub struct MarketRule {
    pub pm_market: Pubkey,
    pub market_id: u64,
    pub creator: Pubkey,
    #[max_len(MAX_CITY_LEN)]
    pub city: String,
    pub metric: u8,
    pub threshold: i64,
    /// Local date as yyyymmdd.
    pub date: u32,
    pub end_ts: i64,
    pub resolved: bool,
    pub bump: u8,
}

/// `market_id = first 8 bytes (LE) of sha256(domain | city | 0 | metric | threshold | date)`.
/// The id is fixed by the question, so the same question can't be created twice.
pub fn market_id(city: &str, metric: u8, threshold: i64, date: u32) -> u64 {
    let h = solana_sha256_hasher::hashv(&[
        MARKET_ID_DOMAIN,
        city.as_bytes(),
        &[0u8],
        &[metric],
        &threshold.to_le_bytes(),
        &date.to_le_bytes(),
    ]);
    let mut b = [0u8; 8];
    b.copy_from_slice(&h.to_bytes()[..8]);
    u64::from_le_bytes(b)
}
