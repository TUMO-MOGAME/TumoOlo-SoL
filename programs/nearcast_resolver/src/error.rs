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
    #[msg("Only the config admin may do this")]
    NotAdmin,
    #[msg("The instruction before settle must be an Ed25519 signature check")]
    MissingAttestation,
    #[msg("The Ed25519 instruction is malformed or points outside itself")]
    BadAttestation,
    #[msg("The attestation is not signed by the configured attester")]
    WrongAttester,
    #[msg("The signed message does not match this market, feed, value or time")]
    AttestationMismatch,
    #[msg("The reading was observed before settle_after")]
    ReadingTooEarly,
    #[msg("The attested settle window has closed; only the fallback can resolve now")]
    SettleWindowClosed,
    #[msg("The date is not a valid yyyymmdd calendar date")]
    InvalidDate,
    #[msg("end_ts is too far in the future")]
    EndTooFar,
}
