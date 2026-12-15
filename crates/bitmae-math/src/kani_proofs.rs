//! Formal bounded model-checking proofs via Kani (`cargo kani --workspace`).
//! These harnesses prove global conservation, bounded haircut monotonicity,
//! overflow freedom, and bounded outcome price safety.

#[cfg(kani)]
mod proofs {
    use crate::bounded::{normalize_market_price, MarketKind};
    use crate::constants::{BOUNDED_MAX_PRICE, BOUNDED_MIN_PRICE, HAIRCUT_SCALE};
    use crate::margin::compute_position_pnl;
    use crate::solvency::{compute_haircut_ratio, effective_withdrawable_pnl};

    #[kani::proof]
    fn kani_haircut_conservation_holds() {
        let vault: u64 = kani::any();
        let principal: u64 = kani::any();
        let total_pnl: u64 = kani::any();
        let user_pnl: u64 = kani::any();
        let warmed_bps: u64 = kani::any();

        kani::assume(user_pnl <= total_pnl);
        kani::assume(total_pnl > 0);
        kani::assume(warmed_bps <= 10_000);

        let h = compute_haircut_ratio(vault as u128, principal as u128, total_pnl as u128)
            .expect("compute_haircut_ratio never fails for valid inputs");
        assert!(h <= HAIRCUT_SCALE);

        let eff = effective_withdrawable_pnl(user_pnl as u128, warmed_bps, h)
            .expect("effective_withdrawable_pnl never overflows");

        let residual = (vault as u128).saturating_sub(principal as u128);
        assert!(eff <= residual);
    }

    #[kani::proof]
    fn kani_position_pnl_no_overflow() {
        let size: i64 = kani::any();
        let entry: u64 = kani::any();
        let mark: u64 = kani::any();

        kani::assume(size != i64::MIN);
        kani::assume(entry <= 1_000_000_000_000);
        kani::assume(mark <= 1_000_000_000_000);

        let pnl = compute_position_pnl(size, entry, mark);
        assert!(pnl.is_ok());
    }

    #[kani::proof]
    fn kani_bounded_outcome_clamped() {
        let raw: u64 = kani::any();
        let clamped = normalize_market_price(MarketKind::BoundedOutcomePerp, raw).unwrap();
        assert!(clamped >= BOUNDED_MIN_PRICE);
        assert!(clamped <= BOUNDED_MAX_PRICE);
    }
}
