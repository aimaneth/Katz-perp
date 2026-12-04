use bytemuck::{Pod, Zeroable};

pub const SLAB_MAGIC: [u8; 8] = *b"KATZSLAB";
pub const MARGIN_MAGIC: [u8; 8] = *b"KATZMARG";
pub const SESSION_MAGIC: [u8; 8] = *b"KATZSESS";
pub const ACCOUNT_VERSION: u8 = 2;

pub const MAX_BOOK_LEVELS: usize = 32;
pub const MAX_PENDING_FILLS: usize = 32;
pub const MAX_POSITIONS: usize = 8;

pub const BOOK_ORDER_SIZE: usize = 64;
pub const MAKER_FILL_EVENT_SIZE: usize = 64;
pub const MARKET_SLAB_SIZE: usize = 6736;
pub const POSITION_SLOT_SIZE: usize = 64;
pub const MARGIN_ACCOUNT_SIZE: usize = 664;
pub const SESSION_KEY_SIZE: usize = 136;

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct BookOrder {
    pub order_id: u64,
    pub price: u64,
    pub size_base: u64,
    pub owner: [u8; 32],
    pub side: u8, // 0 = Bid/Long, 1 = Ask/Short
    pub tif: u8,  // 0 = GTC, 1 = ALO, 2 = IOC
    pub reduce_only: u8,
    pub active: u8,
    pub _pad: [u8; 4],
}

const _: () = assert!(core::mem::size_of::<BookOrder>() == BOOK_ORDER_SIZE);
const _: () = assert!(core::mem::align_of::<BookOrder>() == 8);

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct MakerFillEvent {
    pub order_id: u64,
    pub maker: [u8; 32],
    pub fill_price: u64,
    pub fill_size_base: u64,
    pub side: u8,    // 0 = Bid/Long filled, 1 = Ask/Short filled
    pub settled: u8, // 0 = pending settlement, 1 = settled
    pub _pad: [u8; 6],
}

const _: () = assert!(core::mem::size_of::<MakerFillEvent>() == MAKER_FILL_EVENT_SIZE);
const _: () = assert!(core::mem::align_of::<MakerFillEvent>() == 8);

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct MarketSlab {
    pub discriminator: [u8; 8],
    pub version: u8,
    pub market_kind: u8, // 0 = ContinuousPerp, 1 = BoundedOutcomePerp
    pub is_settled: u8,
    pub delegated_er: u8,
    pub bump: u8,
    pub _pad_hdr: u8,
    pub market_id: u16,
    pub max_leverage: u16,
    pub imr_bps: u16,
    pub mmr_bps: u16,
    pub taker_fee_bps: u16,
    pub maker_rebate_bps: u16,
    pub bid_count: u16,
    pub ask_count: u16,
    pub pending_fill_count: u16,
    pub symbol: [u8; 16],
    pub authority: [u8; 32],
    pub matcher_program: [u8; 32],
    pub matcher_state: [u8; 32],
    pub oracle_feed_id: [u8; 32],
    pub sol_oracle_feed_id: [u8; 32],
    pub jitosol_oracle_feed_id: [u8; 32],
    pub vault_usdc: [u8; 32],
    pub vault_sol: [u8; 32],
    pub vault_jitosol: [u8; 32],
    pub usdc_mint: [u8; 32],
    pub sol_mint: [u8; 32],
    pub jitosol_mint: [u8; 32],
    pub mark_price: u64,
    pub oracle_price: u64,
    pub oracle_conf: u64,
    pub last_oracle_ts: i64,
    pub last_funding_ts: i64,
    pub expiry_ts: i64,
    pub settlement_price: u64,
    pub cum_funding_long_le: [u8; 16],
    pub cum_funding_short_le: [u8; 16],
    pub oi_long_base: u64,
    pub oi_short_base: u64,
    pub vault_balance_usd: u64,
    pub protected_principal_usd: u64,
    pub total_positive_pnl_usd: u64,
    pub insurance_fund_usd: u64,
    pub haircut_ratio: u64,
    pub next_order_id: u64,
    pub total_trades: u64,
    pub bids: [BookOrder; MAX_BOOK_LEVELS],
    pub asks: [BookOrder; MAX_BOOK_LEVELS],
    pub pending_fills: [MakerFillEvent; MAX_PENDING_FILLS],
}

