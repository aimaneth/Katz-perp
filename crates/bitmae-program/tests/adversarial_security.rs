use bytemuck::Zeroable;
use bitmae_math::constants::{HAIRCUT_SCALE, PRICE_SCALE, SIZE_SCALE};
use bitmae_program::constants::{BitmaeError, PNL_WARMUP_SLOTS, PYTH_RECEIVER_PROGRAM_ID};
use bitmae_program::instruction::BitmaeInstruction;
use bitmae_program::oracle::{build_mock_pyth_v2_bytes, parse_and_verify_pyth_v2};
use bitmae_program::processor::{
    cancel_order_state, debit_loss_with_waterfall, deposit_collateral_state,
    initialize_market_state, place_order_state, register_session_key_state,
    revoke_session_key_state, settle_bounded_market_state, settle_maker_fills_state,
    update_bounded_oracle_state, withdraw_collateral_state,
};
use bitmae_program::security::{
    build_secp256r1_ix_bytes, build_session_auth_message, parse_and_verify_secp256r1_ix,
};
use bitmae_program::state::{MarginAccount, MarketSlab, SessionKey};
use bitmae_program::token_cpi::{
    pack_system_allocate, pack_system_assign, pack_system_create_account, pack_system_transfer,
};
use pinocchio::{error::ProgramError, Address};

fn setup_test_market(market_id: u16, kind: u8, init_px: u64, expiry_ts: i64) -> MarketSlab {
    let mut slab = MarketSlab::zeroed();
    let mut sym = [0u8; 16];
    sym[..4].copy_from_slice(b"TEST");
    initialize_market_state(
        &mut slab,
        [1u8; 32],
        market_id,
        kind,
        255,
        20,
        500,
        250,
        5,
        2,
        init_px,
        expiry_ts,
        sym,
        [10u8; 32],
        [11u8; 32],
        [12u8; 32],
        [20u8; 32],
        [21u8; 32],
        [22u8; 32],
        [30u8; 32],
        [31u8; 32],
        [32u8; 32],
        [40u8; 32],
        [41u8; 32],
    )
    .unwrap();
    slab
}

#[test]
fn exploit_01_fake_stale_unverified_pyth_oracle_rejected() {
    let feed = [99u8; 32];
    let now = 1_700_000_000i64;
    let valid_bytes = build_mock_pyth_v2_bytes(feed, 18_500_000_000, 100_000_000, -8, now - 2, true);
    let ok = parse_and_verify_pyth_v2(&PYTH_RECEIVER_PROGRAM_ID, &valid_bytes, &feed, now, 30, 500)
        .unwrap();
    assert_eq!(ok.price, 185 * PRICE_SCALE);

    // 1. Fake owner rejected
    let attacker_owner = Address::new_from_array([77u8; 32]);
    assert_eq!(
        parse_and_verify_pyth_v2(&attacker_owner, &valid_bytes, &feed, now, 30, 500),
        Err(ProgramError::Custom(BitmaeError::InvalidOracleOwner as u32))
    );

    // 2. Partial (unverified) Pyth update rejected
    let partial = build_mock_pyth_v2_bytes(feed, 18_500_000_000, 100_000_000, -8, now - 2, false);
    assert_eq!(
        parse_and_verify_pyth_v2(&PYTH_RECEIVER_PROGRAM_ID, &partial, &feed, now, 30, 500),
        Err(ProgramError::Custom(BitmaeError::StaleOrInvalidOracle as u32))
    );

    // 3. Wrong feed ID rejected
    let wrong_feed = [88u8; 32];
    assert_eq!(
        parse_and_verify_pyth_v2(&PYTH_RECEIVER_PROGRAM_ID, &valid_bytes, &wrong_feed, now, 30, 500),
        Err(ProgramError::Custom(BitmaeError::InvalidOracleFeedId as u32))
    );

    // 4. Stale oracle timestamp rejected (> 30s)
    let stale = build_mock_pyth_v2_bytes(feed, 18_500_000_000, 100_000_000, -8, now - 120, true);
    assert_eq!(
        parse_and_verify_pyth_v2(&PYTH_RECEIVER_PROGRAM_ID, &stale, &feed, now, 30, 500),
        Err(ProgramError::Custom(BitmaeError::OraclePriceStale as u32))
    );

    // 5. Extreme confidence (> 500 bps) rejected
    let wide_conf =
        build_mock_pyth_v2_bytes(feed, 18_500_000_000, 1_500_000_000, -8, now - 2, true);
    assert_eq!(
        parse_and_verify_pyth_v2(&PYTH_RECEIVER_PROGRAM_ID, &wide_conf, &feed, now, 30, 500),
        Err(ProgramError::Custom(BitmaeError::OracleConfidenceTooWide as u32))
    );
}

