use bitmae_math::bounded::{normalize_market_price, validate_bounded_settlement, MarketKind};
use bitmae_math::constants::{
    BOUNDED_MAX_PRICE, BOUNDED_MIN_PRICE, BOUNDED_SETTLE_NO, BOUNDED_SETTLE_YES, HAIRCUT_SCALE,
    PRICE_SCALE, SIZE_SCALE,
};
use bitmae_math::funding::{
    advance_cumulative_funding, compute_clamped_funding_rate, settle_position_funding,
};
use bitmae_math::margin::{
    compute_margin_health, compute_notional_usd, compute_partial_liquidation, compute_position_pnl,
    estimate_liquidation_price, evaluate_collateral, CollateralBalances, CollateralPrices,
};
use bitmae_math::prop_amm::quote_prop_amm;
use bitmae_math::solvency::{
    compute_haircut_ratio, compute_warmup_bps, effective_withdrawable_pnl,
};
use proptest::prelude::*;

#[test]
fn test_haircut_conservation_and_monotonicity() {
    // Vault = $1,000,000, Protected Principal = $800,000, Positive PnL = $400,000 -> H = 0.5
    let h = compute_haircut_ratio(1_000_000_000_000, 800_000_000_000, 400_000_000_000).unwrap();
    assert_eq!(h, 500_000); // 0.5 * 1e6

    // Over-collateralized: Vault = $1,500,000 -> H = 1.0
    let h_full =
        compute_haircut_ratio(1_500_000_000_000, 800_000_000_000, 400_000_000_000).unwrap();
    assert_eq!(h_full, HAIRCUT_SCALE);

    // Underwater principal: Vault = $700,000 < $800,000 -> H = 0
    let h_zero =
        compute_haircut_ratio(700_000_000_000, 800_000_000_000, 400_000_000_000).unwrap();
    assert_eq!(h_zero, 0);

    // Warmup + Haircut
    let warmed_bps = compute_warmup_bps(150, 300); // 50% warmed
    assert_eq!(warmed_bps, 5_000);
    let eff = effective_withdrawable_pnl(100_000_000, warmed_bps, h).unwrap(); // $100 * 0.5 * 0.5 = $25
    assert_eq!(eff, 25_000_000);
}

#[test]
fn test_crankless_funding_symmetry_and_clamp() {
    let oracle = 180 * PRICE_SCALE;
    let mark = 181_800_000; // +1% premium -> clamped to +400 bps? No, 100 bps < 400 bps cap
    let rate = compute_clamped_funding_rate(mark, oracle).unwrap();
    assert_eq!(rate, 10_000_000_000); // 0.01 * 1e12

    // Over 1 hour, 2 SOL long pays 2 * $180 * 0.01 = $3.60; 2 SOL short earns +$3.60
    let step = advance_cumulative_funding(0, 0, mark, oracle, 3600).unwrap();
    let long_pnl =
        settle_position_funding(2 * SIZE_SCALE as i64, 0, step.new_cum_long, step.new_cum_short)
            .unwrap();
    let short_pnl = settle_position_funding(
        -(2 * SIZE_SCALE as i64),
        0,
        step.new_cum_long,
        step.new_cum_short,
    )
    .unwrap();
    assert_eq!(long_pnl, -3_600_000);
    assert_eq!(short_pnl, 3_600_000);

    // Extreme mark premium clamps at +400 bps/hr
    let extreme_rate = compute_clamped_funding_rate(400 * PRICE_SCALE, oracle).unwrap();
    assert_eq!(extreme_rate, 40_000_000_000); // 0.04 * 1e12
}

