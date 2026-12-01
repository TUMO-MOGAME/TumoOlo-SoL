pub mod config;
pub mod create_market;
pub mod resolve_fallback;
pub mod settle_attested;

pub use config::*;
pub use create_market::*;
pub use resolve_fallback::*;
pub use settle_attested::*;

use anchor_lang::prelude::*;

use crate::{
    constants::AUTHORITY_SEED,
    pm_amm::{self, types::Side},
};

/// Resolves the pm-AMM market by CPI, signed by our authority PDA. The only way any market resolves.
pub(crate) fn cpi_resolve<'info>(
    authority: AccountInfo<'info>,
    pm_market: AccountInfo<'info>,
    authority_bump: u8,
    yes_won: bool,
) -> Result<()> {
    let signer_seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, &[authority_bump]]];
    pm_amm::cpi::resolve_market(
        CpiContext::new_with_signer(
            pm_amm::ID,
            pm_amm::cpi::accounts::ResolveMarket { signer: authority, market: pm_market },
            signer_seeds,
        ),
        if yes_won { Side::Yes } else { Side::No },
    )
}