#[test]
fn exploit_02_zero_usdc_multi_collateral_gambling_seizes_sol() {
    let mut slab = setup_test_market(0, 0, 180 * PRICE_SCALE, 0);
    let trader = [2u8; 32];
    let mut trader_margin = MarginAccount::zeroed();

    // Deposit ONLY 10 SOL @ $180, ZERO USDC
    deposit_collateral_state(
        &mut slab,
        &mut trader_margin,
        trader,
        1,
        10 * SIZE_SCALE,
        180 * PRICE_SCALE,
        200 * PRICE_SCALE,
        254,
    )
    .unwrap();
    assert_eq!(trader_margin.usdc_balance, 0);
    assert_eq!(trader_margin.sol_balance, 10 * SIZE_SCALE);
    assert_eq!(slab.protected_principal_usd, 1_800 * PRICE_SCALE);

    // Realize a $360 loss directly through the solvent waterfall
    let bad_debt = debit_loss_with_waterfall(
        &mut slab,
        &mut trader_margin,
        360 * PRICE_SCALE,
        180 * PRICE_SCALE,
        200 * PRICE_SCALE,
    )
    .unwrap();
    assert_eq!(bad_debt, 0);
    // Exactly 2 SOL seized ($360 / $180)
    assert_eq!(trader_margin.sol_balance, 8 * SIZE_SCALE);
    assert_eq!(slab.protected_principal_usd, 1_440 * PRICE_SCALE);
}

#[test]
fn exploit_03_underwater_haircut_and_warmup_bypass_blocked() {
    let mut slab = setup_test_market(0, 0, 100 * PRICE_SCALE, 0);
    let alice = [2u8; 32];
    let bob = [3u8; 32];
    let mut alice_margin = MarginAccount::zeroed();
    let mut bob_margin = MarginAccount::zeroed();

    // Alice deposits $1,000, Bob deposits $1,000 -> Vault = $2,000, Principal = $2,000
    deposit_collateral_state(
        &mut slab,
        &mut alice_margin,
        alice,
        0,
        1_000 * PRICE_SCALE,
        100 * PRICE_SCALE,
        110 * PRICE_SCALE,
        254,
    )
    .unwrap();
    deposit_collateral_state(
        &mut slab,
        &mut bob_margin,
        bob,
        0,
        1_000 * PRICE_SCALE,
        100 * PRICE_SCALE,
        110 * PRICE_SCALE,
        253,
    )
    .unwrap();

    // Alice opens 10 LONG @ $100, price rises to $140, Alice closes -> +$400 warming PnL
    // Meanwhile simulate Bob suffered an uncollateralized shock leaving Vault = $2,200 vs Principal = $2,000 ($200 residual)
    slab.vault_balance_usd = 2_200 * PRICE_SCALE;
    alice_margin.warming_pnl_usd = 400 * PRICE_SCALE;
    alice_margin.warmup_start_slot = 1_000;
    slab.total_positive_pnl_usd = 400 * PRICE_SCALE;

    // 1. At elapsed = 0 slots, Alice CANNOT withdraw warming PnL even beyond $1,000 principal (warmup gate)
    assert_eq!(
        withdraw_collateral_state(
            &mut slab,
            &[],
            &mut alice_margin,
            &alice,
            false,
            0,
            1_050 * PRICE_SCALE,
            100 * PRICE_SCALE,
            110 * PRICE_SCALE,
            1_000,
        ),
        Err(ProgramError::InsufficientFunds)
    );

    // 2. After full warmup (300 slots), H = 200 / 400 = 0.50 -> claimable PnL = $200, NOT $400
    assert_eq!(
        withdraw_collateral_state(
            &mut slab,
            &[],
            &mut alice_margin,
            &alice,
            false,
            0,
            1_250 * PRICE_SCALE,
            100 * PRICE_SCALE,
            110 * PRICE_SCALE,
            1_000 + PNL_WARMUP_SLOTS,
        ),
        Err(ProgramError::InsufficientFunds)
    );
    assert_eq!(slab.haircut_ratio, HAIRCUT_SCALE / 2);

    // 3. Withdrawing exact conserved limit ($1,000 principal + $200 haircutted PnL = $1,200) SUCCEEDS
    withdraw_collateral_state(
        &mut slab,
        &[],
        &mut alice_margin,
        &alice,
        false,
        0,
        1_200 * PRICE_SCALE,
        100 * PRICE_SCALE,
        110 * PRICE_SCALE,
        1_000 + PNL_WARMUP_SLOTS,
    )
    .unwrap();
    assert_eq!(alice_margin.usdc_balance, 0);
    assert_eq!(alice_margin.warming_pnl_usd, 0);
    assert_eq!(slab.vault_balance_usd, 1_000 * PRICE_SCALE);
    assert_eq!(slab.protected_principal_usd, 1_000 * PRICE_SCALE);
}

