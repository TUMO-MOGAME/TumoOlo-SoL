//! Nearcast resolver.
//!
//! Creates PREDICT pm-AMM markets by CPI with a data-less, SOL-funded PDA (`["authority"]`) as the
//! market authority and payer, so no person holds the key that decides a market. Market ids are a
//! hash of the question, and the market is created and seeded in one instruction.
//!
//! Markets resolve only by rule: from a reading (settle, oracle or keeper route, next) or, if no reading
//! arrives in time, to the fallback side declared at creation. No person ever chooses the winning side.

pub mod constants;
pub mod error;
pub mod events;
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

    pub fn resolve_fallback(ctx: Context<ResolveFallback>) -> Result<()> {
        instructions::resolve_fallback::handle_resolve_fallback(ctx)
    }
}
