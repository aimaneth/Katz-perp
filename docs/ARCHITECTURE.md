# Bitmae Protocol Technical Architecture

## 1. Why Bitmae Belongs Exclusively on Solana (and Outperforms ETH ZK Rollups like Lighter)

| Architectural Dimension | Lighter (ETH ZK-Rollup CLOB) | **Bitmae** (Solana-Native Sovereign Perp) |
|---|---|---|
| **Settlement** | Isolated L2 rollup bridging back to Ethereum mainnet | Native Solana L1 settlement (Alpenglow-ready ~150ms finality); collateral stays atomic with SPL / Token-2022 assets |
| **Execution Parallelism** | Single off-chain sequencer orders trades into ZK batches | **Isolated Sharded Slabs**: each market (`MarketSlab` PDA) executes in parallel across Sealevel threads |
| **Program Overhead** | Custom ZK circuits with centralized matching | Zero-copy **Pinocchio** (`#![no_std]`, `bytemuck`, `no_allocator!`) targeting ~28,400 CU per trade |
| **Toxic Flow Protection** | Off-chain FIFO matching against static makers | **Prop-AMM CPI Matcher** (`bitmae-matcher`) widening spreads via Pyth confidence bands + quadratic inventory skew |
| **Tail Solvency / ADL** | Forced Auto-Deleveraging closes hedged winners | **Percolator Haircut Ratio $H$** (`bitmae-math::solvency`): global conservation with zero abrupt ADL |
| **Collateral** | Siloed USDC | Weighted Cross-Margin: `USDC` (100%), `SOL` (85%), `jitoSOL` (80%) |
| **Signing & Agents** | Off-chain API keys trusting middleware | On-chain `SessionKey` PDA (`can_withdraw = 0` hardcoded, cumulative spend cap) + `secp256r1` passkeys + MagicBlock ER |

---

## 2. Zero-Copy Binary Account Layouts v2 (`#[repr(C)]`, 8-byte BPF Aligned)

All 64-bit / 128-bit fields preserve exact 8-byte alignment across both x86_64 host tests and Solana SBF (`u128`/`i128` stored as `[u8; 16]` little-endian):

- **`MarketSlab` (`6,736` bytes, magic `BITMSLAB`, `version = 2`)**:
  - `0..8`: discriminator (`BITMSLAB`)
  - `8..32`: `version`, `market_kind` (`0 = ContinuousPerp`, `1 = BoundedOutcomePerp [0, $1.00]`), `is_settled`, `delegated_er`, `bump`, `_pad_hdr`, `market_id`, `max_leverage`, `imr_bps`, `mmr_bps`, `taker_fee_bps`, `maker_rebate_bps`, `bid_count`, `ask_count`, `pending_fill_count`
  - `32..432`: `symbol`, `authority`, `matcher_program`, `matcher_state`, `oracle_feed_id`, `sol_oracle_feed_id`, `jitosol_oracle_feed_id`, `vault_usdc`, `vault_sol`, `vault_jitosol`, `usdc_mint`, `sol_mint`, `jitosol_mint`
  - `432..592`: `mark_price`, `oracle_price`, `oracle_conf`, `last_oracle_ts`, `last_funding_ts`, `expiry_ts`, `settlement_price`, `cum_funding_long_le`, `cum_funding_short_le`, `oi_long_base`, `oi_short_base`, `vault_balance_usd`, `protected_principal_usd`, `total_positive_pnl_usd`, `insurance_fund_usd`, `haircut_ratio`, `next_order_id`, `total_trades`
  - `592..2640`: `bids: [BookOrder; 32]` (`64B` each)
  - `2640..4688`: `asks: [BookOrder; 32]` (`64B` each)
  - `4688..6736`: `pending_fills: [MakerFillEvent; 32]` (`64B` each)
- **`MarginAccount` (`664` bytes, magic `BITMMARG`, `version = 2`)**:
  - `0..152`: Multi-collateral (`usdc_balance`, `sol_balance`, `jitosol_balance`), `passkey_parity` + `passkey_x` (`secp256r1`), `bump`, `warming_pnl_usd`, `warmup_start_slot`, `total_volume_usd`, `passkey_nonce`, `open_order_notional_usd`
  - `152..664`: `positions: [PositionSlot; 8]` (`64B` each)
- **`SessionKey` (`136` bytes, magic `BITMSESS`, `version = 2`)**:
  - `can_withdraw` hard-locked to `0`; enforces `max_notional_usd`, `max_cumulative_notional_usd`, `max_leverage`, `allowed_markets_bitmap`, `expiry_slot`, and `bump` directly on-chain.
- **`MatcherState` (`128` bytes, magic `BITMMTCH`)**:
  - Bound to a single `market_slab` PDA; tracks `net_inventory_base`, `base_spread_bps`, `skew_k_bps`, and `conf_mult_bps`.

---

## 3. Security Hardening & Adversarial Defenses (`adversarial_security.rs`)

