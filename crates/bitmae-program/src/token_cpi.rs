use pinocchio::{
    cpi::{invoke, invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{rent::Rent, Sysvar},
    AccountView, Address,
};

use crate::constants::{BitmaeError, SPL_TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID, TOKEN_2022_PROGRAM_ID};

pub fn verify_token_program(token_program: &AccountView) -> Result<(), ProgramError> {
    let addr = token_program.address();
    if !token_program.executable() || (addr != &SPL_TOKEN_PROGRAM_ID && addr != &TOKEN_2022_PROGRAM_ID) {
        return Err(ProgramError::Custom(BitmaeError::InvalidTokenProgram as u32));
    }
    Ok(())
}

/// Packs SystemProgram `CreateAccount` (ix discriminator `0u32 LE`, total 52 bytes).
pub fn pack_system_create_account(lamports: u64, space: u64, owner: &[u8; 32]) -> [u8; 52] {
    let mut out = [0u8; 52];
    out[0..4].copy_from_slice(&0u32.to_le_bytes());
    out[4..12].copy_from_slice(&lamports.to_le_bytes());
    out[12..20].copy_from_slice(&space.to_le_bytes());
    out[20..52].copy_from_slice(owner);
    out
}

/// Packs SystemProgram `Assign` (ix discriminator `1u32 LE`, total 36 bytes).
pub fn pack_system_assign(owner: &[u8; 32]) -> [u8; 36] {
    let mut out = [0u8; 36];
    out[0..4].copy_from_slice(&1u32.to_le_bytes());
    out[4..36].copy_from_slice(owner);
    out
}

/// Packs SystemProgram `Transfer` (ix discriminator `2u32 LE`, total 12 bytes).
pub fn pack_system_transfer(lamports: u64) -> [u8; 12] {
    let mut out = [0u8; 12];
    out[0..4].copy_from_slice(&2u32.to_le_bytes());
    out[4..12].copy_from_slice(&lamports.to_le_bytes());
    out
}

/// Packs SystemProgram `Allocate` (ix discriminator `8u32 LE`, total 12 bytes).
pub fn pack_system_allocate(space: u64) -> [u8; 12] {
    let mut out = [0u8; 12];
    out[0..4].copy_from_slice(&8u32.to_le_bytes());
    out[4..12].copy_from_slice(&space.to_le_bytes());
    out
}

/// Auto-initializes an unallocated PDA account via SystemProgram CPI.
/// Handles pre-funded PDA lamport-dust griefing safely by falling back from `CreateAccount`
/// to `Transfer` (top-up to rent-exempt) + PDA-signed `Allocate` + PDA-signed `Assign`.
pub fn ensure_pda_account_initialized(
    payer: &AccountView,
    target_pda: &AccountView,
    system_program: &AccountView,
    program_id: &Address,
    space: usize,
    seeds: &[Seed],
) -> Result<(), ProgramError> {
    if target_pda.owned_by(program_id) && target_pda.data_len() >= space {
        return Ok(());
    }
    if system_program.address() != &SYSTEM_PROGRAM_ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    if !payer.is_signer() || !target_pda.is_writable() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !target_pda.owned_by(&SYSTEM_PROGRAM_ID) || target_pda.data_len() != 0 {
        return Err(ProgramError::InvalidAccountOwner);
    }

    let required_lamports = Rent::get()?.try_minimum_balance(space)?;
    let cur_lamports = target_pda.lamports();
    let signer = Signer::from(seeds);

    if cur_lamports == 0 {
        let data = pack_system_create_account(
            required_lamports,
            space as u64,
            program_id.as_array(),
        );
        let accs = [
            InstructionAccount::writable_signer(payer.address()),
            InstructionAccount::writable_signer(target_pda.address()),
        ];
        let ix = InstructionView {
            program_id: &SYSTEM_PROGRAM_ID,
            data: &data,
            accounts: &accs,
        };
        return invoke_signed(&ix, &[payer, target_pda], &[signer]);
    }

    // Defeat lamport-dust pre-funding DoS: top up shortfall, Allocate, Assign.
    if cur_lamports < required_lamports {
        let top_up = required_lamports - cur_lamports;
        let tx_data = pack_system_transfer(top_up);
        let tx_accs = [
            InstructionAccount::writable_signer(payer.address()),
            InstructionAccount::writable(target_pda.address()),
        ];
        let tx_ix = InstructionView {
            program_id: &SYSTEM_PROGRAM_ID,
            data: &tx_data,
            accounts: &tx_accs,
        };
        invoke(&tx_ix, &[payer, target_pda])?;
    }

    let alloc_data = pack_system_allocate(space as u64);
    let alloc_accs = [InstructionAccount::writable_signer(target_pda.address())];
    let alloc_ix = InstructionView {
        program_id: &SYSTEM_PROGRAM_ID,
        data: &alloc_data,
        accounts: &alloc_accs,
    };
    invoke_signed(&alloc_ix, &[target_pda], core::slice::from_ref(&signer))?;

    let assign_data = pack_system_assign(program_id.as_array());
    let assign_accs = [InstructionAccount::writable_signer(target_pda.address())];
    let assign_ix = InstructionView {
        program_id: &SYSTEM_PROGRAM_ID,
        data: &assign_data,
        accounts: &assign_accs,
    };
    invoke_signed(&assign_ix, &[target_pda], &[signer])
}

/// Invokes SPL Token / Token-2022 `TransferChecked` (instruction tag `12`) for deposits.
pub fn invoke_transfer_checked(
    token_program: &AccountView,
    source_ata: &AccountView,
    mint: &AccountView,
    dest_ata: &AccountView,
    authority: &AccountView,
    amount: u64,
    decimals: u8,
) -> Result<(), ProgramError> {
    verify_token_program(token_program)?;
    let mut data = [0u8; 10];
    data[0] = 12; // TransferChecked
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = decimals;

    let accounts = [
        InstructionAccount::writable(source_ata.address()),
        InstructionAccount::readonly(mint.address()),
        InstructionAccount::writable(dest_ata.address()),
        InstructionAccount::readonly_signer(authority.address()),
    ];
    let ix = InstructionView {
        program_id: token_program.address(),
        data: &data,
        accounts: &accounts,
    };
    invoke(&ix, &[source_ata, mint, dest_ata, authority])
}

/// Invokes SPL Token / Token-2022 `TransferChecked` signed by the `MarketSlab` PDA for withdrawals.
#[allow(clippy::too_many_arguments)]
pub fn invoke_transfer_checked_signed(
    token_program: &AccountView,
    vault_ata: &AccountView,
    mint: &AccountView,
    dest_ata: &AccountView,
    slab_pda: &AccountView,
    market_id: u16,
    slab_bump: u8,
    amount: u64,
    decimals: u8,
) -> Result<(), ProgramError> {
    verify_token_program(token_program)?;
    let mut data = [0u8; 10];
    data[0] = 12; // TransferChecked
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = decimals;

    let accounts = [
        InstructionAccount::writable(vault_ata.address()),
        InstructionAccount::readonly(mint.address()),
        InstructionAccount::writable(dest_ata.address()),
        InstructionAccount::readonly_signer(slab_pda.address()),
    ];
    let ix = InstructionView {
        program_id: token_program.address(),
        data: &data,
        accounts: &accounts,
    };

    let id_le = market_id.to_le_bytes();
    let bump_slice = [slab_bump];
    let seeds = [
        Seed::from(b"bitmae-slab".as_slice()),
        Seed::from(id_le.as_slice()),
        Seed::from(bump_slice.as_slice()),
    ];
    let signer = Signer::from(&seeds);
    invoke_signed(&ix, &[vault_ata, mint, dest_ata, slab_pda], &[signer])
}
