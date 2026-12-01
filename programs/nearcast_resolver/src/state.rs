use anchor_lang::prelude::*;

use crate::constants::{ATTEST_DOMAIN, ATTEST_MSG_LEN, MARKET_ID_DOMAIN, MAX_CITY_LEN};

/// What a market measures. Thresholds and values are fixed-point ×1,000,000 (5 mm → 5_000_000, 0.7712 GBP → 771_200).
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
    /// Threshold ×1,000,000 (6 decimals, so FX on strong currencies still opens near 50/50).
    pub threshold_e6: i64,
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
    /// The reading that settled the market, ×1,000,000 (0 until settled).
    pub settled_value_e6: i64,
    pub yes_won: bool,
    pub bump: u8,
}

/// `market_id = first 8 bytes (LE) of sha256(domain | city | 0 | metric | comparison | threshold | date)`.
/// The id is fixed by the question, so the same question can't be created twice.
pub fn market_id(city: &str, metric: Metric, comparison: Comparison, threshold_e6: i64, date: u32) -> u64 {
    let h = solana_sha256_hasher::hashv(&[
        MARKET_ID_DOMAIN,
        city.as_bytes(),
        &[0u8],
        &[metric as u8, comparison as u8],
        &threshold_e6.to_le_bytes(),
        &date.to_le_bytes(),
    ]);
    let mut b = [0u8; 8];
    b.copy_from_slice(&h.to_bytes()[..8]);
    u64::from_le_bytes(b)
}

/// Decides the outcome from a reading. Pure integer maths; shared by every settle route.
/// `value_e18` is the reading with 18 decimals (Switchboard's scale); `threshold_e6` has 6.
pub fn decide(value_e18: i128, threshold_e6: i64, comparison: Comparison) -> bool {
    let threshold_e18 = (threshold_e6 as i128) * 10_i128.pow(12);
    match comparison {
        Comparison::AtLeast => value_e18 >= threshold_e18,
        Comparison::Below => value_e18 < threshold_e18,
    }
}

/// Converts an 18-decimal reading to ×1,000,000 for storage, rounding toward zero.
pub fn e18_to_e6(value_e18: i128) -> i64 {
    (value_e18 / 10_i128.pow(12)).clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

/// Program settings for the keeper-attested route ("trusted fallback (admin key)"). PDA `["config"]`.
#[account]
#[derive(InitSpace)]
pub struct Config {
    /// May rotate the attester. On devnet the first caller of `init_config` becomes admin.
    pub admin: Pubkey,
    /// The ed25519 key whose signed readings `settle_attested` accepts. It signs raw readings, never a side.
    pub attester: Pubkey,
    pub bump: u8,
}

/// The exact 98 bytes the attester signs:
/// `b"nearcast:attest:v1" | pm_market (32) | feed_hash (32) | value_e6 (i64 LE) | observed_at (i64 LE)`.
pub fn attest_message(pm_market: &Pubkey, feed_hash: &[u8; 32], value_e6: i64, observed_at: i64) -> Vec<u8> {
    let mut m = Vec::with_capacity(ATTEST_MSG_LEN);
    m.extend_from_slice(ATTEST_DOMAIN);
    m.extend_from_slice(pm_market.as_ref());
    m.extend_from_slice(feed_hash);
    m.extend_from_slice(&value_e6.to_le_bytes());
    m.extend_from_slice(&observed_at.to_le_bytes());
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attest_message_layout() {
        let pm = Pubkey::new_from_array([1u8; 32]);
        let m = attest_message(&pm, &[2u8; 32], -3_500_000, 1_800_000_000);
        assert_eq!(m.len(), ATTEST_MSG_LEN);
        assert_eq!(&m[..18], b"nearcast:attest:v1");
        assert_eq!(&m[18..50], &[1u8; 32]);
        assert_eq!(&m[50..82], &[2u8; 32]);
        assert_eq!(&m[82..90], &(-3_500_000i64).to_le_bytes());
        assert_eq!(&m[90..98], &1_800_000_000i64.to_le_bytes());
    }

    const E12: i128 = 10_i128.pow(12);
    const MM5: i64 = 5_000_000; // 5.000000

    #[test]
    fn at_least_is_inclusive_at_the_threshold() {
        assert!(decide(MM5 as i128 * E12, MM5, Comparison::AtLeast)); // exactly 5 mm → YES
        assert!(!decide(MM5 as i128 * E12 - 1, MM5, Comparison::AtLeast)); // a hair under → NO
        assert!(decide((MM5 + 1) as i128 * E12, MM5, Comparison::AtLeast));
    }

    #[test]
    fn below_is_strict_and_the_mirror_of_at_least() {
        let t = MM5 as i128 * E12;
        for v in [0, t - E12, t - 1, t, t + 1, t + E12] {
            assert_eq!(decide(v, MM5, Comparison::Below), !decide(v, MM5, Comparison::AtLeast));
        }
        assert!(!decide(t, MM5, Comparison::Below));
    }

    #[test]
    fn negative_temperatures_work() {
        // -3.5 °C vs threshold -2 °C
        assert!(decide(-3_500_000 * E12, -2_000_000, Comparison::Below));
        assert!(!decide(-3_500_000 * E12, -2_000_000, Comparison::AtLeast));
    }

    #[test]
    fn fx_on_strong_currencies_has_enough_precision() {
        // 0.7712 GBP per USD vs threshold 0.7712 / 0.7713
        let v = 771_200 * E12;
        assert!(decide(v, 771_200, Comparison::AtLeast));
        assert!(!decide(v, 771_300, Comparison::AtLeast));
    }

    #[test]
    fn e18_to_e6_truncates() {
        assert_eq!(e18_to_e6(3 * 10_i128.pow(18)), 3_000_000); // 3 mm
        assert_eq!(e18_to_e6(3 * 10_i128.pow(18) + E12 - 1), 3_000_000);
        assert_eq!(e18_to_e6(-3_500_000 * E12), -3_500_000);
    }

    /// Same vectors as keeper/tests/keeper.test.ts: the keeper (JS) and the program must hash identically.
    #[test]
    fn market_id_cross_language_vectors() {
        assert_eq!(market_id("Nairobi", Metric::RainMm, Comparison::AtLeast, 500, 20261204), 6129400785351298637);
        assert_eq!(market_id("São Paulo", Metric::TempMaxC, Comparison::AtLeast, -350, 20261204), 13664933933745424114);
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
