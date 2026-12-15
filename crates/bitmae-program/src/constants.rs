use pinocchio::Address;

/// Pyth Receiver / Pull Oracle Program ID (`rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`)
pub const PYTH_RECEIVER_PROGRAM_ID: Address = Address::new_from_array([
    12, 183, 250, 187, 82, 247, 166, 72, 187, 91, 49, 125, 154, 1, 139, 144,
    87, 203, 2, 71, 116, 250, 254, 1, 230, 196, 223, 152, 204, 56, 88, 129,
]);

/// Anchor discriminator for `account:PriceUpdateV2`: sha256("account:PriceUpdateV2")[..8]
pub const PYTH_PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// Classic SPL Token Program ID (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`)
pub const SPL_TOKEN_PROGRAM_ID: Address = Address::new_from_array([
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172,
    28, 180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169,
]);

/// SPL Token-2022 Program ID (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`)
pub const TOKEN_2022_PROGRAM_ID: Address = Address::new_from_array([
    6, 221, 246, 225, 238, 117, 143, 222, 24, 66, 93, 188, 228, 108, 205, 218,
    182, 26, 252, 77, 131, 185, 13, 39, 254, 189, 249, 40, 216, 161, 139, 252,
]);

/// MagicBlock Ephemeral Rollups Delegation Program ID (`DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh`)
pub const MAGICBLOCK_DELEGATION_PROGRAM_ID: Address = Address::new_from_array([
    181, 183, 0, 225, 242, 87, 58, 192, 204, 6, 34, 1, 52, 74, 207, 151,
    184, 53, 6, 235, 140, 229, 25, 152, 204, 98, 126, 24, 147, 128, 167, 62,
]);

/// Native Solana Secp256r1 Precompile Program ID (`Secp256r1SigVerify1111111111111111111111111`)
pub const SECP256R1_PROGRAM_ID: Address = Address::new_from_array([
    6, 146, 13, 236, 47, 234, 113, 181, 183, 35, 129, 77, 116, 45, 169, 3,
    28, 131, 231, 95, 219, 121, 93, 86, 142, 117, 71, 128, 32, 0, 0, 0,
]);

/// Native System Program ID (`11111111111111111111111111111111`)
pub const SYSTEM_PROGRAM_ID: Address = Address::new_from_array([0u8; 32]);

/// Oracle & PnL warmup bounds
pub const DEFAULT_MAX_ORACLE_AGE_SECS: i64 = 30;
pub const MAX_ORACLE_CONF_BPS: u64 = 500; // 5.00% confidence circuit breaker
pub const PNL_WARMUP_SLOTS: u64 = 300;    // ~120s PnL warmup vesting
pub const MAX_BOUNDED_STEP_DELTA: u64 = 250_000; // Max $0.25 move per authority update

/// Custom program errors mapped to deterministic u32 codes.
#[repr(u32)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BitmaeError {
    InvalidMagic = 6000,
    InvalidMarketKind = 6001,
    MarketAlreadySettled = 6002,
    SessionKeyRevoked = 6003,
    SessionKeyExpired = 6004,
    SessionKeyCannotWithdraw = 6005,
    SessionNotionalExceeded = 6006,
    SessionLeverageExceeded = 6007,
    SessionMarketUnauthorized = 6008,
    PostOnlyWouldCross = 6009,
    BookFull = 6010,
    OrderNotFound = 6011,
    MaxPositionsReached = 6012,
    InsufficientMargin = 6013,
    NotLiquidatable = 6014,
    SettlementTooEarly = 6015,
    InvalidPasskeyProof = 6016,
    StaleOrInvalidOracle = 6017,
    InvalidPdaDerivation = 6018,
    InvalidOracleOwner = 6019,
    InvalidOracleFeedId = 6020,
    OraclePriceStale = 6021,
    OracleConfidenceTooWide = 6022,
    InvalidMatcherAccount = 6023,
    SelfTradePrevented = 6024,
    MissingCrossMarketSlab = 6025,
    SessionCumulativeNotionalExceeded = 6026,
    InvalidTokenProgram = 6027,
    InvalidVaultOrMint = 6028,
    DuplicateAccount = 6029,
    PasskeyNonceMismatch = 6030,
    PasskeyMismatch = 6031,
    FillQueueFull = 6032,
}
