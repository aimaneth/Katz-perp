use crate::constants::{
    BPS_DIVISOR, INSURANCE_PENALTY_BPS, KEEPER_BOUNTY_BPS, LIQUIDATION_TARGET_BUFFER_BPS,
    PRICE_SCALE, SIZE_SCALE, WEIGHT_JITOSOL_BPS, WEIGHT_SOL_BPS, WEIGHT_USDC_BPS,
};
use crate::error::MathError;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CollateralBalances {
    /// Micro-USDC (`1e6`, weight 100%)
    pub usdc: u64,
    /// Micro-SOL (`1e6` units of SOL for clean fixed-point parity, weight 85%)
    pub sol: u64,
    /// Micro-jitoSOL (`1e6` units of jitoSOL, weight 80%)
    pub jitosol: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CollateralPrices {
    /// Usually `PRICE_SCALE` (`1_000_000` = $1.00)
    pub usdc_price: u64,
    pub sol_price: u64,
    pub jitosol_price: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CollateralValuation {
    pub raw_usd: u128,
    pub weighted_usd: u128,
    pub usdc_usd: u128,
    pub sol_weighted_usd: u128,
    pub jitosol_weighted_usd: u128,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MarginHealth {
    pub equity_usd: i128,
    pub initial_margin_req_usd: u128,
    pub maintenance_margin_req_usd: u128,
    /// Margin ratio in bps (`10_000` = 100% of MMR; `< 10_000` means liquidatable).
    pub margin_ratio_bps: u64,
    pub is_initial_healthy: bool,
    pub is_liquidatable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PartialLiquidationPlan {
    pub close_size_base: u64,
    pub close_notional_usd: u128,
    pub keeper_bounty_usd: u128,
    pub insurance_fee_usd: u128,
    pub min_sol_conversion_base: u64,
    pub min_jitosol_conversion_base: u64,
}

/// Computes raw and risk-weighted collateral value in micro-USD (`1e6`).
pub fn evaluate_collateral(
    balances: CollateralBalances,
    prices: CollateralPrices,
) -> Result<CollateralValuation, MathError> {
    let usdc_raw = ((balances.usdc as u128)
        .checked_mul(prices.usdc_price as u128)
        .ok_or(MathError::Overflow)?)
        / (SIZE_SCALE as u128);
    let sol_raw = ((balances.sol as u128)
        .checked_mul(prices.sol_price as u128)
        .ok_or(MathError::Overflow)?)
        / (SIZE_SCALE as u128);
    let jito_raw = ((balances.jitosol as u128)
        .checked_mul(prices.jitosol_price as u128)
        .ok_or(MathError::Overflow)?)
        / (SIZE_SCALE as u128);

    let usdc_weighted = (usdc_raw * (WEIGHT_USDC_BPS as u128)) / BPS_DIVISOR;
    let sol_weighted = (sol_raw * (WEIGHT_SOL_BPS as u128)) / BPS_DIVISOR;
    let jito_weighted = (jito_raw * (WEIGHT_JITOSOL_BPS as u128)) / BPS_DIVISOR;

    let raw_usd = usdc_raw
        .checked_add(sol_raw)
        .and_then(|v| v.checked_add(jito_raw))
        .ok_or(MathError::Overflow)?;
    let weighted_usd = usdc_weighted
        .checked_add(sol_weighted)
        .and_then(|v| v.checked_add(jito_weighted))
        .ok_or(MathError::Overflow)?;

    Ok(CollateralValuation {
        raw_usd,
        weighted_usd,
        usdc_usd: usdc_raw,
        sol_weighted_usd: sol_weighted,
        jitosol_weighted_usd: jito_weighted,
    })
}

/// Computes signed unrealized PnL in micro-USD (`1e6`) for a perpetual position.
pub fn compute_position_pnl(
    size_signed: i64,
    entry_price: u64,
    mark_price: u64,
) -> Result<i128, MathError> {
    if size_signed == 0 {
        return Ok(0);
    }
    let delta_px = (mark_price as i128) - (entry_price as i128);
    let prod = (size_signed as i128)
        .checked_mul(delta_px)
        .ok_or(MathError::Overflow)?;
    Ok(prod / (SIZE_SCALE as i128))
}

/// Computes position notional in micro-USD (`1e6`).
pub fn compute_notional_usd(size_signed: i64, price: u64) -> Result<u128, MathError> {
    let abs_size = (size_signed as i128).unsigned_abs();
    let prod = abs_size
        .checked_mul(price as u128)
        .ok_or(MathError::Overflow)?;
    Ok(prod / (SIZE_SCALE as u128))
}

/// Evaluates initial margin and maintenance margin health for an account.
pub fn compute_margin_health(
    weighted_collateral_usd: u128,
    unrealized_pnl_usd: i128,
    total_notional_usd: u128,
    imr_bps: u16,
    mmr_bps: u16,
) -> Result<MarginHealth, MathError> {
    if mmr_bps == 0 || imr_bps < mmr_bps {
        return Err(MathError::InvalidInput);
    }
    let equity = (weighted_collateral_usd as i128)
        .checked_add(unrealized_pnl_usd)
        .ok_or(MathError::Overflow)?;
    let imr = (total_notional_usd
        .checked_mul(imr_bps as u128)
        .ok_or(MathError::Overflow)?)
        / BPS_DIVISOR;
    let mmr = (total_notional_usd
        .checked_mul(mmr_bps as u128)
        .ok_or(MathError::Overflow)?)
        / BPS_DIVISOR;

    let is_initial_healthy = equity >= (imr as i128);
    let is_liquidatable = total_notional_usd > 0 && equity < (mmr as i128);

    let margin_ratio_bps = if mmr == 0 {
        u64::MAX
    } else if equity <= 0 {
        0
    } else {
        let ratio = (equity as u128).saturating_mul(BPS_DIVISOR) / mmr;
        ratio.min(u64::MAX as u128) as u64
    };

    Ok(MarginHealth {
        equity_usd: equity,
        initial_margin_req_usd: imr,
        maintenance_margin_req_usd: mmr,
        margin_ratio_bps,
        is_initial_healthy,
        is_liquidatable,
    })
}

/// Estimates liquidation price for a single isolated or single-position cross account.
pub fn estimate_liquidation_price(
    size_signed: i64,
    entry_price: u64,
    collateral_usd: u128,
    mmr_bps: u16,
    close_fee_bps: u16,
) -> Result<u64, MathError> {
    if size_signed == 0 || entry_price == 0 {
        return Ok(0);
    }
    let abs_size = (size_signed as i128).unsigned_abs();
    let total_rate_bps = (mmr_bps as u128)
        .checked_add(close_fee_bps as u128)
        .ok_or(MathError::Overflow)?;
    if total_rate_bps >= BPS_DIVISOR {
        return Err(MathError::InvalidInput);
    }

    // Margin per base unit scaled by PRICE_SCALE
    let margin_per_unit = (collateral_usd
        .checked_mul(SIZE_SCALE as u128)
        .ok_or(MathError::Overflow)?)
        / abs_size;

    if size_signed > 0 {
        let numer = (entry_price as u128).saturating_sub(margin_per_unit);
        let denom_bps = BPS_DIVISOR - total_rate_bps;
        let liq = (numer
            .checked_mul(BPS_DIVISOR)
            .ok_or(MathError::Overflow)?)
            / denom_bps;
        Ok(liq.min(u64::MAX as u128) as u64)
    } else {
        let numer = (entry_price as u128)
            .checked_add(margin_per_unit)
            .ok_or(MathError::Overflow)?;
        let denom_bps = BPS_DIVISOR + total_rate_bps;
        let liq = (numer
            .checked_mul(BPS_DIVISOR)
            .ok_or(MathError::Overflow)?)
            / denom_bps;
        Ok(liq.min(u64::MAX as u128) as u64)
    }
}

/// Computes a surgical partial liquidation plan that closes only the minimum size needed
/// to restore margin health to `1.25x MMR`, plus minimum non-USDC collateral shortfall conversion.
pub fn compute_partial_liquidation(
    size_signed: i64,
    mark_price: u64,
    equity_usd: i128,
    mmr_bps: u16,
    balances: CollateralBalances,
    prices: CollateralPrices,
    usdc_deficit_usd: u64,
) -> Result<PartialLiquidationPlan, MathError> {
    if size_signed == 0 || mark_price == 0 || mmr_bps == 0 {
        return Err(MathError::InvalidInput);
    }
    let abs_size = (size_signed as i128).unsigned_abs();
    let notional = compute_notional_usd(size_signed, mark_price)?;
    let mmr = (notional * (mmr_bps as u128)) / BPS_DIVISOR;

    if equity_usd >= (mmr as i128) {
        return Err(MathError::InvalidInput);
    }

    // Target MMR after partial close = equity / 1.25; close shortfall proportionally.
    let target_mmr = if equity_usd <= 0 {
        0
    } else {
        ((equity_usd as u128) * BPS_DIVISOR) / (LIQUIDATION_TARGET_BUFFER_BPS as u128)
    };

    let close_size = if target_mmr == 0 || mmr <= target_mmr {
        abs_size
    } else {
        let mmr_to_reduce = mmr - target_mmr;
        // Exact closed-form partial close to hit equity_after = 1.25 * mmr_after:
        // dN * (mmr_rate - penalty_rate / 1.25) = mmr - equity / 1.25
        let penalty_bps = (KEEPER_BOUNTY_BPS + INSURANCE_PENALTY_BPS) as u128;
        let penalty_buffered = (penalty_bps * BPS_DIVISOR) / (LIQUIDATION_TARGET_BUFFER_BPS as u128);
        let effective_mmr_bps = (mmr_bps as u128).saturating_sub(penalty_buffered).max(1);
        let raw_close = (mmr_to_reduce * abs_size * (mmr_bps as u128)) / (mmr * effective_mmr_bps);
        raw_close.clamp(1, abs_size)
    };

    let close_notional = (close_size
        .checked_mul(mark_price as u128)
        .ok_or(MathError::Overflow)?)
        / (SIZE_SCALE as u128);
    let keeper_bounty = (close_notional * (KEEPER_BOUNTY_BPS as u128)) / BPS_DIVISOR;
    let insurance_fee = (close_notional * (INSURANCE_PENALTY_BPS as u128)) / BPS_DIVISOR;

    // Surgical non-USDC collateral conversion: sell only minimum SOL then jitoSOL to cover USDC deficit.
    let mut remaining_deficit = usdc_deficit_usd as u128;
    let mut min_sol_convert = 0u64;
    let mut min_jito_convert = 0u64;

    if remaining_deficit > 0 && balances.sol > 0 && prices.sol_price > 0 {
        let needed_sol = ((remaining_deficit * (SIZE_SCALE as u128))
            .div_ceil(prices.sol_price as u128))
        .min(balances.sol as u128);
        min_sol_convert = needed_sol as u64;
        let covered = (needed_sol * (prices.sol_price as u128)) / (SIZE_SCALE as u128);
        remaining_deficit = remaining_deficit.saturating_sub(covered);
    }

    if remaining_deficit > 0 && balances.jitosol > 0 && prices.jitosol_price > 0 {
        let needed_jito = ((remaining_deficit * (SIZE_SCALE as u128))
            .div_ceil(prices.jitosol_price as u128))
        .min(balances.jitosol as u128);
        min_jito_convert = needed_jito as u64;
    }

    // Silence unused PRICE_SCALE warning when compiling no_std tests
    let _ = PRICE_SCALE;

    Ok(PartialLiquidationPlan {
        close_size_base: close_size.min(u64::MAX as u128) as u64,
        close_notional_usd: close_notional,
        keeper_bounty_usd: keeper_bounty,
        insurance_fee_usd: insurance_fee,
        min_sol_conversion_base: min_sol_convert,
        min_jitosol_conversion_base: min_jito_convert,
    })
}
