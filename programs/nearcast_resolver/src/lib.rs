//! Nearcast resolver.
//!
//! Creates PREDICT pm-AMM markets by CPI with a data-less, SOL-funded PDA (`["authority"]`) as the
//! market authority and payer, so no person holds the key that decides a market. Market ids are a
//! hash of the question, and the market is created and seeded in one instruction.
//!
//! Markets resolve only by rule: from a reading or, if no reading arrives in time, to the fallback side
//! declared at creation. No person ever chooses the winning side. Today the reading comes from
//! `settle_attested`, a keeper-signed raw value ("trusted fallback (admin key)"); the Switchboard
//! oracle route is the next step.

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

    /// Admin only (`config.admin`): creates and seeds one market and stores its rule.
    pub fn create_market(ctx: Context<CreateMarket>, args: CreateMarketArgs) -> Result<()> {
        instructions::create_market::handle_create_market(ctx, args)
    }

    pub fn resolve_fallback(ctx: Context<ResolveFallback>) -> Result<()> {
        instructions::resolve_fallback::handle_resolve_fallback(ctx)
    }

    /// One-time setup. The first caller becomes admin (devnet only): the admin creates markets and rotates the attester.
    pub fn init_config(ctx: Context<InitConfig>, attester: Pubkey) -> Result<()> {
        instructions::config::handle_init_config(ctx, attester)
    }

    /// Admin rotates the attester key.
    pub fn set_attester(ctx: Context<SetAttester>, attester: Pubkey) -> Result<()> {
        instructions::config::handle_set_attester(ctx, attester)
    }

    /// Settles from a keeper-signed raw reading ("trusted fallback (admin key)"). The program decides the side.
    pub fn settle_attested(ctx: Context<SettleAttested>, value_e6: i64, observed_at: i64) -> Result<()> {
        instructions::settle_attested::handle_settle_attested(ctx, value_e6, observed_at)
    }
}
