use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::NearcastError,
    events::MarketResolved,
    instructions::cpi_resolve,
    pm_amm::program::PmAmm,
    state::{MarketRule, RuleStatus},
};

/// No reading arrived: once `settle_after + FALLBACK_DELAY_SECS` has passed, anyone may resolve the market to the
/// fallback side declared at creation. Nobody chooses the side here. Holders can also redeem YES+NO pairs at any time.
#[derive(Accounts)]
pub struct ResolveFallback<'info> {
    pub caller: Signer<'info>,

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

    /// CHECK: bound to `rule` by `has_one`; pm-AMM checks its owner and that our PDA is its authority.
    #[account(mut)]
    pub pm_market: UncheckedAccount<'info>,

    pub pm_amm_program: Program<'info, PmAmm>,
}

pub fn handle_resolve_fallback(ctx: Context<ResolveFallback>) -> Result<()> {
    let rule = &ctx.accounts.rule;
    require!(rule.status == RuleStatus::Open, NearcastError::AlreadyResolved);
    let now = Clock::get()?.unix_timestamp;
    let opens_at = rule
        .settle_after
        .checked_add(FALLBACK_DELAY_SECS)
        .ok_or(NearcastError::InvalidSettleWindow)?;
    require!(now >= opens_at, NearcastError::TooEarly);

    let yes_won = rule.fallback_yes;
    cpi_resolve(
        ctx.accounts.authority.to_account_info(),
        ctx.accounts.pm_market.to_account_info(),
        ctx.bumps.authority,
        yes_won,
    )?;

    let rule = &mut ctx.accounts.rule;
    rule.status = RuleStatus::FallbackResolved;
    rule.yes_won = yes_won;
    emit!(MarketResolved {
        pm_market: rule.pm_market,
        market_id: rule.market_id,
        yes_won,
        by_fallback: true,
        value_e2: 0,
    });
    Ok(())
}
