use anchor_lang::prelude::*;

#[error_code]
pub enum NearcastError {
    #[msg("Collateral must be devnet mUSDC")]
    WrongCollateral,
    #[msg("The pm-AMM market account does not match the hashed market id")]
    MarketIdMismatch,
    #[msg("City label is empty or too long")]
    InvalidCity,
    #[msg("Seed deposit is below the minimum")]
    SeedTooSmall,
    #[msg("The market has not reached its end time")]
    TooEarly,
    #[msg("Only the market creator may resolve during the spike")]
    NotCreator,
    #[msg("The market is already resolved")]
    AlreadyResolved,
}