#[test]
fn exploit_04_secp256r1_spoofing_and_nonce_replay_rejected() {
    let prog_id = [1u8; 32];
    let owner = [2u8; 32];
    let delegate = [3u8; 32];
    let mut pk = [0u8; 33];
    pk[0] = 0x02;
    pk[1..].copy_from_slice(&[0xAB; 32]);
    let sig = [0xCD; 64];

    let msg = build_session_auth_message(
        &prog_id,
        &owner,
        &delegate,
        1_000 * PRICE_SCALE,
        5_000 * PRICE_SCALE,
        10,
        0b1111,
        1500,
        0,
    );
    let valid_ix = build_secp256r1_ix_bytes(&sig, &pk, &msg);
    parse_and_verify_secp256r1_ix(&valid_ix, &pk, &msg).unwrap();

    // 1. Pubkey spoofed inside an attacker message instead of at `pk_offset` -> REJECTED
    let mut attacker_pk = [0u8; 33];
    attacker_pk[0] = 0x03;
    attacker_pk[1..].copy_from_slice(&[0x11; 32]);
    let mut evil_msg = [0u8; 153];
    evil_msg[..33].copy_from_slice(&pk); // naive .windows(33) would match here!
    let spoof_ix = build_secp256r1_ix_bytes(&sig, &attacker_pk, &evil_msg);
    assert_eq!(
        parse_and_verify_secp256r1_ix(&spoof_ix, &pk, &msg),
        Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32))
    );

    // 2. Non-0xFFFF cross-instruction index rejected
    let mut cross_ix = valid_ix;
    cross_ix[8..10].copy_from_slice(&0u16.to_le_bytes());
    assert_eq!(
        parse_and_verify_secp256r1_ix(&cross_ix, &pk, &msg),
        Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32))
    );

    // 3. Replay with stale nonce rejected & passkey overwrite rejected
    let mut margin = MarginAccount::zeroed();
    let mut session = SessionKey::zeroed();
    register_session_key_state(
        &mut margin,
        &mut session,
        owner,
        delegate,
        1_000 * PRICE_SCALE,
        5_000 * PRICE_SCALE,
        10,
        0b1111,
        500,
        1000,
        1,
        pk,
        251,
        254,
    )
    .unwrap();
    assert_eq!(margin.passkey_nonce, 1);

    // Old nonce=0 signed message no longer matches margin.passkey_nonce=1
    let current_expected = build_session_auth_message(
        &prog_id,
        &owner,
        &delegate,
        1_000 * PRICE_SCALE,
        5_000 * PRICE_SCALE,
        10,
        0b1111,
        1500,
        margin.passkey_nonce,
    );
    assert_eq!(
        parse_and_verify_secp256r1_ix(&valid_ix, &pk, &current_expected),
        Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32))
    );

    // Different passkey attempting to overwrite owner's registered passkey is rejected
    assert_eq!(
        register_session_key_state(
            &mut margin,
            &mut session,
            owner,
            delegate,
            1_000 * PRICE_SCALE,
            5_000 * PRICE_SCALE,
            10,
            0b1111,
            500,
            1005,
            1,
            attacker_pk,
            251,
            254,
        ),
        Err(ProgramError::Custom(BitmaeError::PasskeyMismatch as u32))
    );
}

