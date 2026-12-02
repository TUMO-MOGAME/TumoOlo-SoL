use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    constants::*,
    error::NearcastError,
    events::MarketCreated,
    pm_amm::{self, program::PmAmm},
    state::{date_start_utc, market_id, Comparison, Config, MarketRule, Metric, RuleStatus},
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateMarketArgs {
    pub city: String,
    pub lat_e2: i32,
    pub lon_e2: i32,
    pub metric: Metric,
    pub comparison: Comparison,
    pub threshold_e6: i64,
    pub date: u32,
    pub end_ts: i64,
    pub settle_after: i64,
    pub feed_hash: [u8; 32],
    pub fallback_yes: bool,
    pub name: String,
    pub initial_price_bps: u16,
    pub seed_amount: u64,
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    /// Program settings. Only `config.admin` may create markets (SR-01: nobody else can claim a canonical question
    /// with their own rule; SR-02: nobody else can spend the authority PDA's SOL on pm-AMM rent).
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        constraint = config.admin == creator.key() @ NearcastError::NotAdmin,
    )]
    pub config: Box<Account<'info, Config>>,

    /// Data-less, SOL-funded PDA: the pm-AMM market authority and rent payer.
    #[account(mut, seeds = [AUTHORITY_SEED], bump)]
    pub authority: SystemAccount<'info>,

    #[account(
        init,
        payer = creator,
        space = 8 + MarketRule::INIT_SPACE,
        seeds = [RULE_SEED, pm_market.key().as_ref()],
        bump,
    )]
    pub rule: Box<Account<'info, MarketRule>>,

    /// CHECK: created by pm-AMM; its address is checked against the hashed market id.
    #[account(mut)]
    pub pm_market: UncheckedAccount<'info>,

    #[account(address = MUSDC_MINT @ NearcastError::WrongCollateral)]
    pub collateral_mint: Box<Account<'info, Mint>>,

    /// CHECK: pm-AMM PDA, validated by pm-AMM.
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: pm-AMM PDA, validated by pm-AMM.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: pm-AMM PDA, validated by pm-AMM.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: Metaplex metadata PDA, validated by Metaplex.
    #[account(mut)]
    pub yes_metadata: UncheckedAccount<'info>,
    /// CHECK: Metaplex metadata PDA, validated by Metaplex.
    #[account(mut)]
    pub no_metadata: UncheckedAccount<'info>,

    /// The creator's mUSDC, which seeds the pool.
    #[account(mut, token::mint = collateral_mint, token::authority = creator)]
    pub creator_collateral: Box<Account<'info, TokenAccount>>,
    /// CHECK: pm-AMM LP position PDA `["lp", market, creator]`, validated by pm-AMM.
    #[account(mut)]
    pub lp_position: UncheckedAccount<'info>,

    /// The authority's mUSDC account: receives pm-AMM's creator fee share, and swaps require it to exist.
    #[account(
        init_if_needed,
        payer = creator,
        associated_token::mint = collateral_mint,
        associated_token::authority = authority,
    )]
    pub authority_collateral: Box<Account<'info, TokenAccount>>,

    /// CHECK: address-checked Metaplex Token Metadata program.
    #[account(address = METAPLEX_PROGRAM_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,
    pub pm_amm_program: Program<'info, PmAmm>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub rent: Sysvar<'info, Rent>,
}