Twelve exploit vectors are covered by automated regression tests in `crates/bitmae-program/tests/adversarial_security.rs`:

1. **Cryptographic Pyth `PriceUpdateV2` Verification (`oracle.rs`)**: Rejects untrusted oracle account owners, `VerificationLevel::Partial`, wrong feed IDs, timestamps older than `30s` against authoritative Solana `Clock`, and `> 500 bps` confidence spreads. Zero caller-supplied prices accepted on-chain.
2. **Solvent Multi-Collateral Loss Waterfall (`debit_loss_with_waterfall`)**: Losses, fees, and negative funding deduct from `USDC -> SOL (ceil-rounded) -> jitoSOL (ceil-rounded) -> warming_pnl_usd -> insurance_fund_usd`, ending 0-USDC bad-debt gambling.
3. **Haircut Ratio $H$ & 300-Slot PnL Warmup (`withdraw_collateral_state`)**: Winning PnL enters `warming_pnl_usd` and is capped strictly by `effective_withdrawable_pnl(warming_pnl, warmed_bps, H)`.
4. **Strict SIMD-0075 `Secp256r1` & Nonce Anti-Replay (`security.rs`)**: Parses `Secp256r1SignatureOffsets`, requires `0xFFFF` instruction-local offsets, matches compressed P-256 key bytes and canonical `153B` `BITM_SESSION_V1` domain payload + incrementing `passkey_nonce`.
5. **Open-Order IMR Reservation**: Resting GTC/ALO bids/asks reserve `open_order_notional_usd` against initial margin to prevent `$0`-collateral book spam.
6. **Self-Trade Prevention**: Rejects crossing orders where resting maker owner equals taker owner (`SelfTradePrevented`).
7. **Cross-Market Margin Verification (`evaluate_account_margin`)**: Enforces initial/maintenance margin across ALL active cross-market `PositionSlot`s, failing with `MissingCrossMarketSlab` if any active market slab is omitted.
8. **Cumulative SessionKey Spend Cap**: Tracks `notional_spent_usd <= max_cumulative_notional_usd` alongside `expiry_slot` and `can_withdraw == 0`.
9. **PDA, SPL/Token-2022 `TransferChecked` & Prop-AMM CPI Signer Verification**: Verifies `create_program_address` PDAs, rejects duplicate mutable accounts, requires real SPL/Token-2022 `TransferChecked` CPIs on deposit/withdraw, and signs Prop-AMM CPIs exclusively with `MarketSlab` PDA seeds after verifying `matcher_program` and `matcher_state`.
10. **Resting Maker Fill Settlement (`SettleMakerFills`, ix #13)**: Records maker fills in `pending_fills` and settles maker position deltas, OI conservation, `open_order_notional_usd` release, and maker rebates.
11. **Bounded Outcome Step-Clamp Oracle (`UpdateBoundedOracle`, ix #14)**: Authority-only probability updates bounded by `MAX_BOUNDED_STEP_DELTA = $0.25` per update and pre-expiry settlement block.
12. **Delegated SessionKey Order Cancel Authorization**: Allows valid non-revoked `SessionKey` delegates to cancel owner orders cleanly while blocking revoked or unauthorized callers.

---

## 4. Formal Invariants (`crates/bitmae-math`)

Verified via `proptest` fuzzing and `#[cfg(kani)]` bounded model-checking proofs:
- `kani_haircut_conservation_holds`: Proves `protected_principal + sum(effective_withdrawable_pnl) <= vault_balance` for arbitrary `u64` inputs.
- `kani_position_pnl_no_overflow`: Proves fixed-point PnL computation never overflows.
- `kani_bounded_outcome_clamped`: Proves `[0, $1.00]` outcome prices stay inside `[$0.001, $0.999]`.
- `prop_crankless_funding_path_independence`: Proves incremental $O(1)$ lazy funding steps match single-step accrual.

---

## 5. Dual-Lane RPC & Devnet-to-Mainnet Transition

- **Write Lane**: Helius Developer (`getPriorityFeeEstimate` scoped to `MarketSlab` + `MarginAccount` PDAs -> `ComputeBudget` injection -> Helius Staked/Sender).
- **Read Lane**: OrbitFlare Developer (`slotSubscribe` + `accountSubscribe` WebSocket auto-resubscribe).
- **Sub-50ms Session Lane**: MagicBlock Ephemeral Rollups (`DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh`).
- **Mainnet Transition**: Update `VITE_SOLANA_CLUSTER=mainnet-beta` and `BITMAE_CLUSTER=mainnet-beta` in `.env`, set deployed Mainnet `VITE_BITMAE_PROGRAM_ID` & `VITE_BITMAE_MATCHER_PROGRAM_ID`, and run `npm run init:slabs`. All collateral mints (`EPjFWdd...`, `WSOL`, `jitoSOL`) and endpoints flip automatically via `packages/bitmae-sdk/src/clusters.js`.