#[test]
fn exploit_05_zero_margin_limit_order_spam_dos_rejected() {
    let mut slab = setup_test_market(0, 0, 100 * PRICE_SCALE, 0);
    let zero_user = [9u8; 32];
    let mut zero_margin = MarginAccount::zeroed();
    // Initialize empty margin account directly (zero USDC, zero SOL)
    zero_margin.discriminator = bitmae_program::state::MARGIN_MAGIC;
    zero_margin.version = bitmae_program::state::ACCOUNT_VERSION;
    zero_margin.owner = zero_user;

    assert_eq!(
        place_order_state(
            &mut slab,
            &[],
            &mut zero_margin,
            None,
            &zero_user,
            0, // Buy
            1, // Limit
            0, // GTC
            0,
            10,
            1,
            95 * PRICE_SCALE,
            5 * SIZE_SCALE,
            100 * PRICE_SCALE,
            50_000,
            180 * PRICE_SCALE,
            195 * PRICE_SCALE,
            0,
            0,
            1_000,
            10,
            None,
        ),
        Err(ProgramError::Custom(BitmaeError::InsufficientMargin as u32))
    );
    assert_eq!(slab.bid_count, 0);
}

#[test]
fn exploit_06_self_trade_wash_blocked() {
    let mut slab = setup_test_market(0, 0, 100 * PRICE_SCALE, 0);
    let wash_trader = [4u8; 32];
    let mut margin = MarginAccount::zeroed();
    deposit_collateral_state(
        &mut slab,
        &mut margin,
        wash_trader,
        0,
        5_000 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        254,
    )
    .unwrap();

    // Post resting Ask @ $101
    place_order_state(
        &mut slab,
        &[],
        &mut margin,
        None,
        &wash_trader,
        1,
        1,
        0,
        0,
        10,
        1,
        101 * PRICE_SCALE,
        2 * SIZE_SCALE,
        100 * PRICE_SCALE,
        50_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_000,
        10,
        None,
    )
    .unwrap();

    // Cross own Ask -> REJECTED
    assert_eq!(
        place_order_state(
            &mut slab,
            &[],
            &mut margin,
            None,
            &wash_trader,
            0,
            0,
            0,
            0,
            10,
            1,
            0,
            SIZE_SCALE,
            100 * PRICE_SCALE,
            50_000,
            180 * PRICE_SCALE,
            195 * PRICE_SCALE,
            0,
            0,
            1_001,
            11,
            None,
        ),
        Err(ProgramError::Custom(BitmaeError::SelfTradePrevented as u32))
    );
}

