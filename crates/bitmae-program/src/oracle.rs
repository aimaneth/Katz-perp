use bitmae_math::constants::{BPS_DIVISOR, PRICE_SCALE};
use pinocchio::{error::ProgramError, AccountView, Address};

use crate::constants::{
    BitmaeError, DEFAULT_MAX_ORACLE_AGE_SECS, MAX_ORACLE_CONF_BPS, PYTH_PRICE_UPDATE_V2_DISCRIMINATOR,
    PYTH_RECEIVER_PROGRAM_ID,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VerifiedOraclePrice {
    pub price: u64,
    pub conf: u64,
    pub publish_time: i64,
}

#[inline(always)]
fn read_i32(b: &[u8], off: usize) -> Result<i32, ProgramError> {
    let s: [u8; 4] = b
        .get(off..off + 4)
        .ok_or(ProgramError::InvalidAccountData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidAccountData)?;
    Ok(i32::from_le_bytes(s))
}

#[inline(always)]
fn read_i64(b: &[u8], off: usize) -> Result<i64, ProgramError> {
    let s: [u8; 8] = b
        .get(off..off + 8)
        .ok_or(ProgramError::InvalidAccountData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidAccountData)?;
    Ok(i64::from_le_bytes(s))
}

#[inline(always)]
fn read_u64(b: &[u8], off: usize) -> Result<u64, ProgramError> {
    let s: [u8; 8] = b
        .get(off..off + 8)
        .ok_or(ProgramError::InvalidAccountData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidAccountData)?;
    Ok(u64::from_le_bytes(s))
}

fn pow10_u128(exp: u32) -> Result<u128, ProgramError> {
    if exp > 18 {
        return Err(ProgramError::Custom(BitmaeError::StaleOrInvalidOracle as u32));
    }
    Ok(10u128.pow(exp))
}

/// Parses and cryptographically validates a Pyth `PriceUpdateV2` account byte slice.
///
/// Layout (Borsh):
/// - `0..8`: Anchor discriminator `[34, 241, 35, 99, 157, 126, 244, 205]`
/// - `8..40`: `write_authority` (32B)
/// - `40`: `verification_level` (`1` = `VerificationLevel::Full`, `0` = `Partial`)
/// - `41..73`: `feed_id` (32B)
/// - `73..81`: `price` (`i64` LE)
/// - `81..89`: `conf` (`u64` LE)
/// - `89..93`: `exponent` (`i32` LE)
/// - `93..101`: `publish_time` (`i64` LE)
pub fn parse_and_verify_pyth_v2(
    owner: &Address,
    data: &[u8],
    expected_feed_id: &[u8; 32],
    current_ts: i64,
    max_age_secs: i64,
    max_conf_bps: u64,
) -> Result<VerifiedOraclePrice, ProgramError> {
    if owner != &PYTH_RECEIVER_PROGRAM_ID {
        return Err(ProgramError::Custom(BitmaeError::InvalidOracleOwner as u32));
    }
    if data.len() < 101 {
        return Err(ProgramError::AccountDataTooSmall);
    }
    if data[0..8] != PYTH_PRICE_UPDATE_V2_DISCRIMINATOR {
        return Err(ProgramError::Custom(BitmaeError::StaleOrInvalidOracle as u32));
    }
    // Enforce Full signature verification only (reject Partial)
    if data[40] != 1 {
        return Err(ProgramError::Custom(BitmaeError::StaleOrInvalidOracle as u32));
    }
    if &data[41..73] != expected_feed_id {
        return Err(ProgramError::Custom(BitmaeError::InvalidOracleFeedId as u32));
    }

    let raw_price = read_i64(data, 73)?;
    let raw_conf = read_u64(data, 81)?;
    let exponent = read_i32(data, 89)?;
    let publish_time = read_i64(data, 93)?;

    if raw_price <= 0 {
        return Err(ProgramError::Custom(BitmaeError::StaleOrInvalidOracle as u32));
    }
    if publish_time > current_ts.saturating_add(5) || current_ts.saturating_sub(publish_time) > max_age_secs {
        return Err(ProgramError::Custom(BitmaeError::OraclePriceStale as u32));
    }

    // Scale to `PRICE_SCALE` (`10^6`)
    let target_shift = exponent.checked_add(6).ok_or(ProgramError::ArithmeticOverflow)?;
    let (scaled_price, scaled_conf) = if target_shift >= 0 {
        let mult = pow10_u128(target_shift as u32)?;
        let p = (raw_price as u128)
            .checked_mul(mult)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        let c = (raw_conf as u128)
            .checked_mul(mult)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        (p, c)
    } else {
        let div = pow10_u128((-target_shift) as u32)?;
        ((raw_price as u128) / div, (raw_conf as u128).div_ceil(div))
    };

    if scaled_price == 0 || scaled_price > u64::MAX as u128 {
        return Err(ProgramError::Custom(BitmaeError::StaleOrInvalidOracle as u32));
    }

    let conf_bps = (scaled_conf.saturating_mul(BPS_DIVISOR)) / scaled_price;
    if conf_bps > max_conf_bps as u128 {
        return Err(ProgramError::Custom(BitmaeError::OracleConfidenceTooWide as u32));
    }

    let _ = PRICE_SCALE;
    Ok(VerifiedOraclePrice {
        price: scaled_price as u64,
        conf: scaled_conf.min(u64::MAX as u128) as u64,
        publish_time,
    })
}

pub fn verify_pyth_account(
    acc: &AccountView,
    expected_feed_id: &[u8; 32],
    current_ts: i64,
) -> Result<VerifiedOraclePrice, ProgramError> {
    let data = acc.try_borrow()?;
    // SAFETY: We own no concurrent mutable borrow on `acc`.
    let owner = unsafe { acc.owner() };
    parse_and_verify_pyth_v2(
        owner,
        &data,
        expected_feed_id,
        current_ts,
        DEFAULT_MAX_ORACLE_AGE_SECS,
        MAX_ORACLE_CONF_BPS,
    )
}

/// Helper to build a valid Borsh `PriceUpdateV2` account byte buffer (useful for SDK/tests).
pub fn build_mock_pyth_v2_bytes(
    feed_id: [u8; 32],
    raw_price: i64,
    raw_conf: u64,
    exponent: i32,
    publish_time: i64,
    full_verified: bool,
) -> [u8; 134] {
    let mut out = [0u8; 134];
    out[0..8].copy_from_slice(&PYTH_PRICE_UPDATE_V2_DISCRIMINATOR);
    out[40] = u8::from(full_verified);
    out[41..73].copy_from_slice(&feed_id);
    out[73..81].copy_from_slice(&raw_price.to_le_bytes());
    out[81..89].copy_from_slice(&raw_conf.to_le_bytes());
    out[89..93].copy_from_slice(&exponent.to_le_bytes());
    out[93..101].copy_from_slice(&publish_time.to_le_bytes());
    out
}