#[test]
fn test_multi_collateral_and_partial_liquidation() {
    let balances = CollateralBalances {
        usdc: 50 * PRICE_SCALE,    // $50 * 1.00 = $50
        sol: SIZE_SCALE,           // $100 * 0.85 = $85
        jitosol: SIZE_SCALE,       // $110 * 0.80 = $88
    };
    let prices = CollateralPrices {
        usdc_price: PRICE_SCALE,
        sol_price: 100 * PRICE_SCALE,
        jitosol_price: 110 * PRICE_SCALE,
    };
    let val = evaluate_collateral(balances, prices).unwrap();
    assert_eq!(val.raw_usd, 260 * PRICE_SCALE as u128);
    assert_eq!(val.weighted_usd, 223 * PRICE_SCALE as u128);

    // 100 SOL position at $100 -> $10,000 notional, IMR 5% ($500), MMR 2.5% ($250)
    let notional = compute_notional_usd(100 * SIZE_SCALE as i64, 100 * PRICE_SCALE).unwrap();
    assert_eq!(notional, 10_000 * PRICE_SCALE as u128);
    let pnl = compute_position_pnl(100 * SIZE_SCALE as i64, 100 * PRICE_SCALE, 99 * PRICE_SCALE)
        .unwrap();
    assert_eq!(pnl, -100 * PRICE_SCALE as i128);

    // Equity = 223 - 100 = 123 < MMR 250 -> liquidatable
    let health = compute_margin_health(val.weighted_usd, pnl, notional, 500, 250).unwrap();
    assert!(!health.is_initial_healthy);
    assert!(health.is_liquidatable);

    // Partial liquidation should close LESS than full 100 SOL and convert only needed SOL shortfall
    let plan = compute_partial_liquidation(
        100 * SIZE_SCALE as i64,
        99 * PRICE_SCALE,
        health.equity_usd,
        250,
        balances,
        prices,
        60 * PRICE_SCALE, // $60 USDC deficit -> needs 0.6 SOL
    )
    .unwrap();
    assert!(plan.close_size_base > 0);
    assert!(plan.close_size_base < 100 * SIZE_SCALE);
    assert_eq!(plan.min_sol_conversion_base, 600_000);
    assert_eq!(plan.min_jitosol_conversion_base, 0);

    // Liquidation price sanity
    let liq_long = estimate_liquidation_price(
        10 * SIZE_SCALE as i64,
        100 * PRICE_SCALE,
        100 * PRICE_SCALE as u128,
        250,
        5,
    )
    .unwrap();
    assert!(liq_long > 88 * PRICE_SCALE && liq_long < 94 * PRICE_SCALE);
}

#[test]
fn test_prop_amm_confidence_widening_and_inventory_skew() {
    let oracle = 100 * PRICE_SCALE;
    // Tight confidence, flat inventory: symmetric spread
    let buy_flat = quote_prop_amm(oracle, 10_000, 0, 100 * SIZE_SCALE, 5, 40, 10_000, true, SIZE_SCALE).unwrap();
    let sell_flat = quote_prop_amm(oracle, 10_000, 0, 100 * SIZE_SCALE, 5, 40, 10_000, false, SIZE_SCALE).unwrap();
    assert!(buy_flat.exec_price > oracle);
    assert!(sell_flat.exec_price < oracle);

    // Volatile confidence spike -> wider spread
    let buy_vol = quote_prop_amm(oracle, 2_000_000, 0, 100 * SIZE_SCALE, 5, 40, 10_000, true, SIZE_SCALE).unwrap();
    assert!(buy_vol.exec_price > buy_flat.exec_price);
    assert!(buy_vol.conf_widening_bps > buy_flat.conf_widening_bps);

    // Heavy long inventory (+80%) -> quotes shade DOWN to incentivize buys
    let buy_long_inv = quote_prop_amm(
        oracle,
        10_000,
        80 * SIZE_SCALE as i64,
        100 * SIZE_SCALE,
        5,
        80,
        10_000,
        true,
        SIZE_SCALE,
    )
    .unwrap();
    assert!(buy_long_inv.skew_bps < 0);
    assert!(buy_long_inv.exec_price < buy_flat.exec_price);
}

