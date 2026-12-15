use pinocchio::error::ProgramError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(clippy::large_enum_variant)]
pub enum BitmaeInstruction {
    /// Discriminator 0: Initialize an isolated zero-copy MarketSlab PDA
    InitializeMarket {
        market_id: u16,
        market_kind: u8,
        slab_bump: u8,
        max_leverage: u16,
        imr_bps: u16,
        mmr_bps: u16,
        taker_fee_bps: u16,
        maker_rebate_bps: u16,
        initial_price: u64,
        expiry_ts: i64,
        symbol: [u8; 16],
        oracle_feed_id: [u8; 32],
        sol_oracle_feed_id: [u8; 32],
        jitosol_oracle_feed_id: [u8; 32],
        vault_usdc: [u8; 32],
        vault_sol: [u8; 32],
        vault_jitosol: [u8; 32],
        usdc_mint: [u8; 32],
        sol_mint: [u8; 32],
        jitosol_mint: [u8; 32],
        matcher_program: [u8; 32],
        matcher_state: [u8; 32],
    },
    /// Discriminator 1: Deposit multi-collateral (0=USDC, 1=SOL, 2=jitoSOL) via SPL TransferChecked
    DepositCollateral {
        asset_kind: u8,
        amount: u64,
        margin_bump: u8,
    },
    /// Discriminator 2: Withdraw collateral (STRICTLY root owner only; enforces warmup + Haircut H)
    WithdrawCollateral {
        asset_kind: u8,
        amount: u64,
    },
    /// Discriminator 3: Register trade-only SessionKey PDA (`can_withdraw` hard-locked to 0)
    RegisterSessionKey {
        delegate: [u8; 32],
        max_notional_usd: u64,
        max_cumulative_notional_usd: u64,
        max_leverage: u16,
        allowed_markets_bitmap: u64,
        ttl_slots: u64,
        auth_mode: u8,
        passkey_pubkey: [u8; 33],
        session_bump: u8,
        margin_bump: u8,
    },
    /// Discriminator 4: Revoke SessionKey immediately
    RevokeSessionKey,
    /// Discriminator 5: Place order (prices & clock read strictly from verified Pyth + Clock sysvar)
    PlaceOrder {
        side: u8,
        order_type: u8, // 0 = Market, 1 = Limit
        tif: u8,        // 0 = GTC, 1 = ALO, 2 = IOC
        reduce_only: u8,
        leverage: u16,
        is_cross: u8,
        limit_price: u64,
        size_base: u64,
        tp_price: u64,
        sl_price: u64,
    },
    /// Discriminator 6: Cancel single resting order on Slab (owner or authorized SessionKey)
    CancelOrder { order_id: u64 },
    /// Discriminator 7: Cancel all resting orders owned by MarginAccount on Slab
    CancelAllOrders,
    /// Discriminator 8: Permissionless partial liquidation using verified Pyth + Clock sysvar
    Liquidate,
    /// Discriminator 9: Settle bounded `[0, $1.00]` outcome perpetual at expiry
    SettleBoundedMarket { outcome_yes: u8 },
    /// Discriminator 10: Delegate MarginAccount / MarketSlab to MagicBlock Ephemeral Rollup
    DelegateToEphemeral {
        valid_until_ms: u64,
        commit_frequency_ms: u32,
    },
    /// Discriminator 11: Commit state snapshot from Ephemeral Rollup back to Solana L1
    CommitFromEphemeral,
    /// Discriminator 12: Undelegate back to Solana L1
    UndelegateFromEphemeral,
    /// Discriminator 13: Settle pending resting maker fills on Slab into maker MarginAccount
    SettleMakerFills,
    /// Discriminator 14: Authority-signed bounded `[0, $1.00]` outcome probability oracle update
    UpdateBoundedOracle { new_price: u64 },
}

