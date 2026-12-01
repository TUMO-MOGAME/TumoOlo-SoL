use anchor_lang::prelude::*;
use solana_instructions_sysvar::{load_current_index_checked, load_instruction_at_checked};

use crate::{
    constants::*,
    error::NearcastError,
    events::MarketResolved,
    instructions::cpi_resolve,
    pm_amm::program::PmAmm,
    state::{attest_message, decide, Config, MarketRule, RuleStatus},
};

/// Keeper-attested settle ("trusted fallback (admin key)"). The attester signs the RAW reading with ed25519; the
/// transaction carries a native Ed25519 verify instruction immediately before this one, and this program checks
/// that it verified exactly our message under the configured key. The program, not the attester, decides the side.
#[derive(Accounts)]
pub struct SettleAttested<'info> {
    /// Anyone may submit a signed reading (normally the keeper).
    pub caller: Signer<'info>,

    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,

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

    /// CHECK: address-checked instructions sysvar.
    #[account(address = solana_instructions_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,

    pub pm_amm_program: Program<'info, PmAmm>,
}

fn read_u16(d: &[u8], at: usize) -> Result<u16> {
    let b = d.get(at..at + 2).ok_or(NearcastError::BadAttestation)?;
    Ok(u16::from_le_bytes([b[0], b[1]]))
}

/// Returns `(signer pubkey, signed message)` from the data of the Ed25519 verify instruction at `ix_index`. It must
/// hold exactly one signature whose signature, key and message all live inside that same instruction. Otherwise
/// the offsets could point at another instruction, showing us one message while the precompile verified another.
pub(crate) fn verified_by_ed25519(data: &[u8], ix_index: u16) -> Result<(Pubkey, Vec<u8>)> {
    // Header: num_signatures (u8), padding (u8); then one 14-byte offsets struct:
    // sig_off, sig_ix, pk_off, pk_ix, msg_off, msg_len, msg_ix (all u16 LE).
    require!(data.len() >= 16 && data[0] == 1, NearcastError::BadAttestation);
    let sig_ix = read_u16(data, 4)?;
    let pk_off = read_u16(data, 6)? as usize;
    let pk_ix = read_u16(data, 8)?;
    let msg_off = read_u16(data, 10)? as usize;
    let msg_len = read_u16(data, 12)? as usize;
    let msg_ix = read_u16(data, 14)?;
    for i in [sig_ix, pk_ix, msg_ix] {
        require!(i == u16::MAX || i == ix_index, NearcastError::BadAttestation);
    }
    let pk = data.get(pk_off..pk_off + 32).ok_or(NearcastError::BadAttestation)?;
    let msg = data.get(msg_off..msg_off + msg_len).ok_or(NearcastError::BadAttestation)?;
    let pk: [u8; 32] = pk.try_into().map_err(|_| NearcastError::BadAttestation)?;
    Ok((Pubkey::new_from_array(pk), msg.to_vec()))
}

pub fn handle_settle_attested(ctx: Context<SettleAttested>, value_e6: i64, observed_at: i64) -> Result<()> {
    let rule = &ctx.accounts.rule;
    require!(rule.status == RuleStatus::Open, NearcastError::AlreadyResolved);

    let now = Clock::get()?.unix_timestamp;
    require!(now >= rule.settle_after, NearcastError::TooEarly);
    let closes_at = rule
        .settle_after
        .checked_add(FALLBACK_DELAY_SECS)
        .ok_or(NearcastError::InvalidSettleWindow)?;
    require!(now < closes_at, NearcastError::SettleWindowClosed);
    // The reading must describe the finished period. (No `observed_at <= now` check: chain and keeper clocks drift.)
    require!(observed_at >= rule.settle_after, NearcastError::ReadingTooEarly);

    // The Ed25519 precompile instruction must sit immediately before this one. If it is present, the runtime has
    // already verified its signature (or failed the whole transaction); here we check WHAT it verified.
    let sysvar = ctx.accounts.instructions.to_account_info();
    let current = load_current_index_checked(&sysvar)?;
    require!(current > 0, NearcastError::MissingAttestation);
    let ed_index = current - 1;
    let ed_ix = load_instruction_at_checked(ed_index as usize, &sysvar)?;
    require_keys_eq!(ed_ix.program_id, ED25519_PROGRAM_ID, NearcastError::MissingAttestation);
    let (signer, msg) = verified_by_ed25519(&ed_ix.data, ed_index)?;
    require_keys_eq!(signer, ctx.accounts.config.attester, NearcastError::WrongAttester);
    require!(
        msg == attest_message(&rule.pm_market, &rule.feed_hash, value_e6, observed_at),
        NearcastError::AttestationMismatch
    );

    let yes_won = decide(value_e6 as i128 * 10_i128.pow(12), rule.threshold_e6, rule.comparison);
    cpi_resolve(
        ctx.accounts.authority.to_account_info(),
        ctx.accounts.pm_market.to_account_info(),
        ctx.bumps.authority,
        yes_won,
    )?;

    let rule = &mut ctx.accounts.rule;
    rule.status = RuleStatus::Settled;
    rule.settled_value_e6 = value_e6;
    rule.yes_won = yes_won;
    emit!(MarketResolved {
        pm_market: rule.pm_market,
        market_id: rule.market_id,
        yes_won,
        by_fallback: false,
        value_e6,
    });
    Ok(())
}