#[test]
fn test_bounded_outcome_market_normalization() {
    assert_eq!(
        normalize_market_price(MarketKind::BoundedOutcomePerp, 0).unwrap(),
        BOUNDED_MIN_PRICE
    );
    assert_eq!(
        normalize_market_price(MarketKind::BoundedOutcomePerp, 2_000_000).unwrap(),
        BOUNDED_MAX_PRICE
    );
    assert_eq!(
        normalize_market_price(MarketKind::BoundedOutcomePerp, 645_000).unwrap(),
        645_000
    );
    assert_eq!(validate_bounded_settlement(true), BOUNDED_SETTLE_YES);
    assert_eq!(validate_bounded_settlement(false), BOUNDED_SETTLE_NO);
}

proptest! {
    #[test]
    fn prop_haircut_global_conservation(
        vault in 0u64..=1_000_000_000_000u64,
        principal in 0u64..=1_000_000_000_000u64,
        p1 in 0u64..=500_000_000_000u64,
        p2 in 0u64..=500_000_000_000u64,
        p3 in 0u64..=500_000_000_000u64,
        warmed in 0u64..=10_000u64,
    ) {
        let total_pos = (p1 as u128) + (p2 as u128) + (p3 as u128);
        let h = compute_haircut_ratio(vault as u128, principal as u128, total_pos).unwrap();
        prop_assert!(h <= HAIRCUT_SCALE);

        let e1 = effective_withdrawable_pnl(p1 as u128, warmed, h).unwrap();
        let e2 = effective_withdrawable_pnl(p2 as u128, warmed, h).unwrap();
        let e3 = effective_withdrawable_pnl(p3 as u128, warmed, h).unwrap();
        let residual = (vault as u128).saturating_sub(principal as u128);
        prop_assert!(e1 + e2 + e3 <= residual);
    }

    #[test]
    fn prop_crankless_funding_path_independence(
        oracle in 1_000u64..=500_000_000_000u64,
        premium_bps in -600i64..=600i64,
        t1 in 0i64..=1800i64,
        t2 in 0i64..=1800i64,
    ) {
        let mark_signed = (oracle as i128) + ((oracle as i128) * (premium_bps as i128)) / 10_000;
        let mark = mark_signed.max(1) as u64;

        let single = advance_cumulative_funding(0, 0, mark, oracle, t1 + t2).unwrap();
        let s1 = advance_cumulative_funding(0, 0, mark, oracle, t1).unwrap();
        let s2 = advance_cumulative_funding(s1.new_cum_long, s1.new_cum_short, mark, oracle, t2).unwrap();

        let delta = (single.new_cum_long - s2.new_cum_long).abs();
        prop_assert!(delta <= 2); // At most 1 unit rounding per step
    }

    #[test]
    fn prop_prop_amm_ask_ge_bid_same_inventory(
        oracle in 10_000u64..=100_000_000_000u64,
        conf in 0u64..=100_000_000u64,
        base_spread in 1u16..=100u16,
        skew_k in 0u16..=200u16,
        size in 1u64..=10_000_000u64,
    ) {
        let max_inv = 100_000_000u64;
        let ask = quote_prop_amm(oracle, conf, 0, max_inv, base_spread, skew_k, 10_000, true, size).unwrap();
        let bid = quote_prop_amm(oracle, conf, 0, max_inv, base_spread, skew_k, 10_000, false, size).unwrap();
        prop_assert!(ask.exec_price >= bid.exec_price);
    }

    #[test]
    fn prop_bounded_outcome_always_within_range(raw in any::<u64>()) {
        let clamped = normalize_market_price(MarketKind::BoundedOutcomePerp, raw).unwrap();
        prop_assert!(clamped >= BOUNDED_MIN_PRICE);
        prop_assert!(clamped <= BOUNDED_MAX_PRICE);
    }
}
