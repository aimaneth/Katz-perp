use crate::constants::BPS_DIVISOR;
use crate::error::MathError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PropAmmQuote {
    pub exec_price: u64,
    pub total_spread_bps: u64,
    pub skew_bps: i64,
    pub conf_widening_bps: u64,
}

/// Oracle-anchored Proprietary AMM (Prop-AMM) quoter.
///
/// Combines:
/// 1. Base half-spread (`base_spread_bps`)
/// 2. Pyth Lazer / Hermes confidence-interval widening (`conf_mult_bps * oracle_conf / oracle_price`)
///    to protect makers from latency arbitrage during volatility spikes
/// 3. Quadratic inventory skew (`skew_k_bps * sign(q) * (q / max_q)^2`) so the AMM shades quotes
///    to pull net inventory back toward zero.
#[allow(clippy::too_many_arguments)]
pub fn quote_prop_amm(
    oracle_price: u64,
    oracle_conf: u64,
    net_inventory_base: i64,
    max_inventory_base: u64,
    base_spread_bps: u16,
    skew_k_bps: u16,
    conf_mult_bps: u16,
    is_buy: bool,
    size_base: u64,
) -> Result<PropAmmQuote, MathError> {
    if oracle_price == 0 || max_inventory_base == 0 || size_base == 0 {
        return Err(MathError::InvalidInput);
    }

    // 1. Confidence interval widening in bps:
    //    raw_conf_bps = (oracle_conf * 10_000) / oracle_price
    //    widening = (raw_conf_bps * conf_mult_bps) / 10_000
    let raw_conf_bps = ((oracle_conf as u128)
        .checked_mul(BPS_DIVISOR)
        .ok_or(MathError::Overflow)?)
        / (oracle_price as u128);
    let conf_widening = (raw_conf_bps * (conf_mult_bps as u128)) / BPS_DIVISOR;

    // 2. Post-trade average inventory for impact skew (midpoint between pre & post inventory).
    let signed_trade = if is_buy {
        // Trader buys from AMM -> AMM sells -> AMM inventory decreases
        -(size_base as i128)
    } else {
        // Trader sells to AMM -> AMM buys -> AMM inventory increases
        size_base as i128
    };
    let mid_inventory = (net_inventory_base as i128) + (signed_trade / 2);
    let max_inv = max_inventory_base as i128;

    // Utilization in bps capped at 20_000 (200%) for bounded tail math.
    let util_abs_bps = ((mid_inventory.unsigned_abs() * BPS_DIVISOR) / (max_inv as u128)).min(20_000);
    // Quadratic skew magnitude: skew_k_bps * (util^2) / 10_000^2
    let skew_mag = ((skew_k_bps as u128) * util_abs_bps * util_abs_bps) / (BPS_DIVISOR * BPS_DIVISOR);
    // If AMM is long (mid_inventory > 0), AMM shades BOTH bid & ask DOWN (-skew) to attract buyers & repel sellers.
    let skew_bps: i128 = if mid_inventory > 0 {
        -(skew_mag as i128)
    } else if mid_inventory < 0 {
        skew_mag as i128
    } else {
        0
    };

    let half_spread_bps = (base_spread_bps as i128) + (conf_widening as i128);
    let signed_offset_bps = if is_buy {
        half_spread_bps + skew_bps
    } else {
        -half_spread_bps + skew_bps
    };

    // Never allow AMM buy quote >= AMM sell quote crossing past oracle in same direction when flat;
    // clamp total price adjustment to [-5000 bps, +5000 bps] and >= 1 micro-USD.
    let clamped_offset_bps = signed_offset_bps.clamp(-5_000, 5_000);
    let factor_bps = (BPS_DIVISOR as i128) + clamped_offset_bps;
    let exec_price_u128 = ((oracle_price as i128) * factor_bps) / (BPS_DIVISOR as i128);
    let exec_price = exec_price_u128.max(1).min(u64::MAX as i128) as u64;

    Ok(PropAmmQuote {
        exec_price,
        total_spread_bps: (half_spread_bps.unsigned_abs() * 2) as u64,
        skew_bps: skew_bps as i64,
        conf_widening_bps: conf_widening as u64,
    })
}
