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
    #[msg("Coordinates are out of range")]
    InvalidCoordinates,
    #[msg("settle_after must be at or after end_ts, and within the allowed gap")]
    InvalidSettleWindow,
    #[msg("Too early for this action")]
    TooEarly,
    #[msg("The market is already resolved")]
    AlreadyResolved,
}
