use crate::constants::{BPS_DIVISOR, HAIRCUT_SCALE};
use crate::error::MathError;

/// Percolator-inspired Global Haircut Solvency Engine.
///
/// Instead of violent Auto-Deleveraging (ADL) that forcibly closes hedged winning positions during
/// extreme tail events, Bitmae treats net positive unrealized/warming PnL as a junior residual claim:
///
///   ResidualAvailable = max(0, VaultBalance - ProtectedPrincipal)
///   H = min(HAIRCUT_SCALE, floor(ResidualAvailable * HAIRCUT_SCALE / TotalPositivePnl))
///
/// This guarantees strict global conservation:
///   ProtectedPrincipal + sum_i floor(P_i * H / HAIRCUT_SCALE) <= VaultBalance
pub fn compute_haircut_ratio(
    vault_balance_usd: u128,
    protected_principal_usd: u128,
    total_positive_pnl_usd: u128,
) -> Result<u64, MathError> {
    if total_positive_pnl_usd == 0 {
        return Ok(HAIRCUT_SCALE);
    }
    let residual = vault_balance_usd.saturating_sub(protected_principal_usd);
    if residual == 0 {
        return Ok(0);
    }

    let scaled_residual = residual.saturating_mul(HAIRCUT_SCALE as u128);
    let ratio = scaled_residual / total_positive_pnl_usd;
    let clamped = ratio.min(HAIRCUT_SCALE as u128);
    Ok(clamped as u64)
}

/// Applies both junior PnL warmup vesting (`warmed_bps` in `[0, 10_000]`) and the global
/// haircut ratio `H` (`[0, HAIRCUT_SCALE]`).
pub fn effective_withdrawable_pnl(
    raw_positive_pnl_usd: u128,
    warmed_fraction_bps: u64,
    haircut_ratio: u64,
) -> Result<u128, MathError> {
    if raw_positive_pnl_usd == 0 || warmed_fraction_bps == 0 || haircut_ratio == 0 {
        return Ok(0);
    }
    let warmed_bps = warmed_fraction_bps.min(BPS_DIVISOR as u64) as u128;
    let haircut = haircut_ratio.min(HAIRCUT_SCALE) as u128;

    // Compute floor(raw * warmed_bps / 10_000) without overflowing u128.
    let warmed = mul_div_u128(raw_positive_pnl_usd, warmed_bps, BPS_DIVISOR)?;
    mul_div_u128(warmed, haircut, HAIRCUT_SCALE as u128)
}

/// Computes warmed fraction in bps based on elapsed slots since PnL generation.
pub fn compute_warmup_bps(elapsed_slots: u64, warmup_period_slots: u64) -> u64 {
    if warmup_period_slots == 0 || elapsed_slots >= warmup_period_slots {
        return BPS_DIVISOR as u64;
    }
    let num = (elapsed_slots as u128) * BPS_DIVISOR;
    (num / (warmup_period_slots as u128)) as u64
}

/// Exact overflow-safe floor(a * b / denom) for u128.
pub fn mul_div_u128(a: u128, b: u128, denom: u128) -> Result<u128, MathError> {
    if denom == 0 {
        return Err(MathError::DivisionByZero);
    }
    if a == 0 || b == 0 {
        return Ok(0);
    }
    if let Some(prod) = a.checked_mul(b) {
        return Ok(prod / denom);
    }
    // Split `a = q * denom + r` to prevent u128 overflow when `a * b > u128::MAX`.
    let q = a / denom;
    let r = a % denom;
    let t1 = q.checked_mul(b).ok_or(MathError::Overflow)?;
    let t2 = if let Some(rb) = r.checked_mul(b) {
        rb / denom
    } else {
        // Fallback symmetric split on `b`
        let bq = b / denom;
        let br = b % denom;
        let s1 = r.checked_mul(bq).ok_or(MathError::Overflow)?;
        let s2 = r.checked_mul(br).ok_or(MathError::Overflow)? / denom;
        s1.checked_add(s2).ok_or(MathError::Overflow)?
    };
    t1.checked_add(t2).ok_or(MathError::Overflow)
}
