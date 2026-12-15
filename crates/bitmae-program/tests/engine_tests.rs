use bytemuck::Zeroable;
use bitmae_math::constants::{HAIRCUT_SCALE, PRICE_SCALE, SIZE_SCALE};
use bitmae_program::instruction::BitmaeInstruction;
use bitmae_program::processor::{
    cancel_all_orders_state, cancel_order_state, deposit_collateral_state, initialize_market_state,
    liquidate_account_state, place_order_state, register_session_key_state,
    revoke_session_key_state, settle_bounded_market_state, settle_maker_fills_state,
    withdraw_collateral_state,
};
use bitmae_program::state::{
    BookOrder, MakerFillEvent, MarginAccount, MarketSlab, PositionSlot, SessionKey, BOOK_ORDER_SIZE,
    MAKER_FILL_EVENT_SIZE, MARGIN_ACCOUNT_SIZE, MARKET_SLAB_SIZE, POSITION_SLOT_SIZE,
    SESSION_KEY_SIZE,
};

#[test]
fn test_exact_zero_copy_pod_sizes_match_sdk() {
    assert_eq!(core::mem::size_of::<BookOrder>(), BOOK_ORDER_SIZE);
    assert_eq!(core::mem::size_of::<MakerFillEvent>(), MAKER_FILL_EVENT_SIZE);
    assert_eq!(core::mem::size_of::<MarketSlab>(), MARKET_SLAB_SIZE);
    assert_eq!(core::mem::size_of::<PositionSlot>(), POSITION_SLOT_SIZE);
    assert_eq!(core::mem::size_of::<MarginAccount>(), MARGIN_ACCOUNT_SIZE);
    assert_eq!(core::mem::size_of::<SessionKey>(), SESSION_KEY_SIZE);
    assert_eq!(BOOK_ORDER_SIZE, 64);
    assert_eq!(MAKER_FILL_EVENT_SIZE, 64);
    assert_eq!(MARKET_SLAB_SIZE, 6736);
    assert_eq!(MARGIN_ACCOUNT_SIZE, 664);
    assert_eq!(SESSION_KEY_SIZE, 136);
}

