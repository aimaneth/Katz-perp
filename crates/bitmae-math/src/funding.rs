use crate::constants::{
    BPS_DIVISOR, FUNDING_SCALE, MAX_FUNDING_RATE_BPS_PER_HOUR, SECONDS_PER_HOUR, SIZE_SCALE,
};
use crate::error::MathError;

/// Result of advancing cumulative funding indices by `dt_seconds`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FundingStep {
    pub hourly_rate_scaled: i128,
    pub delta_index: i128,
    pub new_cum_long: i128,
    pub new_cum_short: i128,
}

/// Computes the instantaneous clamped hourly funding rate in `FUNDING_SCALE` (`1e12`).
/// Positive rate means `mark_price > oracle_price` (longs pay shorts).
pub fn compute_clamped_funding_rate(mark_price: u64, oracle_price: u64) -> Result<i128, MathError> {
    if oracle_price == 0 {
        return Err(MathError::DivisionByZero);
    }
    let mark = mark_price as i128;
    let oracle = oracle_price as i128;
    let premium_num = (mark - oracle)
        .checked_mul(FUNDING_SCALE)
        .ok_or(MathError::Overflow)?;
    let raw_rate = premium_num / oracle;

    let max_rate = (MAX_FUNDING_RATE_BPS_PER_HOUR * FUNDING_SCALE) / (BPS_DIVISOR as i128);
    Ok(raw_rate.clamp(-max_rate, max_rate))
}

/// Advances the global cumulative funding accumulators in O(1) without requiring external crank bots.
///
/// Accumulator unit: `(accrued micro-USD per 1.0 base token) * FUNDING_SCALE`.
pub fn advance_cumulative_funding(
    cum_funding_long: i128,
    cum_funding_short: i128,
    mark_price: u64,
    oracle_price: u64,
    dt_seconds: i64,
) -> Result<FundingStep, MathError> {
    if dt_seconds < 0 {
        return Err(MathError::InvalidTimeDelta);
    }
    if oracle_price == 0 {
        return Err(MathError::DivisionByZero);
    }
    if dt_seconds == 0 {
        let rate = compute_clamped_funding_rate(mark_price, oracle_price)?;
        return Ok(FundingStep {
            hourly_rate_scaled: rate,
            delta_index: 0,
            new_cum_long: cum_funding_long,
            new_cum_short: cum_funding_short,
        });
    }

    let rate = compute_clamped_funding_rate(mark_price, oracle_price)?;
    let dt = dt_seconds as i128;
    let oracle = oracle_price as i128;

    // Split carefully so intermediate value stays bounded well inside i128:
    // delta_index = oracle * rate * dt / SECONDS_PER_HOUR
    let per_base_per_hour = oracle.checked_mul(rate).ok_or(MathError::Overflow)?;
    let per_base_dt = per_base_per_hour
        .checked_mul(dt)
        .ok_or(MathError::Overflow)?;
    let delta_index = per_base_dt / SECONDS_PER_HOUR;

    // Symmetric index update: when rate > 0, longs pay (`-delta`), shorts earn (`+delta`).
    // We store positive-sign index for longs to subtract when settling and shorts to add.
    let new_cum_long = cum_funding_long
        .checked_add(delta_index)
        .ok_or(MathError::Overflow)?;
    let new_cum_short = cum_funding_short
        .checked_add(delta_index)
        .ok_or(MathError::Overflow)?;

    Ok(FundingStep {
        hourly_rate_scaled: rate,
        delta_index,
        new_cum_long,
        new_cum_short,
    })
}

/// Settles accrued funding for a single position in O(1) using only account-local entry index
/// and the market's cumulative index.
///
/// Returns signed micro-USD PnL adjustment (`> 0` credit to trader, `< 0` debit from trader).
pub fn settle_position_funding(
    size_signed: i64,
    entry_cum_funding: i128,
    cum_funding_long: i128,
    cum_funding_short: i128,
) -> Result<i128, MathError> {
    if size_signed == 0 {
        return Ok(0);
    }
    let scale = (SIZE_SCALE as i128)
        .checked_mul(FUNDING_SCALE)
        .ok_or(MathError::Overflow)?;

    if size_signed > 0 {
        let diff = cum_funding_long
            .checked_sub(entry_cum_funding)
            .ok_or(MathError::Overflow)?;
        let size = size_signed as i128;
        // Divide before multiply if needed to prevent extreme synthetic overflows.
        if let Some(prod) = size.checked_mul(diff) {
            Ok(-(prod / scale))
        } else {
            let q = diff / scale;
            let r = diff % scale;
            let term1 = size.checked_mul(q).ok_or(MathError::Overflow)?;
            let term2 = size.checked_mul(r).ok_or(MathError::Overflow)? / scale;
            Ok(-(term1.checked_add(term2).ok_or(MathError::Overflow)?))
        }
    } else {
        let diff = cum_funding_short
            .checked_sub(entry_cum_funding)
            .ok_or(MathError::Overflow)?;
        let size_abs = (size_signed as i128).unsigned_abs() as i128;
        if let Some(prod) = size_abs.checked_mul(diff) {
            Ok(prod / scale)
        } else {
            let q = diff / scale;
            let r = diff % scale;
            let term1 = size_abs.checked_mul(q).ok_or(MathError::Overflow)?;
            let term2 = size_abs.checked_mul(r).ok_or(MathError::Overflow)? / scale;
            term1.checked_add(term2).ok_or(MathError::Overflow)
        }
    }
}
