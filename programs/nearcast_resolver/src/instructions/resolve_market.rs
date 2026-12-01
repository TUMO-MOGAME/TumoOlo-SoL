use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::NearcastError,
    pm_amm::{self, program::PmAmm, types::Side},
    state::MarketRule,
};

/// Spike-only resolution: the market creator chooses the side after `end_ts`, and our PDA signs the
/// pm-AMM `resolve_market` CPI. Spike 2 replaces the creator check with a verified oracle quote.
#[derive(Accounts)]
pub struct ResolveMarket<'info> {
    pub resolver: Signer<'info>,

    /// CHECK: data-less PDA; only signs the CPI.
    #[account(seeds = [AUTHORITY_SEED], bump)]
    pub authority: SystemAccount<'info>,

    #[account(
        mut,
        seeds = [RULE_SEED, pm_market.key().as_ref()],
        bump = rule.bump,
        has_one = pm_market,
    )]
    pub rule: Box<Account<'info, MarketRule>>,

    /// CHECK: bound to `rule` by `has_one`; pm-AMM checks it's owned and its authority is our PDA.
    #[account(mut)]
    pub pm_market: UncheckedAccount<'info>,

    pub pm_amm_program: Program<'info, PmAmm>,
}

pub fn handle_resolve_market(ctx: Context<ResolveMarket>, yes_wins: bool) -> Result<()> {
    let rule = &ctx.accounts.rule;
    require!(!rule.resolved, NearcastError::AlreadyResolved);
    require_keys_eq!(ctx.accounts.resolver.key(), rule.creator, NearcastError::NotCreator);
    let now = Clock::get()?.unix_timestamp;
    require!(now >= rule.end_ts, NearcastError::TooEarly);

    let bump = ctx.bumps.authority;
    let signer_seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[bump]]];
    pm_amm::cpi::resolve_market(
        CpiContext::new_with_signer(
            pm_amm::ID,
            pm_amm::cpi::accounts::ResolveMarket {
                signer: ctx.accounts.authority.to_account_info(),
                market: ctx.accounts.pm_market.to_account_info(),
            },
            signer_seeds,
        ),
        if yes_wins { Side::Yes } else { Side::No },
    )?;

    ctx.accounts.rule.resolved = true;
    Ok(())
}