const _: () = assert!(core::mem::size_of::<MarketSlab>() == MARKET_SLAB_SIZE);
const _: () = assert!(core::mem::align_of::<MarketSlab>() == 8);

impl MarketSlab {
    #[inline(always)]
    pub fn cum_funding_long(&self) -> i128 {
        i128::from_le_bytes(self.cum_funding_long_le)
    }

    #[inline(always)]
    pub fn set_cum_funding_long(&mut self, val: i128) {
        self.cum_funding_long_le = val.to_le_bytes();
    }

    #[inline(always)]
    pub fn cum_funding_short(&self) -> i128 {
        i128::from_le_bytes(self.cum_funding_short_le)
    }

    #[inline(always)]
    pub fn set_cum_funding_short(&mut self, val: i128) {
        self.cum_funding_short_le = val.to_le_bytes();
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct PositionSlot {
    pub market_id: u16,
    pub active: u8,
    pub is_cross: u8,
    pub leverage: u16,
    pub _pad: [u8; 2],
    pub size_signed: i64,
    pub entry_price: u64,
    pub isolated_margin_usd: u64,
    pub entry_cum_funding_le: [u8; 16],
    pub tp_price: u64,
    pub sl_price: u64,
}

const _: () = assert!(core::mem::size_of::<PositionSlot>() == POSITION_SLOT_SIZE);
const _: () = assert!(core::mem::align_of::<PositionSlot>() == 8);

impl PositionSlot {
    #[inline(always)]
    pub fn entry_cum_funding(&self) -> i128 {
        i128::from_le_bytes(self.entry_cum_funding_le)
    }

    #[inline(always)]
    pub fn set_entry_cum_funding(&mut self, val: i128) {
        self.entry_cum_funding_le = val.to_le_bytes();
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct MarginAccount {
    pub discriminator: [u8; 8],
    pub version: u8,
    pub has_passkey: u8,
    pub delegated_er: u8,
    pub is_cross: u8,
    pub active_positions: u8,
    pub passkey_parity: u8,
    pub bump: u8,
    pub _pad0: u8,
    pub passkey_x: [u8; 32],
    pub owner: [u8; 32],
    pub usdc_balance: u64,
    pub sol_balance: u64,
    pub jitosol_balance: u64,
    pub realized_pnl_usd: i64,
    pub warming_pnl_usd: u64,
    pub warmup_start_slot: u64,
    pub total_volume_usd: u64,
    pub passkey_nonce: u64,
    pub open_order_notional_usd: u64,
    pub positions: [PositionSlot; MAX_POSITIONS],
}

const _: () = assert!(core::mem::size_of::<MarginAccount>() == MARGIN_ACCOUNT_SIZE);
const _: () = assert!(core::mem::align_of::<MarginAccount>() == 8);

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct SessionKey {
    pub discriminator: [u8; 8],
    pub version: u8,
    /// Hard-enforced invariant: ALWAYS 0. Session keys can never withdraw collateral.
    pub can_withdraw: u8,
    pub revoked: u8,
    pub auth_mode: u8, // 0 = Ed25519 wallet root, 1 = Secp256r1 Passkey precompile
    pub max_leverage: u16,
    pub bump: u8,
    pub _pad0: u8,
    pub owner: [u8; 32],
    pub delegate: [u8; 32],
    pub max_notional_usd: u64,
    pub max_cumulative_notional_usd: u64,
    pub allowed_markets_bitmap: u64,
    pub expiry_slot: u64,
    pub created_slot: u64,
    pub orders_placed: u64,
    pub notional_spent_usd: u64,
}

const _: () = assert!(core::mem::size_of::<SessionKey>() == SESSION_KEY_SIZE);
const _: () = assert!(core::mem::align_of::<SessionKey>() == 8);
