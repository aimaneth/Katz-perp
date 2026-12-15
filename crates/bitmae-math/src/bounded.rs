use crate::constants::{
    BOUNDED_MAX_PRICE, BOUNDED_MIN_PRICE, BOUNDED_SETTLE_NO, BOUNDED_SETTLE_YES,
};
use crate::error::MathError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum MarketKind {
    ContinuousPerp = 0,
    BoundedOutcomePerp = 1,
}

impl MarketKind {
    pub fn from_u8(val: u8) -> Result<Self, MathError> {
        match val {
            0 => Ok(Self::ContinuousPerp),
            1 => Ok(Self::BoundedOutcomePerp),
            _ => Err(MathError::InvalidInput),
        }
    }
}

/// Validates and clamps oracle/order prices according to `MarketKind`.
///
/// For `BoundedOutcomePerp` (World.xyz style `[0, $1.00]` leveraged event perps), live trading
/// prices are strictly bounded inside `[BOUNDED_MIN_PRICE, BOUNDED_MAX_PRICE]` (`[$0.001, $0.999]`),
/// while final settlement snaps cleanly to `$0.000` or `$1.000`.
pub fn normalize_market_price(kind: MarketKind, raw_price: u64) -> Result<u64, MathError> {
    if raw_price == 0 && kind == MarketKind::ContinuousPerp {
        return Err(MathError::PriceOutOfBounds);
    }
    match kind {
        MarketKind::ContinuousPerp => Ok(raw_price),
        MarketKind::BoundedOutcomePerp => {
            Ok(raw_price.clamp(BOUNDED_MIN_PRICE, BOUNDED_MAX_PRICE))
        }
    }
}

/// Validates a bounded settlement outcome price (`0` for NO, `1_000_000` for YES).
pub fn validate_bounded_settlement(outcome_yes: bool) -> u64 {
    if outcome_yes {
        BOUNDED_SETTLE_YES
    } else {
        BOUNDED_SETTLE_NO
    }
}
