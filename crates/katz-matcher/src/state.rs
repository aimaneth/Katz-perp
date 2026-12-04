use bytemuck::{Pod, Zeroable};

pub const MATCHER_MAGIC: [u8; 8] = *b"KATZMTCH";
pub const MATCHER_VERSION: u8 = 1;
pub const MATCHER_STATE_SIZE: usize = 128;
pub const MATCHER_RETURN_SIZE: usize = 32;

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct MatcherState {
    pub magic: [u8; 8],
    pub version: u8,
    pub is_active: u8,
    pub base_spread_bps: u16,
    pub skew_k_bps: u16,
    pub conf_mult_bps: u16,
    pub authority: [u8; 32],
    pub market_slab: [u8; 32],
    pub max_inventory_base: u64,
    pub net_inventory_base: i64,
    pub quote_count: u64,
    pub last_oracle_price: u64,
    pub last_oracle_conf: u64,
    pub last_exec_price: u64,
}

const _: () = assert!(core::mem::size_of::<MatcherState>() == MATCHER_STATE_SIZE);
const _: () = assert!(core::mem::align_of::<MatcherState>() == 8);

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable, Debug, PartialEq, Eq)]
pub struct MatcherQuoteReturn {
    pub exec_price: u64,
    pub total_spread_bps: u64,
    pub skew_bps: i64,
    pub conf_widening_bps: u64,
}

const _: () = assert!(core::mem::size_of::<MatcherQuoteReturn>() == MATCHER_RETURN_SIZE);
const _: () = assert!(core::mem::align_of::<MatcherQuoteReturn>() == 8);
