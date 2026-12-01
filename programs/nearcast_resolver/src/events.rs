use anchor_lang::prelude::*;

use crate::state::{Comparison, Metric};

/// Emitted when a market is created. The /stats page and keeper index these from the chain.
#[event]
pub struct MarketCreated {
    pub pm_market: Pubkey,
    pub market_id: u64,
    pub creator: Pubkey,
    pub metric: Metric,
    pub comparison: Comparison,
    pub threshold_e6: i64,
    pub date: u32,
    pub settle_after: i64,
    pub fallback_yes: bool,
}

/// Emitted when a market is resolved, by a reading or by the fallback. Never by a person choosing a side.
#[event]
pub struct MarketResolved {
    pub pm_market: Pubkey,
    pub market_id: u64,
    pub yes_won: bool,
    pub by_fallback: bool,
    pub value_e6: i64,
}
