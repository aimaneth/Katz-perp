use bytemuck::Zeroable;
use bitmae_matcher::instruction::MatcherInstruction;
use bitmae_matcher::processor::{
    initialize_matcher_state, quote_and_fill_state, update_matcher_params_state,
};
use bitmae_matcher::state::{MatcherState, MATCHER_MAGIC, MATCHER_STATE_SIZE};
use bitmae_math::constants::{PRICE_SCALE, SIZE_SCALE};

#[test]
fn test_matcher_lifecycle_and_cpi_signer_enforcement() {
    let authority = [1u8; 32];
    let slab_key = [2u8; 32];
    let rogue_caller = [9u8; 32];

    let mut state = MatcherState::zeroed();
    assert_eq!(core::mem::size_of::<MatcherState>(), MATCHER_STATE_SIZE);

    initialize_matcher_state(
        &mut state,
        authority,
        slab_key,
        5,     // 5 bps half spread
        60,    // skew k = 60 bps
        10_000,
        1_000 * SIZE_SCALE,
    )
    .unwrap();
    assert_eq!(state.magic, MATCHER_MAGIC);

    // Reject rogue non-slab caller
    assert!(quote_and_fill_state(
        &mut state,
        &rogue_caller,
        180 * PRICE_SCALE,
        50_000,
        true,
        10 * SIZE_SCALE,
    )
    .is_err());

    // Valid CPI buy from bound MarketSlab updates net_inventory_base negatively
    let buy_q = quote_and_fill_state(
        &mut state,
        &slab_key,
        180 * PRICE_SCALE,
        50_000,
        true,
        100 * SIZE_SCALE,
    )
    .unwrap();
    assert!(buy_q.exec_price > 180 * PRICE_SCALE);
    assert_eq!(state.net_inventory_base, -(100 * SIZE_SCALE as i64));
    assert_eq!(state.quote_count, 1);

    // Pause and resume via authority
    assert!(update_matcher_params_state(
        &mut state,
        &rogue_caller,
        10,
        60,
        10_000,
        1_000 * SIZE_SCALE,
        0
    )
    .is_err());
    update_matcher_params_state(
        &mut state,
        &authority,
        10,
        60,
        10_000,
        1_000 * SIZE_SCALE,
        0,
    )
    .unwrap();
    assert!(quote_and_fill_state(
        &mut state,
        &slab_key,
        180 * PRICE_SCALE,
        50_000,
        false,
        10 * SIZE_SCALE,
    )
    .is_err());
}

#[test]
fn test_matcher_instruction_roundtrip() {
    let init_ix = MatcherInstruction::InitializeMatcher {
        market_slab: [7u8; 32],
        base_spread_bps: 3,
        skew_k_bps: 35,
        conf_mult_bps: 10_000,
        max_inventory_base: 50_000 * SIZE_SCALE,
        bump: 251,
    };
    let mut init_buf = [0u8; 64];
    let init_n = init_ix.pack(&mut init_buf).unwrap();
    assert_eq!(init_n, 48);
    let init_decoded = MatcherInstruction::unpack(&init_buf[..init_n]).unwrap();
    assert_eq!(init_ix, init_decoded);

    let ix = MatcherInstruction::QuoteAndFill {
        oracle_price: 185_250_000,
        oracle_conf: 120_000,
        is_buy: 1,
        size_base: 5_000_000,
    };
    let mut buf = [0u8; 64];
    let n = ix.pack(&mut buf).unwrap();
    let decoded = MatcherInstruction::unpack(&buf[..n]).unwrap();
    assert_eq!(ix, decoded);
}