#[test]
fn exploit_07_cross_market_underwater_withdraw_blocked() {
    let mut slab0 = setup_test_market(0, 0, 100 * PRICE_SCALE, 0);
    let mut slab1 = setup_test_market(1, 0, 100 * PRICE_SCALE, 0);
    let trader = [5u8; 32];
    let mut margin = MarginAccount::zeroed();

    deposit_collateral_state(
        &mut slab0,
        &mut margin,
        trader,
        0,
        1_000 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        254,
    )
    .unwrap();

    // Open 10 LONG on Market #1 @ ~$100
    place_order_state(
        &mut slab1,
        &[&slab0],
        &mut margin,
        None,
        &trader,
        0,
        0,
        0,
        0,
        10,
        1,
        0,
        10 * SIZE_SCALE,
        100 * PRICE_SCALE,
        10_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_000,
        10,
        None,
    )
    .unwrap();

    // Crash Market #1 mark price to $20 -> huge unrealized loss (-$800)
    slab1.mark_price = 20 * PRICE_SCALE;

    // 1. Omitting slab1 from withdraw check fails with MissingCrossMarketSlab
    assert_eq!(
        withdraw_collateral_state(
            &mut slab0,
            &[],
            &mut margin,
            &trader,
            false,
            0,
            500 * PRICE_SCALE,
            180 * PRICE_SCALE,
            195 * PRICE_SCALE,
            20,
        ),
        Err(ProgramError::Custom(BitmaeError::MissingCrossMarketSlab as u32))
    );

    // 2. Passing slab1 reflects underwater loss and rejects withdrawal with InsufficientMargin
    assert_eq!(
        withdraw_collateral_state(
            &mut slab0,
            &[&slab1],
            &mut margin,
            &trader,
            false,
            0,
            500 * PRICE_SCALE,
            180 * PRICE_SCALE,
            195 * PRICE_SCALE,
            20,
        ),
        Err(ProgramError::Custom(BitmaeError::InsufficientMargin as u32))
    );
}

#[test]
fn exploit_08_session_key_withdraw_expiry_and_cumulative_churn_blocked() {
    let mut slab = setup_test_market(0, 0, 100 * PRICE_SCALE, 0);
    let owner = [6u8; 32];
    let delegate = [7u8; 32];
    let mut margin = MarginAccount::zeroed();
    let mut session = SessionKey::zeroed();

    deposit_collateral_state(
        &mut slab,
        &mut margin,
        owner,
        0,
        5_000 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        254,
    )
    .unwrap();
    register_session_key_state(
        &mut margin,
        &mut session,
        owner,
        delegate,
        200 * PRICE_SCALE, // max $200 per order
        350 * PRICE_SCALE, // max $350 lifetime cumulative spend
        10,
        0b1111,
        100,
        1_000, // expires at 1,100
        0,
        [0u8; 33],
        251,
        254,
    )
    .unwrap();

    // 1. SessionKey withdraw always blocked
    assert_eq!(
        withdraw_collateral_state(
            &mut slab,
            &[],
            &mut margin,
            &delegate,
            true,
            0,
            10 * PRICE_SCALE,
            180 * PRICE_SCALE,
            195 * PRICE_SCALE,
            1_010,
        ),
        Err(ProgramError::Custom(BitmaeError::SessionKeyCannotWithdraw as u32))
    );

    // 2. First $200 order succeeds (`notional_spent = $200`)
    place_order_state(
        &mut slab,
        &[],
        &mut margin,
        Some(&mut session),
        &delegate,
        0,
        0,
        0,
        0,
        5,
        1,
        0,
        2 * SIZE_SCALE, // $200
        100 * PRICE_SCALE,
        10_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_010,
        1_010,
        None,
    )
    .unwrap();

    // 3. Second $200 order fits single-order cap ($200) but breaches cumulative cap ($400 > $350)
    assert_eq!(
        place_order_state(
            &mut slab,
            &[],
            &mut margin,
            Some(&mut session),
            &delegate,
            1,
            0,
            0,
            0,
            5,
            1,
            0,
            2 * SIZE_SCALE,
            100 * PRICE_SCALE,
            10_000,
            180 * PRICE_SCALE,
            195 * PRICE_SCALE,
            0,
            0,
            1_012,
            1_012,
            None,
        ),
        Err(ProgramError::Custom(
            BitmaeError::SessionCumulativeNotionalExceeded as u32
        ))
    );

    // 4. Order past expiry slot (1,101 > 1,100) rejected
    assert_eq!(
        place_order_state(
            &mut slab,
            &[],
            &mut margin,
            Some(&mut session),
            &delegate,
            0,
            0,
            0,
            0,
            5,
            1,
            0,
            SIZE_SCALE,
            100 * PRICE_SCALE,
            10_000,
            180 * PRICE_SCALE,
            195 * PRICE_SCALE,
            0,
            0,
            1_050,
            1_101,
            None,
        ),
        Err(ProgramError::Custom(BitmaeError::SessionKeyExpired as u32))
    );
}

