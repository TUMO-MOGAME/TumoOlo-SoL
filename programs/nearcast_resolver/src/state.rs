use anchor_lang::prelude::*;

use crate::constants::{MARKET_ID_DOMAIN, MAX_CITY_LEN};

/// What a market measures. Thresholds and values are fixed-point ×100 (5 mm → 500, 28.5 °C → 2850).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Metric {
    /// Daily precipitation sum, mm (Open-Meteo `precipitation_sum`).
    RainMm,
    /// Daily maximum temperature, °C (Open-Meteo `temperature_2m_max`).
    TempMaxC,
    /// Daily minimum temperature, °C (Open-Meteo `temperature_2m_min`).
    TempMinC,
    /// Units of local currency per 1 USD (Frankfurter).
    FxPerUsd,
}

/// How the reading is compared with the threshold to decide YES.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Comparison {
    /// YES if value >= threshold.
    AtLeast,
    /// YES if value < threshold.
    Below,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum RuleStatus {
    Open,
    /// Settled from a reading (oracle or keeper route).
    Settled,
    /// No reading arrived in time; resolved to the pre-declared fallback side.
    FallbackResolved,
}

/// The settlement rule for one pm-AMM market. Fixed at creation; nothing can edit it afterwards.
/// Holds no personal data: a city label, its public coordinates, and a rule.
#[account]
#[derive(InitSpace)]
pub struct MarketRule {
    pub pm_market: Pubkey,
    pub market_id: u64,
    pub creator: Pubkey,
    #[max_len(MAX_CITY_LEN)]
    pub city: String,
    /// City coordinates ×100 (2 decimals, ~1 km): public place data, not a user's location.
    pub lat_e2: i32,
    pub lon_e2: i32,
    pub metric: Metric,
    pub comparison: Comparison,
    /// Threshold ×100.
    pub threshold_e2: i64,
    /// Local date as yyyymmdd.
    pub date: u32,
    /// Trading ends (pm-AMM `end_ts`).
    pub end_ts: i64,
    /// Earliest time a reading may settle the market (end of the local day plus a margin).
    pub settle_after: i64,
    /// Hash of the exact data job (Switchboard feed id), pinned so nobody can swap the source.
    pub feed_hash: [u8; 32],
    /// Side the market resolves to if no reading arrives by `settle_after + FALLBACK_DELAY`.
    pub fallback_yes: bool,
    pub status: RuleStatus,
    /// The reading that settled the market, ×100 (0 until settled).
    pub settled_value_e2: i64,
    pub yes_won: bool,
    pub bump: u8,
}

/// `market_id = first 8 bytes (LE) of sha256(domain | city | 0 | metric | comparison | threshold | date)`.
/// The id is fixed by the question, so the same question can't be created twice.
pub fn market_id(city: &str, metric: Metric, comparison: Comparison, threshold_e2: i64, date: u32) -> u64 {
    let h = solana_sha256_hasher::hashv(&[
        MARKET_ID_DOMAIN,
        city.as_bytes(),
        &[0u8],
        &[metric as u8, comparison as u8],
        &threshold_e2.to_le_bytes(),
        &date.to_le_bytes(),
    ]);
    let mut b = [0u8; 8];
    b.copy_from_slice(&h.to_bytes()[..8]);
    u64::from_le_bytes(b)
}

/// Decides the outcome from a reading. Pure integer maths; shared by every settle route.
/// `value_e18` is the reading with 18 decimals (Switchboard's scale); `threshold_e2` has 2.
pub fn decide(value_e18: i128, threshold_e2: i64, comparison: Comparison) -> bool {
    let threshold_e18 = (threshold_e2 as i128) * 10_i128.pow(16);
    match comparison {
        Comparison::AtLeast => value_e18 >= threshold_e18,
        Comparison::Below => value_e18 < threshold_e18,
    }
}

/// Converts an 18-decimal reading to ×100 for storage, rounding toward zero.
pub fn e18_to_e2(value_e18: i128) -> i64 {
    (value_e18 / 10_i128.pow(16)).clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    const E16: i128 = 10_i128.pow(16);

    #[test]
    fn at_least_is_inclusive_at_the_threshold() {
        assert!(decide(500 * E16, 500, Comparison::AtLeast)); // exactly 5.00 mm → YES
        assert!(!decide(500 * E16 - 1, 500, Comparison::AtLeast)); // a hair under → NO
        assert!(decide(501 * E16, 500, Comparison::AtLeast));
    }

    #[test]
    fn below_is_strict_and_the_mirror_of_at_least() {
        for v in [0, 499 * E16, 500 * E16 - 1, 500 * E16, 501 * E16] {
            assert_eq!(decide(v, 500, Comparison::Below), !decide(v, 500, Comparison::AtLeast));
        }
        assert!(!decide(500 * E16, 500, Comparison::Below));
    }

    #[test]
    fn negative_temperatures_work() {
        // -3.50 °C max temp vs threshold -2.00 °C
        assert!(decide(-350 * E16, -200, Comparison::Below));
        assert!(!decide(-350 * E16, -200, Comparison::AtLeast));
    }

    #[test]
    fn e18_to_e2_truncates() {
        assert_eq!(e18_to_e2(300 * E16), 300); // 3.00 mm
        assert_eq!(e18_to_e2(300 * E16 + E16 - 1), 300);
        assert_eq!(e18_to_e2(-350 * E16), -350);
    }

    #[test]
    fn market_id_depends_on_every_field() {
        let a = market_id("Nairobi", Metric::RainMm, Comparison::AtLeast, 500, 20261204);
        assert_eq!(a, market_id("Nairobi", Metric::RainMm, Comparison::AtLeast, 500, 20261204));
        assert_ne!(a, market_id("Nairobi", Metric::RainMm, Comparison::AtLeast, 500, 20261205));
        assert_ne!(a, market_id("Nairobi", Metric::TempMaxC, Comparison::AtLeast, 500, 20261204));
        assert_ne!(a, market_id("Nairobi", Metric::RainMm, Comparison::Below, 500, 20261204));
        assert_ne!(a, market_id("Nairobi", Metric::RainMm, Comparison::AtLeast, 501, 20261204));
        assert_ne!(a, market_id("Nairobl", Metric::RainMm, Comparison::AtLeast, 500, 20261204));
    }
}
