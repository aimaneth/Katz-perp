//! Fixed-point precision and protocol risk constants for Bitmae.
//! All USD values use micro-USD (`1e6`); all base sizes use micro-units (`1e6`).

pub const PRICE_SCALE: u64 = 1_000_000;
pub const SIZE_SCALE: u64 = 1_000_000;
pub const FUNDING_SCALE: i128 = 1_000_000_000_000;
pub const HAIRCUT_SCALE: u64 = 1_000_000;
pub const BPS_DIVISOR: u128 = 10_000;
pub const SECONDS_PER_HOUR: i128 = 3_600;

/// Maximum funding rate per hour in basis points (±400 bps/hr = ±4.00%/hr).
pub const MAX_FUNDING_RATE_BPS_PER_HOUR: i128 = 400;

/// Collateral haircut weights in basis points (10_000 = 100%).
pub const WEIGHT_USDC_BPS: u64 = 10_000;
pub const WEIGHT_SOL_BPS: u64 = 8_500;
pub const WEIGHT_JITOSOL_BPS: u64 = 8_000;

/// Liquidation & Insurance split defaults in basis points.
pub const KEEPER_BOUNTY_BPS: u64 = 50; // 0.50% of closed notional
pub const INSURANCE_PENALTY_BPS: u64 = 50; // 0.50% of closed notional
pub const LIQUIDATION_TARGET_BUFFER_BPS: u64 = 12_500; // Restore to 1.25x MMR

/// Bounded Outcome Perpetuals (`[0, $1.00]`) bounds in `PRICE_SCALE` (`1e6`).
pub const BOUNDED_MIN_PRICE: u64 = 1_000; // $0.001 (0.1%)
pub const BOUNDED_MAX_PRICE: u64 = 999_000; // $0.999 (99.9%)
pub const BOUNDED_SETTLE_NO: u64 = 0; // $0.000
pub const BOUNDED_SETTLE_YES: u64 = 1_000_000; // $1.000
