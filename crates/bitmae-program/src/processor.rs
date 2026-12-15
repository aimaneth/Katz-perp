use bytemuck::{from_bytes, from_bytes_mut};
use bitmae_matcher::instruction::MatcherInstruction;
use bitmae_matcher::state::{MatcherQuoteReturn, MATCHER_RETURN_SIZE};
use bitmae_math::bounded::{normalize_market_price, validate_bounded_settlement, MarketKind};
use bitmae_math::constants::{BPS_DIVISOR, HAIRCUT_SCALE, PRICE_SCALE, SIZE_SCALE};
use bitmae_math::funding::{advance_cumulative_funding, settle_position_funding};
use bitmae_math::margin::{
    compute_margin_health, compute_notional_usd, compute_partial_liquidation, compute_position_pnl,
    evaluate_collateral, CollateralBalances, CollateralPrices, MarginHealth,
};
use bitmae_math::prop_amm::quote_prop_amm;
use bitmae_math::solvency::{
    compute_haircut_ratio, compute_warmup_bps, effective_withdrawable_pnl,
};
use pinocchio::{
    cpi::{get_return_data, invoke, invoke_signed, set_return_data, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{
        clock::{Clock, CLOCK_ID},
        instructions::Instructions,
        Sysvar,
    },
    AccountView, Address, ProgramResult,
};

use crate::constants::{
    BitmaeError, MAGICBLOCK_DELEGATION_PROGRAM_ID, MAX_BOUNDED_STEP_DELTA, PNL_WARMUP_SLOTS,
    SECP256R1_PROGRAM_ID, SYSTEM_PROGRAM_ID,
};
use crate::instruction::BitmaeInstruction;
use crate::oracle::verify_pyth_account;
use crate::security::{build_session_auth_message, parse_and_verify_secp256r1_ix, verify_pda};
use crate::state::{
    BookOrder, MakerFillEvent, MarginAccount, MarketSlab, SessionKey, ACCOUNT_VERSION,
    MARGIN_ACCOUNT_SIZE, MARGIN_MAGIC, MARKET_SLAB_SIZE, MAX_PENDING_FILLS, SESSION_KEY_SIZE,
    SESSION_MAGIC, SLAB_MAGIC,
};
use crate::token_cpi::{
    ensure_pda_account_initialized, invoke_transfer_checked, invoke_transfer_checked_signed,
};

#[inline(always)]
fn err_code(e: BitmaeError) -> ProgramError {
    ProgramError::Custom(e as u32)
}

#[inline(always)]
fn ensure_distinct_accounts(a: &AccountView, b: &AccountView) -> Result<(), ProgramError> {
    if a.address() == b.address() {
        return Err(err_code(BitmaeError::DuplicateAccount));
    }
    Ok(())
}

fn read_authoritative_clock(accounts: &[AccountView]) -> Result<(u64, i64), ProgramError> {
    for acc in accounts {
        if acc.address() == &CLOCK_ID {
            let clk = Clock::from_account_view(acc)?;
            return Ok((clk.slot, clk.unix_timestamp));
        }
    }
    let clk = Clock::get()?;
    Ok((clk.slot, clk.unix_timestamp))
}

#[allow(clippy::too_many_arguments)]
pub fn initialize_market_state(
    slab: &mut MarketSlab,
    authority: [u8; 32],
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
) -> Result<(), ProgramError> {
    if slab.discriminator == SLAB_MAGIC {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    let kind = MarketKind::from_u8(market_kind).map_err(|_| err_code(BitmaeError::InvalidMarketKind))?;
    let clean_price = normalize_market_price(kind, initial_price)
        .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?;
    if max_leverage == 0 || mmr_bps == 0 || imr_bps < mmr_bps {
        return Err(ProgramError::InvalidArgument);
    }

    *slab = bytemuck::Zeroable::zeroed();
    slab.discriminator = SLAB_MAGIC;
    slab.version = ACCOUNT_VERSION;
    slab.market_kind = market_kind;
    slab.is_settled = 0;
    slab.delegated_er = 0;
    slab.bump = slab_bump;
    slab.market_id = market_id;
    slab.max_leverage = max_leverage;
    slab.imr_bps = imr_bps;
    slab.mmr_bps = mmr_bps;
    slab.taker_fee_bps = taker_fee_bps;
    slab.maker_rebate_bps = maker_rebate_bps;
    slab.symbol = symbol;
    slab.authority = authority;
    slab.matcher_program = matcher_program;
    slab.matcher_state = matcher_state;
    slab.oracle_feed_id = oracle_feed_id;
    slab.sol_oracle_feed_id = sol_oracle_feed_id;
    slab.jitosol_oracle_feed_id = jitosol_oracle_feed_id;
    slab.vault_usdc = vault_usdc;
    slab.vault_sol = vault_sol;
    slab.vault_jitosol = vault_jitosol;
    slab.usdc_mint = usdc_mint;
    slab.sol_mint = sol_mint;
    slab.jitosol_mint = jitosol_mint;
    slab.mark_price = clean_price;
    slab.oracle_price = clean_price;
    slab.oracle_conf = (clean_price / 2_000).max(1);
    slab.expiry_ts = expiry_ts;
    slab.haircut_ratio = HAIRCUT_SCALE;
    slab.next_order_id = 1;
    Ok(())
}

/// Solvent multi-collateral loss waterfall:
/// 1. USDC principal (`margin.usdc_balance`)
/// 2. Minimum SOL collateral conversion (rounded up to cover deficit)
/// 3. Minimum jitoSOL collateral conversion (rounded up)
/// 4. Junior `warming_pnl_usd` burn (`1:1` raw removal)
/// 5. Insurance fund absorption (`slab.insurance_fund_usd`)
///
/// Returns remaining uncovered bad debt (if any), which automatically compresses `slab.haircut_ratio`
/// on `recompute_slab_haircut` without fabricating tokens.
pub fn debit_loss_with_waterfall(
    slab: &mut MarketSlab,
    margin: &mut MarginAccount,
    loss_usd: u64,
    sol_price: u64,
    jitosol_price: u64,
) -> Result<u64, ProgramError> {
    let mut rem = loss_usd;
    if rem == 0 {
        return Ok(0);
    }

    // 1. USDC balance
    if margin.usdc_balance > 0 {
        let take_usdc = rem.min(margin.usdc_balance);
        margin.usdc_balance -= take_usdc;
        slab.protected_principal_usd = slab.protected_principal_usd.saturating_sub(take_usdc);
        rem -= take_usdc;
    }

    // 2. SOL collateral seizure (ceil division so shortfall is strictly covered)
    if rem > 0 && margin.sol_balance > 0 && sol_price > 0 {
        let needed_sol = ((rem as u128 * SIZE_SCALE as u128).div_ceil(sol_price as u128))
            .min(margin.sol_balance as u128) as u64;
        if needed_sol > 0 {
            margin.sol_balance -= needed_sol;
            let covered = ((needed_sol as u128 * sol_price as u128) / (SIZE_SCALE as u128)) as u64;
            let applied = covered.min(rem);
            let excess = covered.saturating_sub(rem);
            if excess > 0 {
                margin.usdc_balance = margin.usdc_balance.saturating_add(excess);
            }
            slab.protected_principal_usd = slab.protected_principal_usd.saturating_sub(applied);
            rem -= applied;
        }
    }

    // 3. jitoSOL collateral seizure
    if rem > 0 && margin.jitosol_balance > 0 && jitosol_price > 0 {
        let needed_jito = ((rem as u128 * SIZE_SCALE as u128).div_ceil(jitosol_price as u128))
            .min(margin.jitosol_balance as u128) as u64;
        if needed_jito > 0 {
            margin.jitosol_balance -= needed_jito;
            let covered =
                ((needed_jito as u128 * jitosol_price as u128) / (SIZE_SCALE as u128)) as u64;
            let applied = covered.min(rem);
            let excess = covered.saturating_sub(rem);
            if excess > 0 {
                margin.usdc_balance = margin.usdc_balance.saturating_add(excess);
            }
            slab.protected_principal_usd = slab.protected_principal_usd.saturating_sub(applied);
            rem -= applied;
        }
    }

    // 4. Burn junior warming PnL claims on the defaulting account
    if rem > 0 && margin.warming_pnl_usd > 0 {
        let burn = rem.min(margin.warming_pnl_usd);
        margin.warming_pnl_usd -= burn;
        slab.total_positive_pnl_usd = slab.total_positive_pnl_usd.saturating_sub(burn);
        rem -= burn;
    }

    // 5. Insurance fund backstop
    if rem > 0 && slab.insurance_fund_usd > 0 {
        let ins_cover = rem.min(slab.insurance_fund_usd);
        slab.insurance_fund_usd -= ins_cover;
        rem -= ins_cover;
    }

    Ok(rem)
}

#[allow(clippy::too_many_arguments)]
pub fn deposit_collateral_state(
    slab: &mut MarketSlab,
    margin: &mut MarginAccount,
    owner: [u8; 32],
    asset_kind: u8,
    amount: u64,
    sol_price: u64,
    jitosol_price: u64,
    margin_bump: u8,
) -> Result<(), ProgramError> {
    if slab.discriminator != SLAB_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if amount == 0 {
        return Err(ProgramError::InvalidArgument);
    }
    if margin.discriminator != MARGIN_MAGIC {
        *margin = bytemuck::Zeroable::zeroed();
        margin.discriminator = MARGIN_MAGIC;
        margin.version = ACCOUNT_VERSION;
        margin.bump = margin_bump;
        margin.is_cross = 1;
        margin.owner = owner;
    } else if margin.owner != owner {
        return Err(ProgramError::IncorrectAuthority);
    }

    let usd_added: u64 = match asset_kind {
        0 => {
            margin.usdc_balance = margin
                .usdc_balance
                .checked_add(amount)
                .ok_or(ProgramError::ArithmeticOverflow)?;
            amount
        }
        1 => {
            if sol_price == 0 {
                return Err(err_code(BitmaeError::StaleOrInvalidOracle));
            }
            margin.sol_balance = margin
                .sol_balance
                .checked_add(amount)
                .ok_or(ProgramError::ArithmeticOverflow)?;
            ((amount as u128 * sol_price as u128) / (SIZE_SCALE as u128)) as u64
        }
        2 => {
            if jitosol_price == 0 {
                return Err(err_code(BitmaeError::StaleOrInvalidOracle));
            }
            margin.jitosol_balance = margin
                .jitosol_balance
                .checked_add(amount)
                .ok_or(ProgramError::ArithmeticOverflow)?;
            ((amount as u128 * jitosol_price as u128) / (SIZE_SCALE as u128)) as u64
        }
        _ => return Err(ProgramError::InvalidArgument),
    };

    slab.vault_balance_usd = slab
        .vault_balance_usd
        .checked_add(usd_added)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    slab.protected_principal_usd = slab
        .protected_principal_usd
        .checked_add(usd_added)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    recompute_slab_haircut(slab);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn withdraw_collateral_state(
    slab: &mut MarketSlab,
    other_slabs: &[&MarketSlab],
    margin: &mut MarginAccount,
    signer: &[u8; 32],
    using_session: bool,
    asset_kind: u8,
    amount: u64,
    sol_price: u64,
    jitosol_price: u64,
    current_slot: u64,
) -> Result<(), ProgramError> {
    if using_session {
        return Err(err_code(BitmaeError::SessionKeyCannotWithdraw));
    }
    if slab.discriminator != SLAB_MAGIC || margin.discriminator != MARGIN_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &margin.owner != signer {
        return Err(ProgramError::IncorrectAuthority);
    }
    if amount == 0 {
        return Err(ProgramError::InvalidArgument);
    }

    let cur_haircut = compute_haircut_ratio(
        slab.vault_balance_usd as u128,
        slab.protected_principal_usd as u128,
        slab.total_positive_pnl_usd as u128,
    )
    .unwrap_or(slab.haircut_ratio);
    slab.haircut_ratio = cur_haircut;

    let mut next_usdc = margin.usdc_balance;
    let mut next_sol = margin.sol_balance;
    let mut next_jito = margin.jitosol_balance;
    let mut next_warming = margin.warming_pnl_usd;
    let next_vault: u64;
    let next_principal: u64;
    let mut next_pos_pnl = slab.total_positive_pnl_usd;

    match asset_kind {
        0 => {
            let elapsed = current_slot.saturating_sub(margin.warmup_start_slot);
            let warmed_bps = compute_warmup_bps(elapsed, PNL_WARMUP_SLOTS);
            let claimable_pnl = effective_withdrawable_pnl(
                margin.warming_pnl_usd as u128,
                warmed_bps,
                cur_haircut,
            )
            .map_err(|_| ProgramError::ArithmeticOverflow)? as u64;

            let max_withdrawable = margin.usdc_balance.saturating_add(claimable_pnl);
            if amount > max_withdrawable {
                return Err(ProgramError::InsufficientFunds);
            }

            let from_principal = amount.min(margin.usdc_balance);
            next_usdc -= from_principal;
            next_principal = slab.protected_principal_usd.saturating_sub(from_principal);

            let from_pnl = amount.saturating_sub(from_principal);
            if from_pnl > 0 {
                let raw_burned = if cur_haircut == 0 {
                    0
                } else {
                    ((from_pnl as u128 * HAIRCUT_SCALE as u128)
                        .div_ceil(cur_haircut as u128))
                    .min(margin.warming_pnl_usd as u128) as u64
                };
                next_warming = margin.warming_pnl_usd.saturating_sub(raw_burned);
                next_pos_pnl = slab.total_positive_pnl_usd.saturating_sub(raw_burned);
            }

            next_vault = slab.vault_balance_usd.saturating_sub(amount);
        }
        1 => {
            if sol_price == 0 {
                return Err(err_code(BitmaeError::StaleOrInvalidOracle));
            }
            next_sol = margin
                .sol_balance
                .checked_sub(amount)
                .ok_or(ProgramError::InsufficientFunds)?;
            let usd_removed =
                ((amount as u128 * sol_price as u128) / (SIZE_SCALE as u128)) as u64;
            next_vault = slab.vault_balance_usd.saturating_sub(usd_removed);
            next_principal = slab.protected_principal_usd.saturating_sub(usd_removed);
        }
        2 => {
            if jitosol_price == 0 {
                return Err(err_code(BitmaeError::StaleOrInvalidOracle));
            }
            next_jito = margin
                .jitosol_balance
                .checked_sub(amount)
                .ok_or(ProgramError::InsufficientFunds)?;
            let usd_removed =
                ((amount as u128 * jitosol_price as u128) / (SIZE_SCALE as u128)) as u64;
            next_vault = slab.vault_balance_usd.saturating_sub(usd_removed);
            next_principal = slab.protected_principal_usd.saturating_sub(usd_removed);
        }
        _ => return Err(ProgramError::InvalidArgument),
    }

    let next_haircut = compute_haircut_ratio(
        next_vault as u128,
        next_principal as u128,
        next_pos_pnl as u128,
    )
    .unwrap_or(cur_haircut);

    // Verify cross-market margin health BEFORE committing any mutation
    let health = evaluate_account_margin_with_balances(
        slab,
        other_slabs,
        margin,
        next_usdc,
        next_sol,
        next_jito,
        next_warming,
        next_haircut,
        sol_price,
        jitosol_price,
        0,
    )?;
    if !health.is_initial_healthy {
        return Err(err_code(BitmaeError::InsufficientMargin));
    }

    margin.usdc_balance = next_usdc;
    margin.sol_balance = next_sol;
    margin.jitosol_balance = next_jito;
    margin.warming_pnl_usd = next_warming;
    slab.vault_balance_usd = next_vault;
    slab.protected_principal_usd = next_principal;
    slab.total_positive_pnl_usd = next_pos_pnl;
    slab.haircut_ratio = next_haircut;

    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn register_session_key_state(
    margin: &mut MarginAccount,
    session: &mut SessionKey,
    owner: [u8; 32],
    delegate: [u8; 32],
    max_notional_usd: u64,
    max_cumulative_notional_usd: u64,
    max_leverage: u16,
    allowed_markets_bitmap: u64,
    ttl_slots: u64,
    current_slot: u64,
    auth_mode: u8,
    passkey_pubkey: [u8; 33],
    session_bump: u8,
    margin_bump: u8,
) -> Result<(), ProgramError> {
    if max_notional_usd == 0
        || max_cumulative_notional_usd < max_notional_usd
        || max_leverage == 0
        || ttl_slots == 0
        || auth_mode > 1
    {
        return Err(ProgramError::InvalidArgument);
    }
    if margin.discriminator != MARGIN_MAGIC {
        *margin = bytemuck::Zeroable::zeroed();
        margin.discriminator = MARGIN_MAGIC;
        margin.version = ACCOUNT_VERSION;
        margin.bump = margin_bump;
        margin.is_cross = 1;
        margin.owner = owner;
    } else if margin.owner != owner {
        return Err(ProgramError::IncorrectAuthority);
    }

    if auth_mode == 1 {
        if passkey_pubkey[0] != 0x02 && passkey_pubkey[0] != 0x03 {
            return Err(err_code(BitmaeError::InvalidPasskeyProof));
        }
        if margin.has_passkey != 0 {
            if margin.passkey_parity != passkey_pubkey[0]
                || margin.passkey_x != passkey_pubkey[1..33]
            {
                return Err(err_code(BitmaeError::PasskeyMismatch));
            }
        } else {
            margin.has_passkey = 1;
            margin.passkey_parity = passkey_pubkey[0];
            margin.passkey_x.copy_from_slice(&passkey_pubkey[1..33]);
        }
        margin.passkey_nonce = margin
            .passkey_nonce
            .checked_add(1)
            .ok_or(ProgramError::ArithmeticOverflow)?;
    }

    *session = SessionKey {
        discriminator: SESSION_MAGIC,
        version: ACCOUNT_VERSION,
        can_withdraw: 0, // Hard invariant: session keys NEVER withdraw
        revoked: 0,
        auth_mode,
        max_leverage,
        bump: session_bump,
        _pad0: 0,
        owner,
        delegate,
        max_notional_usd,
        max_cumulative_notional_usd,
        allowed_markets_bitmap,
        expiry_slot: current_slot.saturating_add(ttl_slots),
        created_slot: current_slot,
        orders_placed: 0,
        notional_spent_usd: 0,
    };
    Ok(())
}

pub fn revoke_session_key_state(
    session: &mut SessionKey,
    owner: &[u8; 32],
) -> Result<(), ProgramError> {
    if session.discriminator != SESSION_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &session.owner != owner {
        return Err(ProgramError::IncorrectAuthority);
    }
    session.revoked = 1;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OrderExecutionSummary {
    pub filled_base: u64,
    pub resting_base: u64,
    pub avg_exec_price: u64,
    pub order_id: u64,
    pub fee_usd: u64,
    pub haircut_ratio: u64,
}

#[allow(clippy::too_many_arguments)]
pub fn place_order_state(
    slab: &mut MarketSlab,
    other_slabs: &[&MarketSlab],
    margin: &mut MarginAccount,
    mut session: Option<&mut SessionKey>,
    signer: &[u8; 32],
    side: u8,       // 0 = Long/Buy, 1 = Short/Sell
    order_type: u8, // 0 = Market, 1 = Limit
    tif: u8,        // 0 = GTC, 1 = ALO, 2 = IOC
    reduce_only: u8,
    leverage: u16,
    is_cross: u8,
    limit_price: u64,
    size_base: u64,
    oracle_price: u64,
    oracle_conf: u64,
    sol_price: u64,
    jitosol_price: u64,
    tp_price: u64,
    sl_price: u64,
    current_ts: i64,
    current_slot: u64,
    matcher_quote_override: Option<MatcherQuoteReturn>,
) -> Result<OrderExecutionSummary, ProgramError> {
    if slab.discriminator != SLAB_MAGIC || margin.discriminator != MARGIN_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if slab.is_settled != 0 {
        return Err(err_code(BitmaeError::MarketAlreadySettled));
    }
    if size_base == 0 || side > 1 || order_type > 1 || tif > 2 || leverage == 0 || leverage > slab.max_leverage {
        return Err(ProgramError::InvalidArgument);
    }

    let kind = MarketKind::from_u8(slab.market_kind).map_err(|_| err_code(BitmaeError::InvalidMarketKind))?;
    let clean_oracle = normalize_market_price(kind, oracle_price)
        .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?;

    // Authenticate signer: either root owner OR valid trade-only SessionKey
    if &margin.owner != signer {
        let sess = session.as_mut().ok_or(ProgramError::IncorrectAuthority)?;
        validate_session_for_order(
            sess,
            &margin.owner,
            signer,
            slab.market_id,
            leverage,
            size_base,
            clean_oracle,
            current_slot,
        )?;
    }

    // Advance O(1) crankless cumulative funding before touching positions
    advance_slab_funding(slab, clean_oracle, oracle_conf, current_ts)?;

    // Locate or allocate position slot and settle accrued funding lazily
    let slot_idx = find_or_alloc_position_slot(margin, slab.market_id, is_cross, leverage, slab)?;
    settle_slot_funding(slab, margin, slot_idx, sol_price, jitosol_price, current_slot)?;
    let prev_size = margin.positions[slot_idx].size_signed;

    // Enforce Post-Only (ALO) non-crossing rule
    if order_type == 1 && tif == 1 {
        let check_px = normalize_market_price(kind, limit_price)
            .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?;
        if order_would_cross_book(slab, side, check_px) {
            return Err(err_code(BitmaeError::PostOnlyWouldCross));
        }
    }

    let is_buy = side == 0;
    let mut remaining = size_base;
    let mut total_filled: u64 = 0;
    let mut weighted_px_sum: u128 = 0;

    // 1. Match against opposite resting Slab orders (price-time priority + self-trade prevention)
    let limit_bound = if order_type == 1 {
        normalize_market_price(kind, limit_price)
            .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?
    } else if is_buy {
        u64::MAX
    } else {
        0
    };

    while remaining > 0 {
        let Some((best_idx, best_px)) = find_best_opposite_order(slab, is_buy, limit_bound) else {
            break;
        };

        let (maker_owner, ord_id, ord_side, take) = {
            let opp_book = if is_buy { &slab.asks } else { &slab.bids };
            let ord = &opp_book[best_idx];
            if ord.owner == margin.owner {
                return Err(err_code(BitmaeError::SelfTradePrevented));
            }
            (ord.owner, ord.order_id, ord.side, remaining.min(ord.size_base))
        };

        record_maker_fill_event(slab, ord_id, maker_owner, best_px, take, ord_side)?;

        {
            let opp_book = if is_buy { &mut slab.asks } else { &mut slab.bids };
            let ord = &mut opp_book[best_idx];
            ord.size_base -= take;
            if ord.size_base == 0 {
                ord.active = 0;
                if is_buy {
                    slab.ask_count = slab.ask_count.saturating_sub(1);
                } else {
                    slab.bid_count = slab.bid_count.saturating_sub(1);
                }
            }
        }

        remaining -= take;
        total_filled += take;
        weighted_px_sum = weighted_px_sum
            .checked_add((take as u128) * (best_px as u128))
            .ok_or(ProgramError::ArithmeticOverflow)?;
    }

    // 2. For Market or IOC orders with remaining size, fill against verified Prop-AMM CPI matcher
    if remaining > 0 && (order_type == 0 || tif == 2) {
        let prop_px = if let Some(q) = matcher_quote_override {
            q.exec_price
        } else {
            quote_prop_amm(
                clean_oracle,
                oracle_conf,
                0,
                10_000 * SIZE_SCALE,
                5,
                45,
                10_000,
                is_buy,
                remaining,
            )
            .map_err(|_| ProgramError::InvalidArgument)?
            .exec_price
        };
        let prop_clean = normalize_market_price(kind, prop_px)
            .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?;

        let acceptable = order_type == 0
            || (is_buy && prop_clean <= limit_bound)
            || (!is_buy && prop_clean >= limit_bound);
        if acceptable {
            total_filled += remaining;
            weighted_px_sum = weighted_px_sum
                .checked_add((remaining as u128) * (prop_clean as u128))
                .ok_or(ProgramError::ArithmeticOverflow)?;
            remaining = 0;
        }
    }

    // 3. Apply fills to PositionSlot + OI + solvent waterfall fee/loss debit BEFORE reserving new resting order
    let avg_exec_price = if total_filled > 0 {
        (weighted_px_sum / (total_filled as u128)) as u64
    } else {
        clean_oracle
    };

    let mut fee_usd = 0u64;
    if total_filled > 0 {
        let filled_i64 = i64::try_from(total_filled).map_err(|_| ProgramError::ArithmeticOverflow)?;
        let delta_signed = if is_buy { filled_i64 } else { -filled_i64 };

        if reduce_only != 0
            && (prev_size == 0
                || prev_size.signum() == delta_signed.signum()
                || delta_signed.abs() > prev_size.abs())
        {
            return Err(ProgramError::InvalidArgument);
        }

        let fill_notional = compute_notional_usd(delta_signed, avg_exec_price)
            .map_err(|_| ProgramError::ArithmeticOverflow)?;
        fee_usd = ((fill_notional * (slab.taker_fee_bps as u128)) / BPS_DIVISOR) as u64;
        let fee_bad_debt =
            debit_loss_with_waterfall(slab, margin, fee_usd, sol_price, jitosol_price)?;
        let collected_fee = fee_usd.saturating_sub(fee_bad_debt);
        slab.insurance_fund_usd = slab.insurance_fund_usd.saturating_add(collected_fee / 5);
        margin.total_volume_usd = margin.total_volume_usd.saturating_add(fill_notional as u64);
        slab.total_trades = slab.total_trades.saturating_add(1);
        slab.mark_price = avg_exec_price;

        apply_fill_to_position_and_oi(
            slab,
            margin,
            slot_idx,
            delta_signed,
            avg_exec_price,
            is_cross,
            leverage,
            tp_price,
            sl_price,
            sol_price,
            jitosol_price,
            current_slot,
        )?;
    }

    // 4. For Limit GTC/ALO with remaining unfilled size, enforce IMR across open orders + positions before resting
    let mut order_id = 0u64;
    let mut resting = 0u64;
    if remaining > 0 && order_type == 1 && tif != 2 && reduce_only == 0 {
        let rest_px = normalize_market_price(kind, limit_price)
            .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?;
        let rest_notional = compute_notional_usd(remaining as i64, rest_px)
            .map_err(|_| ProgramError::ArithmeticOverflow)?;
        recompute_slab_haircut(slab);
        let rest_health = evaluate_account_margin(
            slab,
            other_slabs,
            margin,
            sol_price,
            jitosol_price,
            rest_notional,
        )?;
        if !rest_health.is_initial_healthy {
            return Err(err_code(BitmaeError::InsufficientMargin));
        }

        order_id = insert_resting_order(slab, margin.owner, side, tif, reduce_only, rest_px, remaining)?;
        let rest_u64 = u64::try_from(rest_notional).unwrap_or(u64::MAX);
        margin.open_order_notional_usd = margin.open_order_notional_usd.saturating_add(rest_u64);
        resting = remaining;
    }

    recompute_slab_haircut(slab);

    let new_abs = margin.positions[slot_idx].size_signed.abs();
    let prev_abs = prev_size.abs();
    if new_abs > prev_abs {
        let health = evaluate_account_margin(slab, other_slabs, margin, sol_price, jitosol_price, 0)?;
        if !health.is_initial_healthy {
            return Err(err_code(BitmaeError::InsufficientMargin));
        }
    }

    if let Some(sess) = session {
        let order_notional = compute_notional_usd(size_base as i64, clean_oracle)
            .map_err(|_| ProgramError::ArithmeticOverflow)? as u64;
        sess.orders_placed = sess.orders_placed.saturating_add(1);
        sess.notional_spent_usd = sess.notional_spent_usd.saturating_add(order_notional);
    }

    Ok(OrderExecutionSummary {
        filled_base: total_filled,
        resting_base: resting,
        avg_exec_price,
        order_id,
        fee_usd,
        haircut_ratio: slab.haircut_ratio,
    })
}

pub fn cancel_order_state(
    slab: &mut MarketSlab,
    margin: &mut MarginAccount,
    session: Option<&SessionKey>,
    signer: &[u8; 32],
    order_id: u64,
    current_slot: u64,
) -> Result<(), ProgramError> {
    if slab.discriminator != SLAB_MAGIC || margin.discriminator != MARGIN_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &margin.owner != signer {
        let sess = session.ok_or(ProgramError::IncorrectAuthority)?;
        validate_session_for_cancel(sess, &margin.owner, signer, slab.market_id, current_slot)?;
    }

    for ord in slab.bids.iter_mut() {
        if ord.active != 0 && ord.order_id == order_id {
            if ord.owner != margin.owner {
                return Err(ProgramError::IncorrectAuthority);
            }
            let rel = compute_notional_usd(ord.size_base as i64, ord.price).unwrap_or(0) as u64;
            margin.open_order_notional_usd = margin.open_order_notional_usd.saturating_sub(rel);
            ord.active = 0;
            slab.bid_count = slab.bid_count.saturating_sub(1);
            return Ok(());
        }
    }
    for ord in slab.asks.iter_mut() {
        if ord.active != 0 && ord.order_id == order_id {
            if ord.owner != margin.owner {
                return Err(ProgramError::IncorrectAuthority);
            }
            let rel = compute_notional_usd(ord.size_base as i64, ord.price).unwrap_or(0) as u64;
            margin.open_order_notional_usd = margin.open_order_notional_usd.saturating_sub(rel);
            ord.active = 0;
            slab.ask_count = slab.ask_count.saturating_sub(1);
            return Ok(());
        }
    }
    Err(err_code(BitmaeError::OrderNotFound))
}

pub fn cancel_all_orders_state(
    slab: &mut MarketSlab,
    margin: &mut MarginAccount,
    session: Option<&SessionKey>,
    signer: &[u8; 32],
    current_slot: u64,
) -> Result<u16, ProgramError> {
    if slab.discriminator != SLAB_MAGIC || margin.discriminator != MARGIN_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &margin.owner != signer {
        let sess = session.ok_or(ProgramError::IncorrectAuthority)?;
        validate_session_for_cancel(sess, &margin.owner, signer, slab.market_id, current_slot)?;
    }

    let mut cancelled = 0u16;
    for ord in slab.bids.iter_mut() {
        if ord.active != 0 && ord.owner == margin.owner {
            let rel = compute_notional_usd(ord.size_base as i64, ord.price).unwrap_or(0) as u64;
            margin.open_order_notional_usd = margin.open_order_notional_usd.saturating_sub(rel);
            ord.active = 0;
            slab.bid_count = slab.bid_count.saturating_sub(1);
            cancelled += 1;
        }
    }
    for ord in slab.asks.iter_mut() {
        if ord.active != 0 && ord.owner == margin.owner {
            let rel = compute_notional_usd(ord.size_base as i64, ord.price).unwrap_or(0) as u64;
            margin.open_order_notional_usd = margin.open_order_notional_usd.saturating_sub(rel);
            ord.active = 0;
            slab.ask_count = slab.ask_count.saturating_sub(1);
            cancelled += 1;
        }
    }
    Ok(cancelled)
}

pub fn settle_maker_fills_state(
    slab: &mut MarketSlab,
    maker_margin: &mut MarginAccount,
    sol_price: u64,
    jitosol_price: u64,
    current_slot: u64,
) -> Result<u16, ProgramError> {
    if slab.discriminator != SLAB_MAGIC || maker_margin.discriminator != MARGIN_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }

    let mut settled_count = 0u16;
    for i in 0..MAX_PENDING_FILLS {
        let ev = slab.pending_fills[i];
        if ev.settled != 0 || ev.order_id == 0 || ev.maker != maker_margin.owner {
            continue;
        }

        let slot_idx =
            find_or_alloc_position_slot(maker_margin, slab.market_id, 1, slab.max_leverage, slab)?;
        settle_slot_funding(slab, maker_margin, slot_idx, sol_price, jitosol_price, current_slot)?;

        let size_i64 =
            i64::try_from(ev.fill_size_base).map_err(|_| ProgramError::ArithmeticOverflow)?;
        let delta_signed = if ev.side == 0 { size_i64 } else { -size_i64 };
        let fill_notional = compute_notional_usd(size_i64, ev.fill_price)
            .map_err(|_| ProgramError::ArithmeticOverflow)?;

        maker_margin.open_order_notional_usd = maker_margin
            .open_order_notional_usd
            .saturating_sub(fill_notional as u64);
        maker_margin.total_volume_usd = maker_margin
            .total_volume_usd
            .saturating_add(fill_notional as u64);

        let lev = maker_margin.positions[slot_idx].leverage.max(1);
        let is_cross = maker_margin.positions[slot_idx].is_cross;
        let tp = maker_margin.positions[slot_idx].tp_price;
        let sl = maker_margin.positions[slot_idx].sl_price;

        apply_fill_to_position_and_oi(
            slab,
            maker_margin,
            slot_idx,
            delta_signed,
            ev.fill_price,
            is_cross,
            lev,
            tp,
            sl,
            sol_price,
            jitosol_price,
            current_slot,
        )?;

        if slab.maker_rebate_bps > 0 {
            let rebate = ((fill_notional * (slab.maker_rebate_bps as u128)) / BPS_DIVISOR) as u64;
            if rebate > 0 {
                maker_margin.warming_pnl_usd = maker_margin.warming_pnl_usd.saturating_add(rebate);
                maker_margin.warmup_start_slot = current_slot;
                slab.total_positive_pnl_usd = slab.total_positive_pnl_usd.saturating_add(rebate);
            }
        }

        slab.pending_fills[i].settled = 1;
        slab.pending_fills[i].order_id = 0;
        slab.pending_fill_count = slab.pending_fill_count.saturating_sub(1);
        settled_count += 1;
    }

    recompute_slab_haircut(slab);
    Ok(settled_count)
}

#[allow(clippy::too_many_arguments)]
pub fn liquidate_account_state(
    slab: &mut MarketSlab,
    other_slabs: &[&MarketSlab],
    target_margin: &mut MarginAccount,
    mut keeper_margin: Option<&mut MarginAccount>,
    mark_price: u64,
    sol_price: u64,
    jitosol_price: u64,
    current_ts: i64,
    current_slot: u64,
) -> Result<u64, ProgramError> {
    if slab.discriminator != SLAB_MAGIC || target_margin.discriminator != MARGIN_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    let kind = MarketKind::from_u8(slab.market_kind).map_err(|_| err_code(BitmaeError::InvalidMarketKind))?;
    let clean_mark = normalize_market_price(kind, mark_price)
        .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?;
    slab.mark_price = clean_mark;
    advance_slab_funding(slab, clean_mark, slab.oracle_conf, current_ts)?;

    let slot_idx = find_existing_slot(target_margin, slab.market_id)
        .ok_or(err_code(BitmaeError::OrderNotFound))?;
    settle_slot_funding(
        slab,
        target_margin,
        slot_idx,
        sol_price,
        jitosol_price,
        current_slot,
    )?;

    recompute_slab_haircut(slab);
    let health =
        evaluate_account_margin(slab, other_slabs, target_margin, sol_price, jitosol_price, 0)?;
    if !health.is_liquidatable {
        return Err(err_code(BitmaeError::NotLiquidatable));
    }

    let pos_size = target_margin.positions[slot_idx].size_signed;
    let balances = CollateralBalances {
        usdc: target_margin.usdc_balance,
        sol: target_margin.sol_balance,
        jitosol: target_margin.jitosol_balance,
    };
    let prices = CollateralPrices {
        usdc_price: PRICE_SCALE,
        sol_price,
        jitosol_price,
    };

    let usdc_deficit = if health.equity_usd < 0 {
        (-health.equity_usd) as u64
    } else {
        0
    };

    let plan = compute_partial_liquidation(
        pos_size,
        clean_mark,
        health.equity_usd,
        slab.mmr_bps,
        balances,
        prices,
        usdc_deficit,
    )
    .map_err(|_| err_code(BitmaeError::NotLiquidatable))?;

    let close_i64 =
        i64::try_from(plan.close_size_base).map_err(|_| ProgramError::ArithmeticOverflow)?;
    let close_signed = if pos_size > 0 { -close_i64 } else { close_i64 };

    apply_fill_to_position_and_oi(
        slab,
        target_margin,
        slot_idx,
        close_signed,
        clean_mark,
        target_margin.positions[slot_idx].is_cross,
        target_margin.positions[slot_idx].leverage,
        target_margin.positions[slot_idx].tp_price,
        target_margin.positions[slot_idx].sl_price,
        sol_price,
        jitosol_price,
        current_slot,
    )?;

    let bounty = plan.keeper_bounty_usd as u64;
    let ins_fee = plan.insurance_fee_usd as u64;
    let total_penalty = bounty.saturating_add(ins_fee);
    let penalty_bad_debt =
        debit_loss_with_waterfall(slab, target_margin, total_penalty, sol_price, jitosol_price)?;
    let collected = total_penalty.saturating_sub(penalty_bad_debt);

    let actual_bounty = bounty.min(collected);
    let actual_ins = collected.saturating_sub(actual_bounty);
    slab.insurance_fund_usd = slab.insurance_fund_usd.saturating_add(actual_ins);

    if let Some(ref mut keeper) = keeper_margin {
        if keeper.discriminator != MARGIN_MAGIC {
            return Err(err_code(BitmaeError::InvalidMagic));
        }
        keeper.usdc_balance = keeper.usdc_balance.saturating_add(actual_bounty);
        slab.protected_principal_usd = slab.protected_principal_usd.saturating_add(actual_bounty);
    }

    recompute_slab_haircut(slab);
    Ok(plan.close_size_base)
}

pub fn update_bounded_oracle_state(
    slab: &mut MarketSlab,
    authority: &[u8; 32],
    new_price: u64,
    current_ts: i64,
) -> Result<u64, ProgramError> {
    if slab.discriminator != SLAB_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &slab.authority != authority {
        return Err(ProgramError::IncorrectAuthority);
    }
    if slab.market_kind != MarketKind::BoundedOutcomePerp as u8 {
        return Err(err_code(BitmaeError::InvalidMarketKind));
    }
    if slab.is_settled != 0 {
        return Err(err_code(BitmaeError::MarketAlreadySettled));
    }
    let clean = normalize_market_price(MarketKind::BoundedOutcomePerp, new_price)
        .map_err(|_| err_code(BitmaeError::StaleOrInvalidOracle))?;
    if slab.oracle_price > 0 && clean.abs_diff(slab.oracle_price) > MAX_BOUNDED_STEP_DELTA {
        return Err(err_code(BitmaeError::StaleOrInvalidOracle));
    }
    advance_slab_funding(slab, clean, slab.oracle_conf, current_ts)?;
    slab.mark_price = clean;
    Ok(clean)
}

pub fn settle_bounded_market_state(
    slab: &mut MarketSlab,
    authority: &[u8; 32],
    outcome_yes: bool,
    current_ts: i64,
) -> Result<u64, ProgramError> {
    if slab.discriminator != SLAB_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &slab.authority != authority {
        return Err(ProgramError::IncorrectAuthority);
    }
    if slab.market_kind != MarketKind::BoundedOutcomePerp as u8 {
        return Err(err_code(BitmaeError::InvalidMarketKind));
    }
    if slab.is_settled != 0 {
        return Err(err_code(BitmaeError::MarketAlreadySettled));
    }
    if slab.expiry_ts > 0 && current_ts < slab.expiry_ts {
        return Err(err_code(BitmaeError::SettlementTooEarly));
    }

    let settle_px = validate_bounded_settlement(outcome_yes);
    slab.is_settled = 1;
    slab.settlement_price = settle_px;
    slab.mark_price = settle_px;
    slab.oracle_price = settle_px;
    Ok(settle_px)
}

#[allow(clippy::too_many_arguments)]
fn validate_session_for_order(
    sess: &SessionKey,
    expected_owner: &[u8; 32],
    delegate_signer: &[u8; 32],
    market_id: u16,
    leverage: u16,
    size_base: u64,
    oracle_price: u64,
    current_slot: u64,
) -> Result<(), ProgramError> {
    if sess.discriminator != SESSION_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &sess.owner != expected_owner || &sess.delegate != delegate_signer {
        return Err(ProgramError::IncorrectAuthority);
    }
    if sess.can_withdraw != 0 {
        return Err(err_code(BitmaeError::SessionKeyCannotWithdraw));
    }
    if sess.revoked != 0 {
        return Err(err_code(BitmaeError::SessionKeyRevoked));
    }
    if current_slot > sess.expiry_slot {
        return Err(err_code(BitmaeError::SessionKeyExpired));
    }
    if leverage > sess.max_leverage {
        return Err(err_code(BitmaeError::SessionLeverageExceeded));
    }
    if market_id < 64 && (sess.allowed_markets_bitmap & (1u64 << market_id)) == 0 {
        return Err(err_code(BitmaeError::SessionMarketUnauthorized));
    }
    let notional = compute_notional_usd(size_base as i64, oracle_price)
        .map_err(|_| ProgramError::ArithmeticOverflow)?;
    if notional > (sess.max_notional_usd as u128) {
        return Err(err_code(BitmaeError::SessionNotionalExceeded));
    }
    let next_cum = (sess.notional_spent_usd as u128)
        .checked_add(notional)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    if next_cum > (sess.max_cumulative_notional_usd as u128) {
        return Err(err_code(BitmaeError::SessionCumulativeNotionalExceeded));
    }
    Ok(())
}

fn validate_session_for_cancel(
    sess: &SessionKey,
    expected_owner: &[u8; 32],
    delegate_signer: &[u8; 32],
    market_id: u16,
    current_slot: u64,
) -> Result<(), ProgramError> {
    if sess.discriminator != SESSION_MAGIC {
        return Err(err_code(BitmaeError::InvalidMagic));
    }
    if &sess.owner != expected_owner || &sess.delegate != delegate_signer {
        return Err(ProgramError::IncorrectAuthority);
    }
    if sess.can_withdraw != 0 {
        return Err(err_code(BitmaeError::SessionKeyCannotWithdraw));
    }
    if sess.revoked != 0 {
        return Err(err_code(BitmaeError::SessionKeyRevoked));
    }
    if current_slot > sess.expiry_slot {
        return Err(err_code(BitmaeError::SessionKeyExpired));
    }
    if market_id < 64 && (sess.allowed_markets_bitmap & (1u64 << market_id)) == 0 {
        return Err(err_code(BitmaeError::SessionMarketUnauthorized));
    }
    Ok(())
}

fn advance_slab_funding(
    slab: &mut MarketSlab,
    oracle_price: u64,
    oracle_conf: u64,
    current_ts: i64,
) -> Result<(), ProgramError> {
    slab.oracle_price = oracle_price;
    slab.oracle_conf = oracle_conf;
    slab.last_oracle_ts = current_ts;
    if slab.last_funding_ts == 0 {
        slab.last_funding_ts = current_ts;
        return Ok(());
    }
    if current_ts > slab.last_funding_ts {
        let dt = current_ts - slab.last_funding_ts;
        let step = advance_cumulative_funding(
            slab.cum_funding_long(),
            slab.cum_funding_short(),
            slab.mark_price.max(1),
            oracle_price,
            dt,
        )
        .map_err(|_| ProgramError::ArithmeticOverflow)?;
        slab.set_cum_funding_long(step.new_cum_long);
        slab.set_cum_funding_short(step.new_cum_short);
        slab.last_funding_ts = current_ts;
    }
    Ok(())
}

fn find_existing_slot(margin: &MarginAccount, market_id: u16) -> Option<usize> {
    margin
        .positions
        .iter()
        .position(|p| p.active != 0 && p.market_id == market_id)
}

fn find_or_alloc_position_slot(
    margin: &mut MarginAccount,
    market_id: u16,
    is_cross: u8,
    leverage: u16,
    slab: &MarketSlab,
) -> Result<usize, ProgramError> {
    if let Some(idx) = find_existing_slot(margin, market_id) {
        return Ok(idx);
    }
    let idx = margin
        .positions
        .iter()
        .position(|p| p.active == 0)
        .ok_or_else(|| err_code(BitmaeError::MaxPositionsReached))?;

    margin.positions[idx] = bytemuck::Zeroable::zeroed();
    margin.positions[idx].market_id = market_id;
    margin.positions[idx].active = 1;
    margin.positions[idx].is_cross = is_cross;
    margin.positions[idx].leverage = leverage;
    margin.positions[idx].set_entry_cum_funding(slab.cum_funding_long());
    margin.active_positions = margin.active_positions.saturating_add(1);
    Ok(idx)
}

fn settle_slot_funding(
    slab: &mut MarketSlab,
    margin: &mut MarginAccount,
    slot_idx: usize,
    sol_price: u64,
    jitosol_price: u64,
    current_slot: u64,
) -> Result<(), ProgramError> {
    let size_signed = margin.positions[slot_idx].size_signed;
    if size_signed != 0 {
        let funding_pnl = settle_position_funding(
            size_signed,
            margin.positions[slot_idx].entry_cum_funding(),
            slab.cum_funding_long(),
            slab.cum_funding_short(),
        )
        .map_err(|_| ProgramError::ArithmeticOverflow)?;
        let delta_i64 = i64::try_from(funding_pnl).map_err(|_| ProgramError::ArithmeticOverflow)?;

        if delta_i64 > 0 {
            let pos = delta_i64 as u64;
            margin.realized_pnl_usd = margin.realized_pnl_usd.saturating_add(delta_i64);
            margin.warming_pnl_usd = margin.warming_pnl_usd.saturating_add(pos);
            margin.warmup_start_slot = current_slot;
            slab.total_positive_pnl_usd = slab.total_positive_pnl_usd.saturating_add(pos);
            if margin.positions[slot_idx].is_cross == 0 {
                margin.positions[slot_idx].isolated_margin_usd =
                    margin.positions[slot_idx].isolated_margin_usd.saturating_add(pos);
            }
        } else if delta_i64 < 0 {
            let loss = delta_i64.unsigned_abs();
            margin.realized_pnl_usd = margin.realized_pnl_usd.saturating_add(delta_i64);
            if margin.positions[slot_idx].is_cross == 0 {
                margin.positions[slot_idx].isolated_margin_usd =
                    margin.positions[slot_idx].isolated_margin_usd.saturating_sub(loss);
            }
            let _ = debit_loss_with_waterfall(slab, margin, loss, sol_price, jitosol_price)?;
        }
    }

    let idx_now = if size_signed >= 0 {
        slab.cum_funding_long()
    } else {
        slab.cum_funding_short()
    };
    margin.positions[slot_idx].set_entry_cum_funding(idx_now);
    Ok(())
}

fn order_would_cross_book(slab: &MarketSlab, side: u8, price: u64) -> bool {
    if side == 0 {
        slab.asks.iter().any(|o| o.active != 0 && o.price <= price)
    } else {
        slab.bids.iter().any(|o| o.active != 0 && o.price >= price)
    }
}

fn find_best_opposite_order(
    slab: &MarketSlab,
    is_buy: bool,
    limit_bound: u64,
) -> Option<(usize, u64)> {
    let mut best: Option<(usize, u64, u64)> = None;
    let book = if is_buy { &slab.asks } else { &slab.bids };
    for (idx, ord) in book.iter().enumerate() {
        if ord.active == 0 || ord.size_base == 0 {
            continue;
        }
        let crosses = if is_buy {
            ord.price <= limit_bound
        } else {
            ord.price >= limit_bound
        };
        if !crosses {
            continue;
        }
        let better = match best {
            None => true,
            Some((_, b_px, b_id)) => {
                if is_buy {
                    ord.price < b_px || (ord.price == b_px && ord.order_id < b_id)
                } else {
                    ord.price > b_px || (ord.price == b_px && ord.order_id < b_id)
                }
            }
        };
        if better {
            best = Some((idx, ord.price, ord.order_id));
        }
    }
    best.map(|(i, px, _)| (i, px))
}

fn record_maker_fill_event(
    slab: &mut MarketSlab,
    order_id: u64,
    maker: [u8; 32],
    fill_price: u64,
    fill_size_base: u64,
    side: u8,
) -> Result<(), ProgramError> {
    let idx = slab
        .pending_fills
        .iter()
        .position(|f| f.order_id == 0 || f.settled != 0)
        .ok_or_else(|| err_code(BitmaeError::FillQueueFull))?;
    slab.pending_fills[idx] = MakerFillEvent {
        order_id,
        maker,
        fill_price,
        fill_size_base,
        side,
        settled: 0,
        _pad: [0u8; 6],
    };
    slab.pending_fill_count = slab.pending_fill_count.saturating_add(1);
    Ok(())
}

fn insert_resting_order(
    slab: &mut MarketSlab,
    owner: [u8; 32],
    side: u8,
    tif: u8,
    reduce_only: u8,
    price: u64,
    size_base: u64,
) -> Result<u64, ProgramError> {
    let order_id = slab.next_order_id;
    slab.next_order_id = slab.next_order_id.saturating_add(1);
    let book = if side == 0 { &mut slab.bids } else { &mut slab.asks };
    let empty_idx = book
        .iter()
        .position(|o| o.active == 0)
        .ok_or_else(|| err_code(BitmaeError::BookFull))?;
    book[empty_idx] = BookOrder {
        order_id,
        price,
        size_base,
        owner,
        side,
        tif,
        reduce_only,
        active: 1,
        _pad: [0u8; 4],
    };
    if side == 0 {
        slab.bid_count = slab.bid_count.saturating_add(1);
    } else {
        slab.ask_count = slab.ask_count.saturating_add(1);
    }
    Ok(order_id)
}

#[allow(clippy::too_many_arguments)]
fn apply_fill_to_position_and_oi(
    slab: &mut MarketSlab,
    margin: &mut MarginAccount,
    slot_idx: usize,
    delta_signed: i64,
    exec_price: u64,
    is_cross: u8,
    leverage: u16,
    tp_price: u64,
    sl_price: u64,
    sol_price: u64,
    jitosol_price: u64,
    current_slot: u64,
) -> Result<(), ProgramError> {
    let (prev, prev_entry) = {
        let slot = &margin.positions[slot_idx];
        (slot.size_signed, slot.entry_price)
    };

    if prev > 0 {
        slab.oi_long_base = slab.oi_long_base.saturating_sub(prev as u64);
    } else if prev < 0 {
        slab.oi_short_base = slab.oi_short_base.saturating_sub(prev.unsigned_abs());
    }

    let next = prev
        .checked_add(delta_signed)
        .ok_or(ProgramError::ArithmeticOverflow)?;

    if prev == 0 || prev.signum() == delta_signed.signum() {
        let prev_abs = prev.unsigned_abs() as u128;
        let add_abs = delta_signed.unsigned_abs() as u128;
        let next_abs = next.unsigned_abs() as u128;
        let num = prev_abs * (prev_entry as u128) + add_abs * (exec_price as u128);
        margin.positions[slot_idx].entry_price = if next_abs > 0 {
            (num / next_abs) as u64
        } else {
            exec_price
        };
    } else {
        let closed_abs = prev.unsigned_abs().min(delta_signed.unsigned_abs());
        let closed_signed = if prev > 0 {
            closed_abs as i64
        } else {
            -(closed_abs as i64)
        };
        let realized = compute_position_pnl(closed_signed, prev_entry, exec_price)
            .map_err(|_| ProgramError::ArithmeticOverflow)?;
        let realized_i64 = i64::try_from(realized).map_err(|_| ProgramError::ArithmeticOverflow)?;
        margin.realized_pnl_usd = margin.realized_pnl_usd.saturating_add(realized_i64);

        if realized_i64 >= 0 {
            // Winning PnL enters warming junior claim pool ONLY — never immediate withdrawable principal
            let pos = realized_i64 as u64;
            margin.warming_pnl_usd = margin.warming_pnl_usd.saturating_add(pos);
            margin.warmup_start_slot = current_slot;
            slab.total_positive_pnl_usd = slab.total_positive_pnl_usd.saturating_add(pos);
        } else {
            let _ = debit_loss_with_waterfall(
                slab,
                margin,
                realized_i64.unsigned_abs(),
                sol_price,
                jitosol_price,
            )?;
        }

        if next != 0 && next.signum() != prev.signum() {
            margin.positions[slot_idx].entry_price = exec_price;
        }
    }

    let slot = &mut margin.positions[slot_idx];
    slot.size_signed = next;
    slot.is_cross = is_cross;
    slot.leverage = leverage;
    if tp_price > 0 {
        slot.tp_price = tp_price;
    }
    if sl_price > 0 {
        slot.sl_price = sl_price;
    }

    if next == 0 {
        slot.active = 0;
        slot.entry_price = 0;
        margin.active_positions = margin.active_positions.saturating_sub(1);
    } else if next > 0 {
        slab.oi_long_base = slab.oi_long_base.saturating_add(next as u64);
        slot.set_entry_cum_funding(slab.cum_funding_long());
    } else {
        slab.oi_short_base = slab.oi_short_base.saturating_add(next.unsigned_abs());
        slot.set_entry_cum_funding(slab.cum_funding_short());
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn evaluate_account_margin_with_balances(
    slab: &MarketSlab,
    other_slabs: &[&MarketSlab],
    margin: &MarginAccount,
    usdc_balance: u64,
    sol_balance: u64,
    jitosol_balance: u64,
    warming_pnl_usd: u64,
    haircut_ratio: u64,
    sol_price: u64,
    jitosol_price: u64,
    additional_order_notional_usd: u128,
) -> Result<MarginHealth, ProgramError> {
    let valuation = evaluate_collateral(
        CollateralBalances {
            usdc: usdc_balance,
            sol: sol_balance,
            jitosol: jitosol_balance,
        },
        CollateralPrices {
            usdc_price: PRICE_SCALE,
            sol_price,
            jitosol_price,
        },
    )
    .map_err(|_| ProgramError::ArithmeticOverflow)?;

    let eff_warming = effective_withdrawable_pnl(
        warming_pnl_usd as u128,
        BPS_DIVISOR as u64,
        haircut_ratio,
    )
    .map_err(|_| ProgramError::ArithmeticOverflow)?;
    let effective_collateral = valuation.weighted_usd.saturating_add(eff_warming);

    let mut total_unrealized: i128 = 0;
    let mut total_pos_notional: u128 = 0;
    let mut total_imr: u128 = 0;
    let mut total_mmr: u128 = 0;

    for pos in margin.positions.iter() {
        if pos.active == 0 || pos.size_signed == 0 {
            continue;
        }
        let (mark, imr_bps, mmr_bps) = if pos.market_id == slab.market_id {
            (slab.mark_price, slab.imr_bps, slab.mmr_bps)
        } else {
            let ext = other_slabs
                .iter()
                .find(|s| s.discriminator == SLAB_MAGIC && s.market_id == pos.market_id)
                .ok_or_else(|| err_code(BitmaeError::MissingCrossMarketSlab))?;
            (ext.mark_price, ext.imr_bps, ext.mmr_bps)
        };

        let pnl = compute_position_pnl(pos.size_signed, pos.entry_price, mark)
            .map_err(|_| ProgramError::ArithmeticOverflow)?;
        let notional = compute_notional_usd(pos.size_signed, mark)
            .map_err(|_| ProgramError::ArithmeticOverflow)?;
        total_unrealized = total_unrealized.saturating_add(pnl);
        total_pos_notional = total_pos_notional.saturating_add(notional);
        total_imr = total_imr.saturating_add((notional * (imr_bps as u128)) / BPS_DIVISOR);
        total_mmr = total_mmr.saturating_add((notional * (mmr_bps as u128)) / BPS_DIVISOR);
    }

    let order_notional =
        (margin.open_order_notional_usd as u128).saturating_add(additional_order_notional_usd);
    let order_imr = (order_notional * (slab.imr_bps as u128)) / BPS_DIVISOR;
    let total_req_imr = total_imr.saturating_add(order_imr);

    let health = compute_margin_health(
        effective_collateral,
        total_unrealized,
        total_pos_notional,
        slab.imr_bps,
        slab.mmr_bps,
    )
    .map_err(|_| ProgramError::InvalidArgument)?;

    Ok(MarginHealth {
        equity_usd: health.equity_usd,
        initial_margin_req_usd: total_req_imr,
        maintenance_margin_req_usd: total_mmr,
        margin_ratio_bps: health.margin_ratio_bps,
        is_initial_healthy: health.equity_usd >= (total_req_imr as i128),
        is_liquidatable: total_pos_notional > 0 && health.equity_usd < (total_mmr as i128),
    })
}

pub fn evaluate_account_margin(
    slab: &MarketSlab,
    other_slabs: &[&MarketSlab],
    margin: &MarginAccount,
    sol_price: u64,
    jitosol_price: u64,
    additional_order_notional_usd: u128,
) -> Result<MarginHealth, ProgramError> {
    evaluate_account_margin_with_balances(
        slab,
        other_slabs,
        margin,
        margin.usdc_balance,
        margin.sol_balance,
        margin.jitosol_balance,
        margin.warming_pnl_usd,
        slab.haircut_ratio,
        sol_price,
        jitosol_price,
        additional_order_notional_usd,
    )
}

#[inline(always)]
pub fn recompute_slab_haircut(slab: &mut MarketSlab) {
    if let Ok(h) = compute_haircut_ratio(
        slab.vault_balance_usd as u128,
        slab.protected_principal_usd as u128,
        slab.total_positive_pnl_usd as u128,
    ) {
        slab.haircut_ratio = h;
    }
}

fn verify_secp256r1_passkey_sysvar(
    ix_sysvar_account: &AccountView,
    expected_pubkey: &[u8; 33],
    expected_message: &[u8],
) -> Result<(), ProgramError> {
    let instructions = Instructions::try_from(ix_sysvar_account)?;
    let count = instructions.num_instructions();
    for idx in 0..count {
        let ix = instructions.load_instruction_at(idx)?;
        if ix.get_program_id() == &SECP256R1_PROGRAM_ID {
            let data = ix.get_instruction_data();
            if parse_and_verify_secp256r1_ix(data, expected_pubkey, expected_message).is_ok() {
                return Ok(());
            }
        }
    }
    Err(err_code(BitmaeError::InvalidPasskeyProof))
}

#[allow(clippy::too_many_arguments)]
fn try_cpi_prop_amm_quote(
    program_id: &Address,
    slab_account: &AccountView,
    slab_market_id: u16,
    slab_bump: u8,
    expected_matcher_prog: &[u8; 32],
    expected_matcher_state: &[u8; 32],
    matcher_program: &AccountView,
    matcher_state: &AccountView,
    oracle_price: u64,
    oracle_conf: u64,
    is_buy: bool,
    size_base: u64,
) -> Result<Option<MatcherQuoteReturn>, ProgramError> {
    if matcher_program.address().as_array() != expected_matcher_prog
        || matcher_state.address().as_array() != expected_matcher_state
    {
        return Err(err_code(BitmaeError::InvalidMatcherAccount));
    }
    if !matcher_program.executable() || matcher_state.data_len() < 128 {
        return Err(err_code(BitmaeError::InvalidMatcherAccount));
    }
    let _ = program_id;
    let ix = MatcherInstruction::QuoteAndFill {
        oracle_price,
        oracle_conf,
        is_buy: u8::from(is_buy),
        size_base,
    };
    let mut payload = [0u8; 32];
    let len = ix.pack(&mut payload)?;
    let accounts = [
        InstructionAccount::writable(matcher_state.address()),
        InstructionAccount::readonly_signer(slab_account.address()),
    ];
    let cpi_ix = InstructionView {
        program_id: matcher_program.address(),
        data: &payload[..len],
        accounts: &accounts,
    };

    let id_le = slab_market_id.to_le_bytes();
    let bump_arr = [slab_bump];
    let seeds = [
        Seed::from(b"bitmae-slab".as_slice()),
        Seed::from(id_le.as_slice()),
        Seed::from(bump_arr.as_slice()),
    ];
    let signer = Signer::from(&seeds);
    invoke_signed(&cpi_ix, &[matcher_state, slab_account], &[signer])?;

    if let Some(ret) = get_return_data() {
        if ret.program_id() != matcher_program.address() {
            return Err(err_code(BitmaeError::InvalidMatcherAccount));
        }
        let slice = ret.as_slice();
        if slice.len() >= MATCHER_RETURN_SIZE {
            let decoded: &MatcherQuoteReturn = from_bytes(&slice[..MATCHER_RETURN_SIZE]);
            return Ok(Some(*decoded));
        }
    }
    Ok(None)
}

fn verify_slab_pda(
    slab_acc: &AccountView,
    market_id: u16,
    bump: u8,
    program_id: &Address,
) -> Result<(), ProgramError> {
    let id_le = market_id.to_le_bytes();
    let bump_slice = [bump];
    verify_pda(slab_acc, &[b"bitmae-slab", &id_le, &bump_slice], program_id)
}

fn verify_margin_pda(
    margin_acc: &AccountView,
    owner: &[u8; 32],
    bump: u8,
    program_id: &Address,
) -> Result<(), ProgramError> {
    let bump_slice = [bump];
    verify_pda(margin_acc, &[b"bitmae-margin", owner, &bump_slice], program_id)
}

fn verify_session_pda(
    session_acc: &AccountView,
    owner: &[u8; 32],
    delegate: &[u8; 32],
    bump: u8,
    program_id: &Address,
) -> Result<(), ProgramError> {
    let bump_slice = [bump];
    verify_pda(
        session_acc,
        &[b"bitmae-session", owner, delegate, &bump_slice],
        program_id,
    )
}

fn with_extra_slabs<R>(
    remaining: &[AccountView],
    primary_slab_acc: &AccountView,
    program_id: &Address,
    f: impl FnOnce(&[&MarketSlab]) -> Result<R, ProgramError>,
) -> Result<R, ProgramError> {
    let mut ext_borrows = [None, None, None, None, None, None, None, None];
    let mut ext_count = 0usize;
    for rem in remaining {
        if ext_count >= 8 {
            break;
        }
        if rem.address() != primary_slab_acc.address()
            && rem.owned_by(program_id)
            && rem.data_len() >= MARKET_SLAB_SIZE
        {
            let b = rem.try_borrow()?;
            let s: &MarketSlab = from_bytes(&b[..MARKET_SLAB_SIZE]);
            if s.discriminator == SLAB_MAGIC {
                verify_slab_pda(rem, s.market_id, s.bump, program_id)?;
                ext_borrows[ext_count] = Some(b);
                ext_count += 1;
            }
        }
    }
    if ext_count == 0 {
        return f(&[]);
    }
    let first: &MarketSlab = from_bytes(&ext_borrows[0].as_ref().unwrap()[..MARKET_SLAB_SIZE]);
    let mut ext_refs: [&MarketSlab; 8] = [first; 8];
    for (slot, slot_borrow) in ext_refs.iter_mut().zip(ext_borrows.iter()).take(ext_count).skip(1) {
        if let Some(ref b) = slot_borrow {
            *slot = from_bytes(&b[..MARKET_SLAB_SIZE]);
        }
    }
    f(&ext_refs[..ext_count])
}

pub fn process_instruction(
    program_id: &Address,
    accounts: &[AccountView],
    instruction_data: &[u8],
) -> ProgramResult {
    let ix = BitmaeInstruction::unpack(instruction_data)?;

    match ix {
        BitmaeInstruction::InitializeMarket {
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
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let authority = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !authority.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            verify_slab_pda(slab_acc, market_id, slab_bump, program_id)?;

            if !slab_acc.owned_by(program_id) {
                let sys_prog = accounts
                    .get(2)
                    .filter(|a| a.address() == &SYSTEM_PROGRAM_ID)
                    .ok_or(ProgramError::InvalidAccountOwner)?;
                let id_le = market_id.to_le_bytes();
                let bump_arr = [slab_bump];
                let seeds = [
                    Seed::from(b"bitmae-slab".as_slice()),
                    Seed::from(id_le.as_slice()),
                    Seed::from(bump_arr.as_slice()),
                ];
                ensure_pda_account_initialized(
                    authority,
                    slab_acc,
                    sys_prog,
                    program_id,
                    MARKET_SLAB_SIZE,
                    &seeds,
                )?;
            }

            if !slab_acc.owned_by(program_id) || !slab_acc.is_writable() {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }

            let mut data = slab_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut data[..MARKET_SLAB_SIZE]);
            initialize_market_state(
                slab,
                *authority.address().as_array(),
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
            )
        }
        BitmaeInstruction::DepositCollateral {
            asset_kind,
            amount,
            margin_bump,
        } => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let margin_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let owner = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let sol_oracle_acc = accounts.get(3).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let jito_oracle_acc = accounts.get(4).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let token_program = accounts.get(5).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let user_ata = accounts.get(6).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let vault_ata = accounts.get(7).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let mint = accounts.get(8).ok_or(ProgramError::NotEnoughAccountKeys)?;

            ensure_distinct_accounts(slab_acc, margin_acc)?;
            ensure_distinct_accounts(user_ata, vault_ata)?;
            if !owner.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            verify_margin_pda(margin_acc, owner.address().as_array(), margin_bump, program_id)?;

            if !margin_acc.owned_by(program_id) {
                let sys_prog = accounts[9..]
                    .iter()
                    .find(|a| a.address() == &SYSTEM_PROGRAM_ID)
                    .ok_or(ProgramError::InvalidAccountOwner)?;
                let bump_arr = [margin_bump];
                let seeds = [
                    Seed::from(b"bitmae-margin".as_slice()),
                    Seed::from(owner.address().as_array().as_slice()),
                    Seed::from(bump_arr.as_slice()),
                ];
                ensure_pda_account_initialized(
                    owner,
                    margin_acc,
                    sys_prog,
                    program_id,
                    MARGIN_ACCOUNT_SIZE,
                    &seeds,
                )?;
            }

            if !slab_acc.owned_by(program_id) || !margin_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !slab_acc.is_writable() || !margin_acc.is_writable() {
                return Err(ProgramError::InvalidArgument);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE || margin_acc.data_len() < MARGIN_ACCOUNT_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }

            let (_, current_ts) = read_authoritative_clock(accounts)?;

            let (sol_price, jitosol_price, expected_vault, expected_mint, raw_token_amount, decimals) = {
                let slab_data = slab_acc.try_borrow()?;
                let slab: &MarketSlab = from_bytes(&slab_data[..MARKET_SLAB_SIZE]);
                if slab.discriminator != SLAB_MAGIC {
                    return Err(err_code(BitmaeError::InvalidMagic));
                }
                verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;

                let sol_px = verify_pyth_account(sol_oracle_acc, &slab.sol_oracle_feed_id, current_ts)?.price;
                let jito_px =
                    verify_pyth_account(jito_oracle_acc, &slab.jitosol_oracle_feed_id, current_ts)?.price;

                match asset_kind {
                    0 => (sol_px, jito_px, slab.vault_usdc, slab.usdc_mint, amount, 6u8),
                    1 => {
                        let raw = amount.checked_mul(1_000).ok_or(ProgramError::ArithmeticOverflow)?;
                        (sol_px, jito_px, slab.vault_sol, slab.sol_mint, raw, 9u8)
                    }
                    2 => {
                        let raw = amount.checked_mul(1_000).ok_or(ProgramError::ArithmeticOverflow)?;
                        (sol_px, jito_px, slab.vault_jitosol, slab.jitosol_mint, raw, 9u8)
                    }
                    _ => return Err(ProgramError::InvalidArgument),
                }
            };

            if vault_ata.address().as_array() != &expected_vault
                || mint.address().as_array() != &expected_mint
            {
                return Err(err_code(BitmaeError::InvalidVaultOrMint));
            }

            // Execute real SPL Token / Token-2022 TransferChecked CPI before crediting state
            invoke_transfer_checked(
                token_program,
                user_ata,
                mint,
                vault_ata,
                owner,
                raw_token_amount,
                decimals,
            )?;

            let mut slab_data = slab_acc.try_borrow_mut()?;
            let mut margin_data = margin_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            let margin: &mut MarginAccount = from_bytes_mut(&mut margin_data[..MARGIN_ACCOUNT_SIZE]);
            deposit_collateral_state(
                slab,
                margin,
                *owner.address().as_array(),
                asset_kind,
                amount,
                sol_price,
                jitosol_price,
                margin_bump,
            )
        }
        BitmaeInstruction::WithdrawCollateral { asset_kind, amount } => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let margin_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let signer = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let sol_oracle_acc = accounts.get(3).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let jito_oracle_acc = accounts.get(4).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let token_program = accounts.get(5).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let vault_ata = accounts.get(6).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let user_ata = accounts.get(7).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let mint = accounts.get(8).ok_or(ProgramError::NotEnoughAccountKeys)?;

            ensure_distinct_accounts(slab_acc, margin_acc)?;
            ensure_distinct_accounts(vault_ata, user_ata)?;
            if !slab_acc.owned_by(program_id) || !margin_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !slab_acc.is_writable() || !margin_acc.is_writable() {
                return Err(ProgramError::InvalidArgument);
            }
            if !signer.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE || margin_acc.data_len() < MARGIN_ACCOUNT_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }

            let (current_slot, current_ts) = read_authoritative_clock(accounts)?;
            let using_session = accounts[9..]
                .iter()
                .any(|a| a.owned_by(program_id) && a.data_len() >= SESSION_KEY_SIZE && a.data_len() < MARGIN_ACCOUNT_SIZE);

            let (market_id, slab_bump, expected_vault, expected_mint, raw_token_amount, decimals) = {
                let mut slab_data = slab_acc.try_borrow_mut()?;
                let mut margin_data = margin_acc.try_borrow_mut()?;
                let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
                let margin: &mut MarginAccount = from_bytes_mut(&mut margin_data[..MARGIN_ACCOUNT_SIZE]);
                verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;
                verify_margin_pda(margin_acc, &margin.owner, margin.bump, program_id)?;

                let sol_px =
                    verify_pyth_account(sol_oracle_acc, &slab.sol_oracle_feed_id, current_ts)?.price;
                let jito_px =
                    verify_pyth_account(jito_oracle_acc, &slab.jitosol_oracle_feed_id, current_ts)?
                        .price;

                let (exp_vault, exp_mint, raw_amt, dec) = match asset_kind {
                    0 => (slab.vault_usdc, slab.usdc_mint, amount, 6u8),
                    1 => (
                        slab.vault_sol,
                        slab.sol_mint,
                        amount.checked_mul(1_000).ok_or(ProgramError::ArithmeticOverflow)?,
                        9u8,
                    ),
                    2 => (
                        slab.vault_jitosol,
                        slab.jitosol_mint,
                        amount.checked_mul(1_000).ok_or(ProgramError::ArithmeticOverflow)?,
                        9u8,
                    ),
                    _ => return Err(ProgramError::InvalidArgument),
                };

                if vault_ata.address().as_array() != &exp_vault
                    || mint.address().as_array() != &exp_mint
                {
                    return Err(err_code(BitmaeError::InvalidVaultOrMint));
                }

                with_extra_slabs(&accounts[9..], slab_acc, program_id, |ext_slabs| {
                    withdraw_collateral_state(
                        slab,
                        ext_slabs,
                        margin,
                        signer.address().as_array(),
                        using_session,
                        asset_kind,
                        amount,
                        sol_px,
                        jito_px,
                        current_slot,
                    )
                })?;

                (slab.market_id, slab.bump, exp_vault, exp_mint, raw_amt, dec)
            };

            let _ = (expected_vault, expected_mint);
            invoke_transfer_checked_signed(
                token_program,
                vault_ata,
                mint,
                user_ata,
                slab_acc,
                market_id,
                slab_bump,
                raw_token_amount,
                decimals,
            )
        }
        BitmaeInstruction::RegisterSessionKey {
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
            let margin_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let session_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let owner = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            ensure_distinct_accounts(margin_acc, session_acc)?;
            let (current_slot, _) = read_authoritative_clock(accounts)?;
            verify_margin_pda(margin_acc, owner.address().as_array(), margin_bump, program_id)?;
            verify_session_pda(
                session_acc,
                owner.address().as_array(),
                &delegate,
                session_bump,
                program_id,
            )?;

            let sys_prog_opt = accounts[3..]
                .iter()
                .find(|a| a.address() == &SYSTEM_PROGRAM_ID);
            if !margin_acc.owned_by(program_id) {
                let sys_prog = sys_prog_opt.ok_or(ProgramError::InvalidAccountOwner)?;
                let bump_arr = [margin_bump];
                let seeds = [
                    Seed::from(b"bitmae-margin".as_slice()),
                    Seed::from(owner.address().as_array().as_slice()),
                    Seed::from(bump_arr.as_slice()),
                ];
                ensure_pda_account_initialized(
                    owner,
                    margin_acc,
                    sys_prog,
                    program_id,
                    MARGIN_ACCOUNT_SIZE,
                    &seeds,
                )?;
            }
            if !session_acc.owned_by(program_id) {
                let sys_prog = sys_prog_opt.ok_or(ProgramError::InvalidAccountOwner)?;
                let bump_arr = [session_bump];
                let seeds = [
                    Seed::from(b"bitmae-session".as_slice()),
                    Seed::from(owner.address().as_array().as_slice()),
                    Seed::from(delegate.as_slice()),
                    Seed::from(bump_arr.as_slice()),
                ];
                ensure_pda_account_initialized(
                    owner,
                    session_acc,
                    sys_prog,
                    program_id,
                    SESSION_KEY_SIZE,
                    &seeds,
                )?;
            }

            if !margin_acc.owned_by(program_id) || !session_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if margin_acc.data_len() < MARGIN_ACCOUNT_SIZE || session_acc.data_len() < SESSION_KEY_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }

            let mut margin_data = margin_acc.try_borrow_mut()?;
            let mut session_data = session_acc.try_borrow_mut()?;
            let margin: &mut MarginAccount = from_bytes_mut(&mut margin_data[..MARGIN_ACCOUNT_SIZE]);
            let session: &mut SessionKey = from_bytes_mut(&mut session_data[..SESSION_KEY_SIZE]);

            if auth_mode == 1 {
                if margin.has_passkey == 0 && !owner.is_signer() {
                    return Err(ProgramError::MissingRequiredSignature);
                }
                let ix_sysvar = accounts.get(3).ok_or(ProgramError::NotEnoughAccountKeys)?;
                let expiry_slot = current_slot.saturating_add(ttl_slots);
                let expected_msg = build_session_auth_message(
                    program_id.as_array(),
                    owner.address().as_array(),
                    &delegate,
                    max_notional_usd,
                    max_cumulative_notional_usd,
                    max_leverage,
                    allowed_markets_bitmap,
                    expiry_slot,
                    margin.passkey_nonce,
                );
                verify_secp256r1_passkey_sysvar(ix_sysvar, &passkey_pubkey, &expected_msg)?;
            } else if !owner.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }

            register_session_key_state(
                margin,
                session,
                *owner.address().as_array(),
                delegate,
                max_notional_usd,
                max_cumulative_notional_usd,
                max_leverage,
                allowed_markets_bitmap,
                ttl_slots,
                current_slot,
                auth_mode,
                passkey_pubkey,
                session_bump,
                margin_bump,
            )
        }
        BitmaeInstruction::RevokeSessionKey => {
            let session_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let owner = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !session_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !owner.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            if session_acc.data_len() < SESSION_KEY_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let mut session_data = session_acc.try_borrow_mut()?;
            let session: &mut SessionKey = from_bytes_mut(&mut session_data[..SESSION_KEY_SIZE]);
            verify_session_pda(
                session_acc,
                &session.owner,
                &session.delegate,
                session.bump,
                program_id,
            )?;
            revoke_session_key_state(session, owner.address().as_array())
        }
        BitmaeInstruction::PlaceOrder {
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
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let margin_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let signer = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let market_oracle_acc = accounts.get(3).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let sol_oracle_acc = accounts.get(4).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let jito_oracle_acc = accounts.get(5).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let matcher_prog = accounts.get(6).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let matcher_state = accounts.get(7).ok_or(ProgramError::NotEnoughAccountKeys)?;

            ensure_distinct_accounts(slab_acc, margin_acc)?;
            if !slab_acc.owned_by(program_id) || !margin_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !slab_acc.is_writable() || !margin_acc.is_writable() {
                return Err(ProgramError::InvalidArgument);
            }
            if !signer.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE || margin_acc.data_len() < MARGIN_ACCOUNT_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }

            let (current_slot, current_ts) = read_authoritative_clock(accounts)?;

            let (
                oracle_price,
                oracle_conf,
                sol_price,
                jitosol_price,
                slab_market_id,
                slab_bump,
                matcher_prog_id,
                matcher_state_id,
            ) = {
                let slab_data = slab_acc.try_borrow()?;
                let slab: &MarketSlab = from_bytes(&slab_data[..MARKET_SLAB_SIZE]);
                if slab.discriminator != SLAB_MAGIC {
                    return Err(err_code(BitmaeError::InvalidMagic));
                }
                verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;

                let (mkt_px, mkt_conf) = if slab.market_kind == MarketKind::BoundedOutcomePerp as u8
                {
                    (slab.oracle_price, slab.oracle_conf)
                } else {
                    let v = verify_pyth_account(market_oracle_acc, &slab.oracle_feed_id, current_ts)?;
                    (v.price, v.conf)
                };
                let sol_px =
                    verify_pyth_account(sol_oracle_acc, &slab.sol_oracle_feed_id, current_ts)?.price;
                let jito_px =
                    verify_pyth_account(jito_oracle_acc, &slab.jitosol_oracle_feed_id, current_ts)?
                        .price;

                (
                    mkt_px,
                    mkt_conf,
                    sol_px,
                    jito_px,
                    slab.market_id,
                    slab.bump,
                    slab.matcher_program,
                    slab.matcher_state,
                )
            };

            let matcher_quote = if order_type == 0 || tif == 2 {
                try_cpi_prop_amm_quote(
                    program_id,
                    slab_acc,
                    slab_market_id,
                    slab_bump,
                    &matcher_prog_id,
                    &matcher_state_id,
                    matcher_prog,
                    matcher_state,
                    oracle_price,
                    oracle_conf,
                    side == 0,
                    size_base,
                )?
            } else {
                None
            };

            let mut slab_data = slab_acc.try_borrow_mut()?;
            let mut margin_data = margin_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            let margin: &mut MarginAccount = from_bytes_mut(&mut margin_data[..MARGIN_ACCOUNT_SIZE]);
            verify_margin_pda(margin_acc, &margin.owner, margin.bump, program_id)?;

            // Find optional SessionKey in remaining accounts [8..]
            let sess_acc_opt = accounts[8..]
                .iter()
                .find(|rem| rem.owned_by(program_id) && rem.data_len() >= SESSION_KEY_SIZE && rem.data_len() < MARGIN_ACCOUNT_SIZE);

            let mut sess_borrow = if let Some(sa) = sess_acc_opt {
                let mut sb = sa.try_borrow_mut()?;
                let sk: &SessionKey = from_bytes(&sb[..SESSION_KEY_SIZE]);
                verify_session_pda(sa, &sk.owner, &sk.delegate, sk.bump, program_id)?;
                let _ = &mut sb;
                Some(sb)
            } else {
                None
            };
            let sess_ref = sess_borrow
                .as_mut()
                .map(|b| from_bytes_mut::<SessionKey>(&mut b[..SESSION_KEY_SIZE]));

            let summary = with_extra_slabs(&accounts[8..], slab_acc, program_id, |ext_slabs| {
                place_order_state(
                    slab,
                    ext_slabs,
                    margin,
                    sess_ref,
                    signer.address().as_array(),
                    side,
                    order_type,
                    tif,
                    reduce_only,
                    leverage,
                    is_cross,
                    limit_price,
                    size_base,
                    oracle_price,
                    oracle_conf,
                    sol_price,
                    jitosol_price,
                    tp_price,
                    sl_price,
                    current_ts,
                    current_slot,
                    matcher_quote,
                )
            })?;

            let mut ret_buf = [0u8; 32];
            ret_buf[0..8].copy_from_slice(&summary.filled_base.to_le_bytes());
            ret_buf[8..16].copy_from_slice(&summary.avg_exec_price.to_le_bytes());
            ret_buf[16..24].copy_from_slice(&summary.order_id.to_le_bytes());
            ret_buf[24..32].copy_from_slice(&summary.haircut_ratio.to_le_bytes());
            set_return_data(&ret_buf);
            Ok(())
        }
        BitmaeInstruction::CancelOrder { order_id } => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let margin_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let signer = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            ensure_distinct_accounts(slab_acc, margin_acc)?;
            if !slab_acc.owned_by(program_id) || !margin_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !signer.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE || margin_acc.data_len() < MARGIN_ACCOUNT_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let (current_slot, _) = read_authoritative_clock(accounts)?;

            let mut slab_data = slab_acc.try_borrow_mut()?;
            let mut margin_data = margin_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            let margin: &mut MarginAccount = from_bytes_mut(&mut margin_data[..MARGIN_ACCOUNT_SIZE]);
            verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;
            verify_margin_pda(margin_acc, &margin.owner, margin.bump, program_id)?;

            let sess_borrow = if let Some(sa) = accounts[3..]
                .iter()
                .find(|a| a.owned_by(program_id) && a.data_len() >= SESSION_KEY_SIZE)
            {
                let b = sa.try_borrow()?;
                let s: &SessionKey = from_bytes(&b[..SESSION_KEY_SIZE]);
                verify_session_pda(sa, &s.owner, &s.delegate, s.bump, program_id)?;
                Some(b)
            } else {
                None
            };
            let sess_ref = sess_borrow
                .as_ref()
                .map(|b| from_bytes::<SessionKey>(&b[..SESSION_KEY_SIZE]));

            cancel_order_state(
                slab,
                margin,
                sess_ref,
                signer.address().as_array(),
                order_id,
                current_slot,
            )
        }
        BitmaeInstruction::CancelAllOrders => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let margin_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let signer = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            ensure_distinct_accounts(slab_acc, margin_acc)?;
            if !slab_acc.owned_by(program_id) || !margin_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !signer.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE || margin_acc.data_len() < MARGIN_ACCOUNT_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let (current_slot, _) = read_authoritative_clock(accounts)?;

            let mut slab_data = slab_acc.try_borrow_mut()?;
            let mut margin_data = margin_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            let margin: &mut MarginAccount = from_bytes_mut(&mut margin_data[..MARGIN_ACCOUNT_SIZE]);
            verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;
            verify_margin_pda(margin_acc, &margin.owner, margin.bump, program_id)?;

            let sess_borrow = if let Some(sa) = accounts[3..]
                .iter()
                .find(|a| a.owned_by(program_id) && a.data_len() >= SESSION_KEY_SIZE)
            {
                let b = sa.try_borrow()?;
                let s: &SessionKey = from_bytes(&b[..SESSION_KEY_SIZE]);
                verify_session_pda(sa, &s.owner, &s.delegate, s.bump, program_id)?;
                Some(b)
            } else {
                None
            };
            let sess_ref = sess_borrow
                .as_ref()
                .map(|b| from_bytes::<SessionKey>(&b[..SESSION_KEY_SIZE]));

            let _ = cancel_all_orders_state(
                slab,
                margin,
                sess_ref,
                signer.address().as_array(),
                current_slot,
            )?;
            Ok(())
        }
        BitmaeInstruction::Liquidate => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let target_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let keeper_acc = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let market_oracle_acc = accounts.get(3).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let sol_oracle_acc = accounts.get(4).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let jito_oracle_acc = accounts.get(5).ok_or(ProgramError::NotEnoughAccountKeys)?;

            ensure_distinct_accounts(slab_acc, target_acc)?;
            ensure_distinct_accounts(target_acc, keeper_acc)?;
            ensure_distinct_accounts(slab_acc, keeper_acc)?;
            if !slab_acc.owned_by(program_id)
                || !target_acc.owned_by(program_id)
                || !keeper_acc.owned_by(program_id)
            {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE
                || target_acc.data_len() < MARGIN_ACCOUNT_SIZE
                || keeper_acc.data_len() < MARGIN_ACCOUNT_SIZE
            {
                return Err(ProgramError::AccountDataTooSmall);
            }

            let (current_slot, current_ts) = read_authoritative_clock(accounts)?;
            let mut slab_data = slab_acc.try_borrow_mut()?;
            let mut target_data = target_acc.try_borrow_mut()?;
            let mut keeper_data = keeper_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            let target: &mut MarginAccount = from_bytes_mut(&mut target_data[..MARGIN_ACCOUNT_SIZE]);
            let keeper: &mut MarginAccount = from_bytes_mut(&mut keeper_data[..MARGIN_ACCOUNT_SIZE]);

            verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;
            verify_margin_pda(target_acc, &target.owner, target.bump, program_id)?;
            verify_margin_pda(keeper_acc, &keeper.owner, keeper.bump, program_id)?;

            let mark_price = if slab.market_kind == MarketKind::BoundedOutcomePerp as u8 {
                slab.oracle_price
            } else {
                verify_pyth_account(market_oracle_acc, &slab.oracle_feed_id, current_ts)?.price
            };
            let sol_price =
                verify_pyth_account(sol_oracle_acc, &slab.sol_oracle_feed_id, current_ts)?.price;
            let jitosol_price =
                verify_pyth_account(jito_oracle_acc, &slab.jitosol_oracle_feed_id, current_ts)?.price;

            with_extra_slabs(&accounts[6..], slab_acc, program_id, |ext_slabs| {
                liquidate_account_state(
                    slab,
                    ext_slabs,
                    target,
                    Some(keeper),
                    mark_price,
                    sol_price,
                    jitosol_price,
                    current_ts,
                    current_slot,
                )
            })?;
            Ok(())
        }
        BitmaeInstruction::SettleBoundedMarket { outcome_yes } => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let authority = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !slab_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !authority.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let (_, current_ts) = read_authoritative_clock(accounts)?;
            let mut slab_data = slab_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;
            let _ = settle_bounded_market_state(
                slab,
                authority.address().as_array(),
                outcome_yes != 0,
                current_ts,
            )?;
            Ok(())
        }
        BitmaeInstruction::DelegateToEphemeral {
            valid_until_ms,
            commit_frequency_ms,
        } => {
            let target_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let owner = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !target_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !owner.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            {
                let mut data = target_acc.try_borrow_mut()?;
                if data.len() >= MARGIN_ACCOUNT_SIZE && &data[0..8] == MARGIN_MAGIC.as_slice() {
                    let margin: &mut MarginAccount = from_bytes_mut(&mut data[..MARGIN_ACCOUNT_SIZE]);
                    if &margin.owner != owner.address().as_array() {
                        return Err(ProgramError::IncorrectAuthority);
                    }
                    verify_margin_pda(target_acc, &margin.owner, margin.bump, program_id)?;
                    margin.delegated_er = 1;
                } else if data.len() >= MARKET_SLAB_SIZE && &data[0..8] == SLAB_MAGIC.as_slice() {
                    let slab: &mut MarketSlab = from_bytes_mut(&mut data[..MARKET_SLAB_SIZE]);
                    if &slab.authority != owner.address().as_array() {
                        return Err(ProgramError::IncorrectAuthority);
                    }
                    verify_slab_pda(target_acc, slab.market_id, slab.bump, program_id)?;
                    slab.delegated_er = 1;
                } else {
                    return Err(err_code(BitmaeError::InvalidMagic));
                }
            }
            if let (Some(del_prog), Some(er_validator)) = (accounts.get(2), accounts.get(3)) {
                if del_prog.address() == &MAGICBLOCK_DELEGATION_PROGRAM_ID && del_prog.executable()
                {
                    let mut cpi_data = [0u8; 16];
                    cpi_data[0..8].copy_from_slice(&valid_until_ms.to_le_bytes());
                    cpi_data[8..12].copy_from_slice(&commit_frequency_ms.to_le_bytes());
                    let cpi_accs = [
                        InstructionAccount::writable_signer(owner.address()),
                        InstructionAccount::writable(target_acc.address()),
                        InstructionAccount::readonly(er_validator.address()),
                    ];
                    let cpi_ix = InstructionView {
                        program_id: del_prog.address(),
                        data: &cpi_data[..12],
                        accounts: &cpi_accs,
                    };
                    invoke(&cpi_ix, &[owner, target_acc, er_validator])?;
                }
            }
            Ok(())
        }
        BitmaeInstruction::CommitFromEphemeral | BitmaeInstruction::UndelegateFromEphemeral => {
            let target_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let owner = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !target_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !owner.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            let undelegate = matches!(ix, BitmaeInstruction::UndelegateFromEphemeral);
            let mut data = target_acc.try_borrow_mut()?;
            if data.len() >= MARGIN_ACCOUNT_SIZE && &data[0..8] == MARGIN_MAGIC.as_slice() {
                let margin: &mut MarginAccount = from_bytes_mut(&mut data[..MARGIN_ACCOUNT_SIZE]);
                if &margin.owner != owner.address().as_array() {
                    return Err(ProgramError::IncorrectAuthority);
                }
                verify_margin_pda(target_acc, &margin.owner, margin.bump, program_id)?;
                if undelegate {
                    margin.delegated_er = 0;
                }
            } else if data.len() >= MARKET_SLAB_SIZE && &data[0..8] == SLAB_MAGIC.as_slice() {
                let slab: &mut MarketSlab = from_bytes_mut(&mut data[..MARKET_SLAB_SIZE]);
                if &slab.authority != owner.address().as_array() {
                    return Err(ProgramError::IncorrectAuthority);
                }
                verify_slab_pda(target_acc, slab.market_id, slab.bump, program_id)?;
                if undelegate {
                    slab.delegated_er = 0;
                }
            } else {
                return Err(err_code(BitmaeError::InvalidMagic));
            }
            Ok(())
        }
        BitmaeInstruction::SettleMakerFills => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let maker_margin_acc = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let sol_oracle_acc = accounts.get(2).ok_or(ProgramError::NotEnoughAccountKeys)?;
            let jito_oracle_acc = accounts.get(3).ok_or(ProgramError::NotEnoughAccountKeys)?;

            ensure_distinct_accounts(slab_acc, maker_margin_acc)?;
            if !slab_acc.owned_by(program_id) || !maker_margin_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE
                || maker_margin_acc.data_len() < MARGIN_ACCOUNT_SIZE
            {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let (current_slot, current_ts) = read_authoritative_clock(accounts)?;
            let mut slab_data = slab_acc.try_borrow_mut()?;
            let mut maker_data = maker_margin_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            let maker_margin: &mut MarginAccount =
                from_bytes_mut(&mut maker_data[..MARGIN_ACCOUNT_SIZE]);
            verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;
            verify_margin_pda(
                maker_margin_acc,
                &maker_margin.owner,
                maker_margin.bump,
                program_id,
            )?;

            let sol_price =
                verify_pyth_account(sol_oracle_acc, &slab.sol_oracle_feed_id, current_ts)?.price;
            let jitosol_price =
                verify_pyth_account(jito_oracle_acc, &slab.jitosol_oracle_feed_id, current_ts)?
                    .price;

            let _ = settle_maker_fills_state(
                slab,
                maker_margin,
                sol_price,
                jitosol_price,
                current_slot,
            )?;
            Ok(())
        }
        BitmaeInstruction::UpdateBoundedOracle { new_price } => {
            let slab_acc = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
            let authority = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !slab_acc.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if !authority.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            if slab_acc.data_len() < MARKET_SLAB_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let (_, current_ts) = read_authoritative_clock(accounts)?;
            let mut slab_data = slab_acc.try_borrow_mut()?;
            let slab: &mut MarketSlab = from_bytes_mut(&mut slab_data[..MARKET_SLAB_SIZE]);
            verify_slab_pda(slab_acc, slab.market_id, slab.bump, program_id)?;
            let _ = update_bounded_oracle_state(
                slab,
                authority.address().as_array(),
                new_price,
                current_ts,
            )?;
            Ok(())
        }
    }
}