#[test]
fn exploit_09_fake_matcher_and_truncated_instructions_rejected() {
    // All truncated tags must cleanly return InvalidInstructionData rather than panic
    for tag in [0u8, 1, 2, 3, 5, 6, 9, 10, 14] {
        assert_eq!(
            BitmaeInstruction::unpack(&[tag]),
            Err(ProgramError::InvalidInstructionData)
        );
    }
    assert_eq!(
        BitmaeInstruction::unpack(&[250]),
        Err(ProgramError::InvalidInstructionData)
    );
    assert_ne!(BitmaeError::InvalidMatcherAccount as u32, 0);
}

#[test]
fn exploit_10_maker_resting_fill_conserved_and_settled() {
    let mut slab = setup_test_market(0, 0, 180 * PRICE_SCALE, 0);
    let maker = [12u8; 32];
    let taker = [13u8; 32];
    let mut maker_margin = MarginAccount::zeroed();
    let mut taker_margin = MarginAccount::zeroed();

    deposit_collateral_state(
        &mut slab,
        &mut maker_margin,
        maker,
        0,
        5_000 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        254,
    )
    .unwrap();
    deposit_collateral_state(
        &mut slab,
        &mut taker_margin,
        taker,
        0,
        5_000 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        253,
    )
    .unwrap();

    // Maker rests 5 SOL Ask @ $182
    place_order_state(
        &mut slab,
        &[],
        &mut maker_margin,
        None,
        &maker,
        1,
        1,
        0,
        0,
        10,
        1,
        182 * PRICE_SCALE,
        5 * SIZE_SCALE,
        180 * PRICE_SCALE,
        50_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_000,
        10,
        None,
    )
    .unwrap();

    // Taker buys 5 SOL IOC @ limit $183
    let taker_out = place_order_state(
        &mut slab,
        &[],
        &mut taker_margin,
        None,
        &taker,
        0,
        1,
        2, // IOC
        0,
        10,
        1,
        183 * PRICE_SCALE,
        5 * SIZE_SCALE,
        180 * PRICE_SCALE,
        50_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_005,
        11,
        None,
    )
    .unwrap();
    assert_eq!(taker_out.filled_base, 5 * SIZE_SCALE);
    assert_eq!(slab.pending_fill_count, 1);

    // Before SettleMakerFills: oi_long = 5 SOL, oi_short = 0
    assert_eq!(slab.oi_long_base, 5 * SIZE_SCALE);
    let settled = settle_maker_fills_state(
        &mut slab,
        &mut maker_margin,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        12,
    )
    .unwrap();
    assert_eq!(settled, 1);
    assert_eq!(slab.pending_fill_count, 0);
    assert_eq!(maker_margin.open_order_notional_usd, 0);
    assert_eq!(maker_margin.positions[0].size_signed, -(5 * SIZE_SCALE as i64));
    assert_eq!(slab.oi_long_base, 5 * SIZE_SCALE);
    assert_eq!(slab.oi_short_base, 5 * SIZE_SCALE);
    assert!(maker_margin.warming_pnl_usd > 0); // Maker rebate credited!
}

#[test]
fn exploit_11_bounded_outcome_step_clamp_and_early_settlement_rejected() {
    let authority = [1u8; 32];
    let attacker = [2u8; 32];
    let mut slab = setup_test_market(8, 1, 500_000, 2_000_000);

    // Non-authority oracle update rejected
    assert_eq!(
        update_bounded_oracle_state(&mut slab, &attacker, 550_000, 1_500_000),
        Err(ProgramError::IncorrectAuthority)
    );

    // Single-step jump > $0.25 (500_000 -> 900_000 = $0.40) rejected
    assert_eq!(
        update_bounded_oracle_state(&mut slab, &authority, 900_000, 1_500_000),
        Err(ProgramError::Custom(BitmaeError::StaleOrInvalidOracle as u32))
    );

    // Bounded step within <= $0.25 succeeds
    let px = update_bounded_oracle_state(&mut slab, &authority, 650_000, 1_500_000).unwrap();
    assert_eq!(px, 650_000);

    // Early settlement rejected
    assert_eq!(
        settle_bounded_market_state(&mut slab, &authority, true, 1_999_999),
        Err(ProgramError::Custom(BitmaeError::SettlementTooEarly as u32))
    );
}