#[test]
fn test_full_slab_session_key_orderbook_liquidation_lifecycle() {
    let authority = [1u8; 32];
    let trader = [2u8; 32];
    let maker = [3u8; 32];
    let delegate = [4u8; 32];
    let keeper = [5u8; 32];

    let mut slab = MarketSlab::zeroed();
    let mut trader_margin = MarginAccount::zeroed();
    let mut maker_margin = MarginAccount::zeroed();
    let mut keeper_margin = MarginAccount::zeroed();
    let mut session = SessionKey::zeroed();

    let mut sym = [0u8; 16];
    sym[..8].copy_from_slice(b"SOL-PERP");

    initialize_market_state(
        &mut slab,
        authority,
        0,
        0,   // ContinuousPerp
        255, // slab_bump
        50,  // 50x
        500, // 5% IMR
        250, // 2.5% MMR
        5,   // 5 bps taker
        1,
        180 * PRICE_SCALE,
        0,
        sym,
        [7u8; 32],
        [17u8; 32],
        [27u8; 32],
        [8u8; 32],
        [18u8; 32],
        [28u8; 32],
        [30u8; 32],
        [31u8; 32],
        [32u8; 32],
        [9u8; 32],
        [10u8; 32],
    )
    .unwrap();
    assert_eq!(slab.haircut_ratio, HAIRCUT_SCALE);

    // Multi-collateral deposit: trader deposits $250 USDC + 1 SOL ($180 * 0.85 = $153) => $403 weighted
    deposit_collateral_state(
        &mut slab,
        &mut trader_margin,
        trader,
        0,
        250 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        254,
    )
    .unwrap();
    deposit_collateral_state(
        &mut slab,
        &mut trader_margin,
        trader,
        1,
        SIZE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        254,
    )
    .unwrap();
    deposit_collateral_state(
        &mut slab,
        &mut maker_margin,
        maker,
        0,
        10_000 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        253,
    )
    .unwrap();
    deposit_collateral_state(
        &mut slab,
        &mut keeper_margin,
        keeper,
        0,
        100 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        252,
    )
    .unwrap();

    // Register trade-only SessionKey with $2,000 single-order / $10,000 cumulative cap & 20x leverage
    register_session_key_state(
        &mut trader_margin,
        &mut session,
        trader,
        delegate,
        2_000 * PRICE_SCALE,
        10_000 * PRICE_SCALE,
        20,
        0b1111,
        500,
        1000,
        0,
        [0u8; 33],
        251,
        254,
    )
    .unwrap();
    assert_eq!(session.can_withdraw, 0);

    // SessionKey CANNOT withdraw collateral
    assert!(withdraw_collateral_state(
        &mut slab,
        &[],
        &mut trader_margin,
        &delegate,
        true,
        0,
        10 * PRICE_SCALE,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        1001,
    )
    .is_err());

    // Maker posts resting Limit Ask on Slab: 5 SOL @ $181
    let maker_res = place_order_state(
        &mut slab,
        &[],
        &mut maker_margin,
        None,
        &maker,
        1, // Ask/Short
        1, // Limit
        0, // GTC
        0,
        10,
        1,
        181 * PRICE_SCALE,
        5 * SIZE_SCALE,
        180 * PRICE_SCALE,
        50_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_000,
        1_010,
        None,
    )
    .unwrap();
    assert_eq!(maker_res.resting_base, 5 * SIZE_SCALE);
    assert_eq!(slab.ask_count, 1);
    assert_eq!(maker_margin.open_order_notional_usd, 5 * 181 * PRICE_SCALE);

    // ALO Post-Only Bid crossing $181 ask MUST fail
    assert!(place_order_state(
        &mut slab,
        &[],
        &mut trader_margin,
        Some(&mut session),
        &delegate,
        0,
        1,
        1, // ALO
        0,
        10,
        1,
        182 * PRICE_SCALE,
        2 * SIZE_SCALE,
        180 * PRICE_SCALE,
        50_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_005,
        1_011,
        None,
    )
    .is_err());

    // Trader Market Long 10 SOL via SessionKey: fills 5 SOL @ $181 on Slab + 5 SOL via Prop-AMM!
    let taker_res = place_order_state(
        &mut slab,
        &[],
        &mut trader_margin,
        Some(&mut session),
        &delegate,
        0,
        0, // Market
        0,
        0,
        15,
        1,
        0,
        10 * SIZE_SCALE,
        180 * PRICE_SCALE,
        50_000,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        0,
        0,
        1_100,
        1_015,
        None,
    )
    .unwrap();
    assert_eq!(taker_res.filled_base, 10 * SIZE_SCALE);
    assert_eq!(slab.ask_count, 0);
    assert_eq!(slab.pending_fill_count, 1);
    assert_eq!(trader_margin.positions[0].size_signed, 10 * SIZE_SCALE as i64);
    assert_eq!(session.orders_placed, 1);

    // Settle Maker's resting fill into maker_margin
    let settled = settle_maker_fills_state(
        &mut slab,
        &mut maker_margin,
        180 * PRICE_SCALE,
        195 * PRICE_SCALE,
        1_016,
    )
    .unwrap();
    assert_eq!(settled, 1);
    assert_eq!(slab.pending_fill_count, 0);
    assert_eq!(maker_margin.positions[0].size_signed, -(5 * SIZE_SCALE as i64));
    assert_eq!(maker_margin.open_order_notional_usd, 0);

    // Price crashes to $145 -> Trader equity drops below MMR ($36.25) -> Permissionless Keeper partial liquidation
    let closed = liquidate_account_state(
        &mut slab,
        &[],
        &mut trader_margin,
        Some(&mut keeper_margin),
        145 * PRICE_SCALE,
        145 * PRICE_SCALE,
        160 * PRICE_SCALE,
        1_500,
        1_018,
    )
    .unwrap();
    assert!(closed > 0);
    assert!(keeper_margin.usdc_balance > 100 * PRICE_SCALE);

    // Revoking session key immediately blocks subsequent session orders
    revoke_session_key_state(&mut session, &trader).unwrap();
    assert!(place_order_state(
        &mut slab,
        &[],
        &mut trader_margin,
        Some(&mut session),
        &delegate,
        0,
        0,
        0,
        0,
        10,
        1,
        0,
        SIZE_SCALE,
        145 * PRICE_SCALE,
        50_000,
        145 * PRICE_SCALE,
        160 * PRICE_SCALE,
        0,
        0,
        1_600,
        1_020,
        None,
    )
    .is_err());

    // Cancel flow check
    let rest_bid = place_order_state(
        &mut slab,
        &[],
        &mut maker_margin,
        None,
        &maker,
        0,
        1,
        0,
        0,
        5,
        1,
        140 * PRICE_SCALE,
        3 * SIZE_SCALE,
        145 * PRICE_SCALE,
        50_000,
        145 * PRICE_SCALE,
        160 * PRICE_SCALE,
        0,
        0,
        1_650,
        1_025,
        None,
    )
    .unwrap();
    assert_eq!(maker_margin.open_order_notional_usd, 3 * 140 * PRICE_SCALE);
    cancel_order_state(
        &mut slab,
        &mut maker_margin,
        None,
        &maker,
        rest_bid.order_id,
        1_026,
    )
    .unwrap();
    assert_eq!(slab.bid_count, 0);
    assert_eq!(maker_margin.open_order_notional_usd, 0);
    assert_eq!(
        cancel_all_orders_state(&mut slab, &mut maker_margin, None, &maker, 1_027).unwrap(),
        0
    );
}

#[test]
fn test_bounded_outcome_market_and_instruction_packing() {
    let authority = [11u8; 32];
    let mut slab = MarketSlab::zeroed();
    let mut sym = [0u8; 16];
    sym[..11].copy_from_slice(b"SOL-300-DEC");

    initialize_market_state(
        &mut slab,
        authority,
        8,
        1, // BoundedOutcomePerp [0, $1.00]
        250,
        10,
        1000,
        500,
        5,
        1,
        620_000, // $0.62 probability
        2_000_000,
        sym,
        [1u8; 32],
        [2u8; 32],
        [3u8; 32],
        [4u8; 32],
        [5u8; 32],
        [6u8; 32],
        [7u8; 32],
        [8u8; 32],
        [9u8; 32],
        [10u8; 32],
        [11u8; 32],
    )
    .unwrap();

    // Early settlement before expiry_ts rejected
    assert!(settle_bounded_market_state(&mut slab, &authority, true, 1_500_000).is_err());
    // Settle YES at expiry -> $1.000
    let px = settle_bounded_market_state(&mut slab, &authority, true, 2_000_000).unwrap();
    assert_eq!(px, PRICE_SCALE);

    // Verify hardened v2 pack/unpack across critical instructions
    let ix = BitmaeInstruction::PlaceOrder {
        side: 0,
        order_type: 1,
        tif: 1,
        reduce_only: 0,
        leverage: 10,
        is_cross: 1,
        limit_price: 615_000,
        size_base: 500 * SIZE_SCALE,
        tp_price: 850_000,
        sl_price: 450_000,
    };
    let mut buf = [0u8; 64];
    let len = ix.pack(&mut buf).unwrap();
    assert_eq!(len, 40);
    let decoded = BitmaeInstruction::unpack(&buf[..len]).unwrap();
    assert_eq!(ix, decoded);
}