#[inline(always)]
fn read_u16(b: &[u8], off: usize) -> Result<u16, ProgramError> {
    let slice: [u8; 2] = b
        .get(off..off + 2)
        .ok_or(ProgramError::InvalidInstructionData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    Ok(u16::from_le_bytes(slice))
}

#[inline(always)]
fn read_u32(b: &[u8], off: usize) -> Result<u32, ProgramError> {
    let slice: [u8; 4] = b
        .get(off..off + 4)
        .ok_or(ProgramError::InvalidInstructionData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    Ok(u32::from_le_bytes(slice))
}

#[inline(always)]
fn read_u64(b: &[u8], off: usize) -> Result<u64, ProgramError> {
    let slice: [u8; 8] = b
        .get(off..off + 8)
        .ok_or(ProgramError::InvalidInstructionData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    Ok(u64::from_le_bytes(slice))
}

#[inline(always)]
fn read_i64(b: &[u8], off: usize) -> Result<i64, ProgramError> {
    let slice: [u8; 8] = b
        .get(off..off + 8)
        .ok_or(ProgramError::InvalidInstructionData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    Ok(i64::from_le_bytes(slice))
}

#[inline(always)]
fn read_arr<const N: usize>(b: &[u8], off: usize) -> Result<[u8; N], ProgramError> {
    let slice = b
        .get(off..off + N)
        .ok_or(ProgramError::InvalidInstructionData)?;
    let mut out = [0u8; N];
    out.copy_from_slice(slice);
    Ok(out)
}

impl BitmaeInstruction {
    pub fn unpack(input: &[u8]) -> Result<Self, ProgramError> {
        let (&tag, r) = input
            .split_first()
            .ok_or(ProgramError::InvalidInstructionData)?;
        match tag {
            0 => {
                if r.len() < 398 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::InitializeMarket {
                    market_id: read_u16(r, 0)?,
                    market_kind: r[2],
                    slab_bump: r[3],
                    max_leverage: read_u16(r, 4)?,
                    imr_bps: read_u16(r, 6)?,
                    mmr_bps: read_u16(r, 8)?,
                    taker_fee_bps: read_u16(r, 10)?,
                    maker_rebate_bps: read_u16(r, 12)?,
                    initial_price: read_u64(r, 14)?,
                    expiry_ts: read_i64(r, 22)?,
                    symbol: read_arr::<16>(r, 30)?,
                    oracle_feed_id: read_arr::<32>(r, 46)?,
                    sol_oracle_feed_id: read_arr::<32>(r, 78)?,
                    jitosol_oracle_feed_id: read_arr::<32>(r, 110)?,
                    vault_usdc: read_arr::<32>(r, 142)?,
                    vault_sol: read_arr::<32>(r, 174)?,
                    vault_jitosol: read_arr::<32>(r, 206)?,
                    usdc_mint: read_arr::<32>(r, 238)?,
                    sol_mint: read_arr::<32>(r, 270)?,
                    jitosol_mint: read_arr::<32>(r, 302)?,
                    matcher_program: read_arr::<32>(r, 334)?,
                    matcher_state: read_arr::<32>(r, 366)?,
                })
            }
            1 => {
                if r.len() < 10 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::DepositCollateral {
                    asset_kind: r[0],
                    amount: read_u64(r, 1)?,
                    margin_bump: r[9],
                })
            }
            2 => {
                if r.len() < 9 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::WithdrawCollateral {
                    asset_kind: r[0],
                    amount: read_u64(r, 1)?,
                })
            }
            3 => {
                if r.len() < 102 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::RegisterSessionKey {
                    delegate: read_arr::<32>(r, 0)?,
                    max_notional_usd: read_u64(r, 32)?,
                    max_cumulative_notional_usd: read_u64(r, 40)?,
                    max_leverage: read_u16(r, 48)?,
                    allowed_markets_bitmap: read_u64(r, 50)?,
                    ttl_slots: read_u64(r, 58)?,
                    auth_mode: r[66],
                    passkey_pubkey: read_arr::<33>(r, 67)?,
                    session_bump: r[100],
                    margin_bump: r[101],
                })
            }
            4 => Ok(Self::RevokeSessionKey),
            5 => {
                if r.len() < 39 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::PlaceOrder {
                    side: r[0],
                    order_type: r[1],
                    tif: r[2],
                    reduce_only: r[3],
                    leverage: read_u16(r, 4)?,
                    is_cross: r[6],
                    limit_price: read_u64(r, 7)?,
                    size_base: read_u64(r, 15)?,
                    tp_price: read_u64(r, 23)?,
                    sl_price: read_u64(r, 31)?,
                })
            }
            6 => {
                if r.len() < 8 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::CancelOrder {
                    order_id: read_u64(r, 0)?,
                })
            }
            7 => Ok(Self::CancelAllOrders),
            8 => Ok(Self::Liquidate),
            9 => {
                if r.is_empty() {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::SettleBoundedMarket { outcome_yes: r[0] })
            }
            10 => {
                if r.len() < 12 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::DelegateToEphemeral {
                    valid_until_ms: read_u64(r, 0)?,
                    commit_frequency_ms: read_u32(r, 8)?,
                })
            }
            11 => Ok(Self::CommitFromEphemeral),
            12 => Ok(Self::UndelegateFromEphemeral),
            13 => Ok(Self::SettleMakerFills),
            14 => {
                if r.len() < 8 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                Ok(Self::UpdateBoundedOracle {
                    new_price: read_u64(r, 0)?,
                })
            }
            _ => Err(ProgramError::InvalidInstructionData),
        }
    }

    pub fn pack(&self, out: &mut [u8]) -> Result<usize, ProgramError> {
        match *self {
            Self::InitializeMarket {
                market_id,
                market_kind,
                slab_bump,
                max_leverage,
                imr_bps,
                mmr_bps,
                taker_fee_bps,
                maker_rebate_bps,
                initial_price,
                expiry_ts,
                symbol,
                oracle_feed_id,
                sol_oracle_feed_id,
                jitosol_oracle_feed_id,
                vault_usdc,
                vault_sol,
                vault_jitosol,
                usdc_mint,
                sol_mint,
                jitosol_mint,
                matcher_program,
                matcher_state,
            } => {
                if out.len() < 399 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 0;
                out[1..3].copy_from_slice(&market_id.to_le_bytes());
                out[3] = market_kind;
                out[4] = slab_bump;
                out[5..7].copy_from_slice(&max_leverage.to_le_bytes());
                out[7..9].copy_from_slice(&imr_bps.to_le_bytes());
                out[9..11].copy_from_slice(&mmr_bps.to_le_bytes());
                out[11..13].copy_from_slice(&taker_fee_bps.to_le_bytes());
                out[13..15].copy_from_slice(&maker_rebate_bps.to_le_bytes());
                out[15..23].copy_from_slice(&initial_price.to_le_bytes());
                out[23..31].copy_from_slice(&expiry_ts.to_le_bytes());
                out[31..47].copy_from_slice(&symbol);
                out[47..79].copy_from_slice(&oracle_feed_id);
                out[79..111].copy_from_slice(&sol_oracle_feed_id);
                out[111..143].copy_from_slice(&jitosol_oracle_feed_id);
                out[143..175].copy_from_slice(&vault_usdc);
                out[175..207].copy_from_slice(&vault_sol);
                out[207..239].copy_from_slice(&vault_jitosol);
                out[239..271].copy_from_slice(&usdc_mint);
                out[271..303].copy_from_slice(&sol_mint);
                out[303..335].copy_from_slice(&jitosol_mint);
                out[335..367].copy_from_slice(&matcher_program);
                out[367..399].copy_from_slice(&matcher_state);
                Ok(399)
            }
            Self::DepositCollateral {
                asset_kind,
                amount,
                margin_bump,
            } => {
                if out.len() < 11 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 1;
                out[1] = asset_kind;
                out[2..10].copy_from_slice(&amount.to_le_bytes());
                out[10] = margin_bump;
                Ok(11)
            }
            Self::WithdrawCollateral { asset_kind, amount } => {
                if out.len() < 10 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 2;
                out[1] = asset_kind;
                out[2..10].copy_from_slice(&amount.to_le_bytes());
                Ok(10)
            }
            Self::RegisterSessionKey {
                delegate,
                max_notional_usd,
                max_cumulative_notional_usd,
                max_leverage,
                allowed_markets_bitmap,
                ttl_slots,
                auth_mode,
                passkey_pubkey,
                session_bump,
                margin_bump,
            } => {
                if out.len() < 103 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 3;
                out[1..33].copy_from_slice(&delegate);
                out[33..41].copy_from_slice(&max_notional_usd.to_le_bytes());
                out[41..49].copy_from_slice(&max_cumulative_notional_usd.to_le_bytes());
                out[49..51].copy_from_slice(&max_leverage.to_le_bytes());
                out[51..59].copy_from_slice(&allowed_markets_bitmap.to_le_bytes());
                out[59..67].copy_from_slice(&ttl_slots.to_le_bytes());
                out[67] = auth_mode;
                out[68..101].copy_from_slice(&passkey_pubkey);
                out[101] = session_bump;
                out[102] = margin_bump;
                Ok(103)
            }
            Self::RevokeSessionKey => {
                if out.is_empty() {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 4;
                Ok(1)
            }
            Self::PlaceOrder {
                side,
                order_type,
                tif,
                reduce_only,
                leverage,
                is_cross,
                limit_price,
                size_base,
                tp_price,
                sl_price,
            } => {
                if out.len() < 40 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 5;
                out[1] = side;
                out[2] = order_type;
                out[3] = tif;
                out[4] = reduce_only;
                out[5..7].copy_from_slice(&leverage.to_le_bytes());
                out[7] = is_cross;
                out[8..16].copy_from_slice(&limit_price.to_le_bytes());
                out[16..24].copy_from_slice(&size_base.to_le_bytes());
                out[24..32].copy_from_slice(&tp_price.to_le_bytes());
                out[32..40].copy_from_slice(&sl_price.to_le_bytes());
                Ok(40)
            }
            Self::CancelOrder { order_id } => {
                if out.len() < 9 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 6;
                out[1..9].copy_from_slice(&order_id.to_le_bytes());
                Ok(9)
            }
            Self::CancelAllOrders => {
                if out.is_empty() {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 7;
                Ok(1)
            }
            Self::Liquidate => {
                if out.is_empty() {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 8;
                Ok(1)
            }
            Self::SettleBoundedMarket { outcome_yes } => {
                if out.len() < 2 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 9;
                out[1] = outcome_yes;
                Ok(2)
            }
            Self::DelegateToEphemeral {
                valid_until_ms,
                commit_frequency_ms,
            } => {
                if out.len() < 13 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 10;
                out[1..9].copy_from_slice(&valid_until_ms.to_le_bytes());
                out[9..13].copy_from_slice(&commit_frequency_ms.to_le_bytes());
                Ok(13)
            }
            Self::CommitFromEphemeral => {
                if out.is_empty() {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 11;
                Ok(1)
            }
            Self::UndelegateFromEphemeral => {
                if out.is_empty() {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 12;
                Ok(1)
            }
            Self::SettleMakerFills => {
                if out.is_empty() {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 13;
                Ok(1)
            }
            Self::UpdateBoundedOracle { new_price } => {
                if out.len() < 9 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 14;
                out[1..9].copy_from_slice(&new_price.to_le_bytes());
                Ok(9)
            }
        }
    }
}