pub fn handle_create_market(ctx: Context<CreateMarket>, args: CreateMarketArgs) -> Result<()> {
    require!(
        !args.city.is_empty() && args.city.len() <= MAX_CITY_LEN,
        NearcastError::InvalidCity
    );
    require!(args.seed_amount >= MIN_SEED_AMOUNT, NearcastError::SeedTooSmall);
    require!(
        (-9000..=9000).contains(&args.lat_e2) && (-18000..=18000).contains(&args.lon_e2),
        NearcastError::InvalidCoordinates
    );
    require!(
        args.settle_after >= args.end_ts
            && args.settle_after - args.end_ts <= MAX_SETTLE_GAP_SECS,
        NearcastError::InvalidSettleWindow
    );
    // SR-01b: a reading may not settle before the measured local day can possibly have ended. Without a timezone the
    // tightest safe bound is the end of `date` in UTC+14 (`date` 10:00 UTC); the keeper enforces the exact local end.
    let day_start = date_start_utc(args.date).ok_or(NearcastError::InvalidDate)?;
    require!(
        args.settle_after >= day_start + EARLIEST_LOCAL_DAY_END_SECS,
        NearcastError::InvalidSettleWindow
    );
    // SR-09: no question can be parked for years (pm-AMM itself allows end_ts ~50 years out).
    let now = Clock::get()?.unix_timestamp;
    require!(args.end_ts <= now + MAX_END_AHEAD_SECS, NearcastError::EndTooFar);

    // The pm-AMM market PDA must be the one for the hashed question, so ids can't be picked freely.
    let id = market_id(&args.city, args.metric, args.comparison, args.threshold_e6, args.date);
    let (expected, _) =
        Pubkey::find_program_address(&[PM_MARKET_SEED, &id.to_le_bytes()], &pm_amm::ID);
    require_keys_eq!(expected, ctx.accounts.pm_market.key(), NearcastError::MarketIdMismatch);

    let a = &ctx.accounts;
    let bump = ctx.bumps.authority;
    let signer_seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[bump]]];

    // 1. Create the market, signed by our PDA (authority + payer).
    pm_amm::cpi::initialize_market(
        CpiContext::new_with_signer(
            pm_amm::ID,
            pm_amm::cpi::accounts::InitializeMarket {
                authority: a.authority.to_account_info(),
                market: a.pm_market.to_account_info(),
                collateral_mint: a.collateral_mint.to_account_info(),
                yes_mint: a.yes_mint.to_account_info(),
                no_mint: a.no_mint.to_account_info(),
                vault: a.vault.to_account_info(),
                yes_metadata: a.yes_metadata.to_account_info(),
                no_metadata: a.no_metadata.to_account_info(),
                token_metadata_program: a.token_metadata_program.to_account_info(),
                system_program: a.system_program.to_account_info(),
                token_program: a.token_program.to_account_info(),
                rent: a.rent.to_account_info(),
            },
            signer_seeds,
        ),
        id,
        args.end_ts,
        args.name.clone(),
        args.initial_price_bps,
    )?;

    // 2. Seed liquidity from the creator in the same instruction, so nobody trades an empty pool.
    pm_amm::cpi::deposit_liquidity(
        CpiContext::new(
            pm_amm::ID,
            pm_amm::cpi::accounts::DepositLiquidity {
                signer: a.creator.to_account_info(),
                market: a.pm_market.to_account_info(),
                collateral_mint: a.collateral_mint.to_account_info(),
                vault: a.vault.to_account_info(),
                user_collateral: a.creator_collateral.to_account_info(),
                lp_position: a.lp_position.to_account_info(),
                system_program: a.system_program.to_account_info(),
                token_program: a.token_program.to_account_info(),
            },
        ),
        args.seed_amount,
    )?;

    let rule = &mut ctx.accounts.rule;
    rule.pm_market = ctx.accounts.pm_market.key();
    rule.market_id = id;
    rule.creator = ctx.accounts.creator.key();
    rule.city = args.city;
    rule.lat_e2 = args.lat_e2;
    rule.lon_e2 = args.lon_e2;
    rule.metric = args.metric;
    rule.comparison = args.comparison;
    rule.threshold_e6 = args.threshold_e6;
    rule.date = args.date;
    rule.end_ts = args.end_ts;
    rule.settle_after = args.settle_after;
    rule.feed_hash = args.feed_hash;
    rule.fallback_yes = args.fallback_yes;
    rule.status = RuleStatus::Open;
    rule.settled_value_e6 = 0;
    rule.yes_won = false;
    rule.bump = ctx.bumps.rule;

    emit!(MarketCreated {
        pm_market: rule.pm_market,
        market_id: id,
        creator: rule.creator,
        metric: rule.metric,
        comparison: rule.comparison,
        threshold_e6: rule.threshold_e6,
        date: rule.date,
        settle_after: rule.settle_after,
        fallback_yes: rule.fallback_yes,
    });
    Ok(())
}
