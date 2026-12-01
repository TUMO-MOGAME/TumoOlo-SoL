use anchor_lang::prelude::*;

use crate::{constants::CONFIG_SEED, error::NearcastError, state::Config};

/// Creates the single config. Whoever calls it first becomes admin: acceptable on devnet, where we call it
/// right after deploying. A mainnet version would gate this on the program's upgrade authority.
#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,

    pub system_program: Program<'info, System>,
}

pub fn handle_init_config(ctx: Context<InitConfig>, attester: Pubkey) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.admin = ctx.accounts.admin.key();
    c.attester = attester;
    c.bump = ctx.bumps.config;
    Ok(())
}

/// Rotates the attester key. Admin only.
#[derive(Accounts)]
pub struct SetAttester<'info> {
    pub admin: Signer<'info>,

    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ NearcastError::NotAdmin)]
    pub config: Account<'info, Config>,
}

pub fn handle_set_attester(ctx: Context<SetAttester>, attester: Pubkey) -> Result<()> {
    ctx.accounts.config.attester = attester;
    Ok(())
}
