use pinocchio::{error::ProgramError, AccountView, Address};

use crate::constants::BitmaeError;

pub const SESSION_AUTH_DOMAIN: &[u8; 15] = b"BITM_SESSION_V1";
pub const SESSION_AUTH_MSG_LEN: usize = 15 + 32 + 32 + 32 + 8 + 8 + 2 + 8 + 8 + 8; // 153 bytes

#[inline(always)]
fn read_u16_le(b: &[u8], off: usize) -> Result<u16, ProgramError> {
    let s: [u8; 2] = b
        .get(off..off + 2)
        .ok_or(ProgramError::InvalidInstructionData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    Ok(u16::from_le_bytes(s))
}

/// Builds the canonical 153-byte `BITM_SESSION_V1` authorization payload that MUST be signed
/// by a Secp256r1 Passkey when registering a passkey-backed `SessionKey`.
/// Binding program_id, owner, delegate, all risk caps, expiry_slot, and passkey_nonce prevents
/// cross-program replay, parameter tampering, and signature reuse.
#[allow(clippy::too_many_arguments)]
pub fn build_session_auth_message(
    program_id: &[u8; 32],
    owner: &[u8; 32],
    delegate: &[u8; 32],
    max_notional_usd: u64,
    max_cumulative_notional_usd: u64,
    max_leverage: u16,
    allowed_markets_bitmap: u64,
    expiry_slot: u64,
    passkey_nonce: u64,
) -> [u8; SESSION_AUTH_MSG_LEN] {
    let mut msg = [0u8; SESSION_AUTH_MSG_LEN];
    msg[0..15].copy_from_slice(SESSION_AUTH_DOMAIN);
    msg[15..47].copy_from_slice(program_id);
    msg[47..79].copy_from_slice(owner);
    msg[79..111].copy_from_slice(delegate);
    msg[111..119].copy_from_slice(&max_notional_usd.to_le_bytes());
    msg[119..127].copy_from_slice(&max_cumulative_notional_usd.to_le_bytes());
    msg[127..129].copy_from_slice(&max_leverage.to_le_bytes());
    msg[129..137].copy_from_slice(&allowed_markets_bitmap.to_le_bytes());
    msg[137..145].copy_from_slice(&expiry_slot.to_le_bytes());
    msg[145..153].copy_from_slice(&passkey_nonce.to_le_bytes());
    msg
}

/// Strictly parses SIMD-0075 `Secp256r1SignatureOffsets` header & verifies:
/// 1. `num_signatures >= 1`
/// 2. All offsets point inside the current instruction (`0xFFFF == u16::MAX`) — no cross-ix spoofing
/// 3. Compressed public key at `public_key_offset` starts with `0x02`/`0x03` and equals `expected_pubkey`
/// 4. Message slice `[message_data_offset .. +message_data_size]` equals `expected_message` byte-for-byte
pub fn parse_and_verify_secp256r1_ix(
    ix_data: &[u8],
    expected_pubkey: &[u8; 33],
    expected_message: &[u8],
) -> Result<(), ProgramError> {
    if ix_data.len() < 16 || ix_data[0] == 0 {
        return Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32));
    }
    if expected_pubkey[0] != 0x02 && expected_pubkey[0] != 0x03 {
        return Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32));
    }

    // Parse first `Secp256r1SignatureOffsets` (bytes 2..16)
    let sig_offset = read_u16_le(ix_data, 2)? as usize;
    let sig_ix_idx = read_u16_le(ix_data, 4)?;
    let pk_offset = read_u16_le(ix_data, 6)? as usize;
    let pk_ix_idx = read_u16_le(ix_data, 8)?;
    let msg_offset = read_u16_le(ix_data, 10)? as usize;
    let msg_size = read_u16_le(ix_data, 12)? as usize;
    let msg_ix_idx = read_u16_le(ix_data, 14)?;

    if sig_ix_idx != u16::MAX || pk_ix_idx != u16::MAX || msg_ix_idx != u16::MAX {
        return Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32));
    }

    // Verify 64-byte signature slice fits inside instruction data
    if sig_offset.checked_add(64).is_none_or(|end| end > ix_data.len()) {
        return Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32));
    }

    // Verify 33-byte compressed SEC1 pubkey matches exactly at `pk_offset`
    let pk_slice = ix_data
        .get(pk_offset..pk_offset + 33)
        .ok_or(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32))?;
    if pk_slice != expected_pubkey {
        return Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32));
    }

    // Verify signed message matches canonical `BITM_SESSION_V1` payload byte-for-byte
    let msg_end = msg_offset
        .checked_add(msg_size)
        .ok_or(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32))?;
    let msg_slice = ix_data
        .get(msg_offset..msg_end)
        .ok_or(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32))?;
    if msg_slice != expected_message {
        return Err(ProgramError::Custom(BitmaeError::InvalidPasskeyProof as u32));
    }

    Ok(())
}

/// Helper to build valid SIMD-0075 Secp256r1 precompile instruction bytes for testing & SDK parity.
pub fn build_secp256r1_ix_bytes(sig: &[u8; 64], pubkey: &[u8; 33], message: &[u8]) -> [u8; 272] {
    let mut buf = [0u8; 272];
    let pk_off: u16 = 16;
    let sig_off: u16 = 16 + 33; // 49
    let msg_off: u16 = 16 + 33 + 64; // 113
    let msg_len = message.len().min(272 - 113) as u16;

    buf[0] = 1; // num_signatures
    buf[1] = 0; // padding
    buf[2..4].copy_from_slice(&sig_off.to_le_bytes());
    buf[4..6].copy_from_slice(&u16::MAX.to_le_bytes());
    buf[6..8].copy_from_slice(&pk_off.to_le_bytes());
    buf[8..10].copy_from_slice(&u16::MAX.to_le_bytes());
    buf[10..12].copy_from_slice(&msg_off.to_le_bytes());
    buf[12..14].copy_from_slice(&msg_len.to_le_bytes());
    buf[14..16].copy_from_slice(&u16::MAX.to_le_bytes());
    buf[16..49].copy_from_slice(pubkey);
    buf[49..113].copy_from_slice(sig);
    buf[113..113 + msg_len as usize].copy_from_slice(&message[..msg_len as usize]);
    buf
}

/// Verifies deterministic PDA derivation (`create_program_address` on Solana BPF runtime).
#[inline(always)]
pub fn verify_pda(account: &AccountView, seeds: &[&[u8]], program_id: &Address) -> Result<(), ProgramError> {
    #[cfg(any(target_os = "solana", target_arch = "bpf"))]
    {
        let derived = Address::create_program_address(seeds, program_id)
            .map_err(|_| ProgramError::Custom(BitmaeError::InvalidPdaDerivation as u32))?;
        if &derived != account.address() {
            return Err(ProgramError::Custom(BitmaeError::InvalidPdaDerivation as u32));
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "solana", target_arch = "bpf")))]
    {
        let _ = (account, program_id);
        if seeds.is_empty() {
            return Err(ProgramError::Custom(BitmaeError::InvalidPdaDerivation as u32));
        }
        Ok(())
    }
}