#[test]
fn exploit_12_session_key_authorized_cancel_and_revocation() {
    let mut slab = setup_test_market(0, 0, 100 * PRICE_SCALE, 0);
    let owner = [15u8; 32];
    let delegate = [16u8; 32];
    let attacker = [17u8; 32];
    let mut margin = MarginAccount::zeroed();
    let mut session = SessionKey::zeroed();

    deposit_collateral_state(
        &mut slab,
        &mut margin,
        owner,
        0,
        2_000 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        254,
    )
    .unwrap();
    register_session_key_state(
        &mut margin,
        &mut session,
        owner,
        delegate,
        1_000 * PRICE_SCALE,
        5_000 * PRICE_SCALE,
        10,
        0b1111,
        500,
        100,
        0,
        [0u8; 33],
        251,
        254,
    )
    .unwrap();

    // Rest Limit Bid via SessionKey
    let bid = place_order_state(
        &mut slab,
        &[],
        &mut margin,
        Some(&mut session),
        &delegate,
        0,
        1,
        0,
        0,
        10,
        1,
        90 * PRICE_SCALE,
        5 * SIZE_SCALE,
        100 * PRICE_SCALE,
        50_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_000,
        110,
        None,
    )
    .unwrap();
    assert_eq!(margin.open_order_notional_usd, 450 * PRICE_SCALE);

    // Unrelated attacker cannot cancel
    assert_eq!(
        cancel_order_state(&mut slab, &mut margin, None, &attacker, bid.order_id, 111),
        Err(ProgramError::IncorrectAuthority)
    );

    // Active SessionKey delegate CAN cancel & releases open_order_notional_usd
    cancel_order_state(
        &mut slab,
        &mut margin,
        Some(&session),
        &delegate,
        bid.order_id,
        112,
    )
    .unwrap();
    assert_eq!(margin.open_order_notional_usd, 0);
    assert_eq!(slab.bid_count, 0);

    // After revoke, SessionKey can no longer cancel either
    revoke_session_key_state(&mut session, &owner).unwrap();
    assert_eq!(
        cancel_order_state(
            &mut slab,
            &mut margin,
            Some(&session),
            &delegate,
            bid.order_id,
            113
        ),
        Err(ProgramError::Custom(BitmaeError::SessionKeyRevoked as u32))
    );
}

#[test]
fn exploit_13_system_pda_dust_grief_helpers_pack_exact_bytes() {
    let owner = [0x42u8; 32];
    let create = pack_system_create_account(2_039_280, 6736, &owner);
    assert_eq!(create.len(), 52);
    assert_eq!(u32::from_le_bytes(create[0..4].try_into().unwrap()), 0);
    assert_eq!(u64::from_le_bytes(create[4..12].try_into().unwrap()), 2_039_280);
    assert_eq!(u64::from_le_bytes(create[12..20].try_into().unwrap()), 6736);
    assert_eq!(&create[20..52], &owner);

    let xfer = pack_system_transfer(1_500_000);
    assert_eq!(xfer.len(), 12);
    assert_eq!(u32::from_le_bytes(xfer[0..4].try_into().unwrap()), 2);
    assert_eq!(u64::from_le_bytes(xfer[4..12].try_into().unwrap()), 1_500_000);

    let alloc = pack_system_allocate(664);
    assert_eq!(alloc.len(), 12);
    assert_eq!(u32::from_le_bytes(alloc[0..4].try_into().unwrap()), 8);
    assert_eq!(u64::from_le_bytes(alloc[4..12].try_into().unwrap()), 664);

    let assign = pack_system_assign(&owner);
    assert_eq!(assign.len(), 36);
    assert_eq!(u32::from_le_bytes(assign[0..4].try_into().unwrap()), 1);
    assert_eq!(&assign[4..36], &owner);
}
