//! Nearcast resolver.
//!
//! Creates PREDICT pm-AMM markets by CPI with a data-less, SOL-funded PDA (`["authority"]`) as the
//! market authority and payer, so no person holds the key that decides a market. Market ids are a
//! hash of the question, and the market is created and seeded in one instruction.
//!
//! Spike 1 scope: create + seed + resolve by CPI. The oracle check (Switchboard quote) replaces the
//! creator-gated `resolve_market` in spike 2.

pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_program!(pm_amm);

declare_id!("CCxdxnma6mLeYWMSDPdbqa4wnf97WgksUDfABvu9iVUX");

#[program]
pub mod nearcast_resolver {
    use super::*;

    pub fn create_market(ctx: Context<CreateMarket>, args: CreateMarketArgs) -> Result<()> {
        instructions::create_market::handle_create_market(ctx, args)
    }

    pub fn resolve_market(ctx: Context<ResolveMarket>, yes_wins: bool) -> Result<()> {
        instructions::resolve_market::handle_resolve_market(ctx, yes_wins)
    }
}
