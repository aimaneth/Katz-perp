use pinocchio::error::ProgramError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MatcherInstruction {
    InitializeMatcher {
        market_slab: [u8; 32],
        base_spread_bps: u16,
        skew_k_bps: u16,
        conf_mult_bps: u16,
        max_inventory_base: u64,
        bump: u8,
    },
    QuoteAndFill {
        oracle_price: u64,
        oracle_conf: u64,
        is_buy: u8,
        size_base: u64,
    },
    UpdateMatcherParams {
        base_spread_bps: u16,
        skew_k_bps: u16,
        conf_mult_bps: u16,
        max_inventory_base: u64,
        is_active: u8,
    },
}

impl MatcherInstruction {
    pub fn unpack(input: &[u8]) -> Result<Self, ProgramError> {
        let (&tag, rest) = input
            .split_first()
            .ok_or(ProgramError::InvalidInstructionData)?;
        match tag {
            0 => {
                if rest.len() < 47 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                let mut market_slab = [0u8; 32];
                market_slab.copy_from_slice(&rest[0..32]);
                let base_spread_bps = u16::from_le_bytes([rest[32], rest[33]]);
                let skew_k_bps = u16::from_le_bytes([rest[34], rest[35]]);
                let conf_mult_bps = u16::from_le_bytes([rest[36], rest[37]]);
                let max_inventory_base =
                    u64::from_le_bytes(rest[38..46].try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
                let bump = rest[46];
                Ok(Self::InitializeMatcher {
                    market_slab,
                    base_spread_bps,
                    skew_k_bps,
                    conf_mult_bps,
                    max_inventory_base,
                    bump,
                })
            }
            1 => {
                if rest.len() < 25 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                let oracle_price =
                    u64::from_le_bytes(rest[0..8].try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
                let oracle_conf =
                    u64::from_le_bytes(rest[8..16].try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
                let is_buy = rest[16];
                let size_base =
                    u64::from_le_bytes(rest[17..25].try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
                Ok(Self::QuoteAndFill {
                    oracle_price,
                    oracle_conf,
                    is_buy,
                    size_base,
                })
            }
            2 => {
                if rest.len() < 15 {
                    return Err(ProgramError::InvalidInstructionData);
                }
                let base_spread_bps = u16::from_le_bytes([rest[0], rest[1]]);
                let skew_k_bps = u16::from_le_bytes([rest[2], rest[3]]);
                let conf_mult_bps = u16::from_le_bytes([rest[4], rest[5]]);
                let max_inventory_base =
                    u64::from_le_bytes(rest[6..14].try_into().map_err(|_| ProgramError::InvalidInstructionData)?);
                let is_active = rest[14];
                Ok(Self::UpdateMatcherParams {
                    base_spread_bps,
                    skew_k_bps,
                    conf_mult_bps,
                    max_inventory_base,
                    is_active,
                })
            }
            _ => Err(ProgramError::InvalidInstructionData),
        }
    }

    pub fn pack(&self, out: &mut [u8]) -> Result<usize, ProgramError> {
        match *self {
            Self::InitializeMatcher {
                market_slab,
                base_spread_bps,
                skew_k_bps,
                conf_mult_bps,
                max_inventory_base,
                bump,
            } => {
                if out.len() < 48 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 0;
                out[1..33].copy_from_slice(&market_slab);
                out[33..35].copy_from_slice(&base_spread_bps.to_le_bytes());
                out[35..37].copy_from_slice(&skew_k_bps.to_le_bytes());
                out[37..39].copy_from_slice(&conf_mult_bps.to_le_bytes());
                out[39..47].copy_from_slice(&max_inventory_base.to_le_bytes());
                out[47] = bump;
                Ok(48)
            }
            Self::QuoteAndFill {
                oracle_price,
                oracle_conf,
                is_buy,
                size_base,
            } => {
                if out.len() < 26 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 1;
                out[1..9].copy_from_slice(&oracle_price.to_le_bytes());
                out[9..17].copy_from_slice(&oracle_conf.to_le_bytes());
                out[17] = is_buy;
                out[18..26].copy_from_slice(&size_base.to_le_bytes());
                Ok(26)
            }
            Self::UpdateMatcherParams {
                base_spread_bps,
                skew_k_bps,
                conf_mult_bps,
                max_inventory_base,
                is_active,
            } => {
                if out.len() < 16 {
                    return Err(ProgramError::InvalidArgument);
                }
                out[0] = 2;
                out[1..3].copy_from_slice(&base_spread_bps.to_le_bytes());
                out[3..5].copy_from_slice(&skew_k_bps.to_le_bytes());
                out[5..7].copy_from_slice(&conf_mult_bps.to_le_bytes());
                out[7..15].copy_from_slice(&max_inventory_base.to_le_bytes());
                out[15] = is_active;
                Ok(16)
            }
        }
    }
}
