use bytemuck::{bytes_of, from_bytes_mut};
use bitmae_math::prop_amm::quote_prop_amm;
use pinocchio::{
    cpi::{invoke, invoke_signed, set_return_data, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{rent::Rent, Sysvar},
    AccountView, Address, ProgramResult,
};

use crate::instruction::MatcherInstruction;
use crate::state::{
    MatcherQuoteReturn, MatcherState, MATCHER_MAGIC, MATCHER_STATE_SIZE, MATCHER_VERSION,
};

const SYSTEM_PROGRAM_ID: Address = Address::new_from_array([0u8; 32]);
const MATCHER_PDA_SEED: &[u8] = b"bitmae-matcher";

fn pack_system_create_account(lamports: u64, space: u64, owner: &[u8; 32]) -> [u8; 52] {
    let mut out = [0u8; 52];
    out[0..4].copy_from_slice(&0u32.to_le_bytes());
    out[4..12].copy_from_slice(&lamports.to_le_bytes());
    out[12..20].copy_from_slice(&space.to_le_bytes());
    out[20..52].copy_from_slice(owner);
    out
}

fn pack_system_assign(owner: &[u8; 32]) -> [u8; 36] {
    let mut out = [0u8; 36];
    out[0..4].copy_from_slice(&1u32.to_le_bytes());
    out[4..36].copy_from_slice(owner);
    out
}

fn pack_system_transfer(lamports: u64) -> [u8; 12] {
    let mut out = [0u8; 12];
    out[0..4].copy_from_slice(&2u32.to_le_bytes());
    out[4..12].copy_from_slice(&lamports.to_le_bytes());
    out
}

fn pack_system_allocate(space: u64) -> [u8; 12] {
    let mut out = [0u8; 12];
    out[0..4].copy_from_slice(&8u32.to_le_bytes());
    out[4..12].copy_from_slice(&space.to_le_bytes());
    out
}

fn verify_matcher_pda(
    account: &AccountView,
    market_slab: &[u8; 32],
    bump: u8,
    program_id: &Address,
) -> Result<(), ProgramError> {
    #[cfg(any(target_os = "solana", target_arch = "bpf"))]
    {
        let bump_slice = [bump];
        let derived = Address::create_program_address(
            &[MATCHER_PDA_SEED, market_slab, &bump_slice],
            program_id,
        )
        .map_err(|_| ProgramError::InvalidSeeds)?;
        if &derived != account.address() {
            return Err(ProgramError::InvalidSeeds);
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "solana", target_arch = "bpf")))]
    {
        let _ = (account, market_slab, bump, program_id);
        Ok(())
    }
}

/// Auto-initializes the `["bitmae-matcher", market_slab]` PDA on Solana via SystemProgram CPI.
/// Falls back cleanly from `CreateAccount` to `Transfer + Allocate + Assign` if pre-funded with dust.
fn ensure_matcher_pda_initialized(
    payer: &AccountView,
    target_pda: &AccountView,
    system_program: &AccountView,
    program_id: &Address,
    market_slab: &[u8; 32],
    bump: u8,
) -> Result<(), ProgramError> {
    if target_pda.owned_by(program_id) && target_pda.data_len() >= MATCHER_STATE_SIZE {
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

    let required_lamports = Rent::get()?.try_minimum_balance(MATCHER_STATE_SIZE)?;
    let cur_lamports = target_pda.lamports();
    let bump_slice = [bump];
    let seeds = [
        Seed::from(MATCHER_PDA_SEED),
        Seed::from(market_slab.as_slice()),
        Seed::from(bump_slice.as_slice()),
    ];
    let signer = Signer::from(&seeds);

    if cur_lamports == 0 {
        let data = pack_system_create_account(
            required_lamports,
            MATCHER_STATE_SIZE as u64,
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

    let alloc_data = pack_system_allocate(MATCHER_STATE_SIZE as u64);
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

pub fn initialize_matcher_state(
    state: &mut MatcherState,
    authority: [u8; 32],
    market_slab: [u8; 32],
    base_spread_bps: u16,
    skew_k_bps: u16,
    conf_mult_bps: u16,
    max_inventory_base: u64,
) -> Result<(), ProgramError> {
    if state.magic == MATCHER_MAGIC {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    if max_inventory_base == 0 {
        return Err(ProgramError::InvalidArgument);
    }
    *state = MatcherState {
        magic: MATCHER_MAGIC,
        version: MATCHER_VERSION,
        is_active: 1,
        base_spread_bps,
        skew_k_bps,
        conf_mult_bps,
        authority,
        market_slab,
        max_inventory_base,
        net_inventory_base: 0,
        quote_count: 0,
        last_oracle_price: 0,
        last_oracle_conf: 0,
        last_exec_price: 0,
    };
    Ok(())
}

pub fn quote_and_fill_state(
    state: &mut MatcherState,
    caller_slab: &[u8; 32],
    oracle_price: u64,
    oracle_conf: u64,
    is_buy: bool,
    size_base: u64,
) -> Result<MatcherQuoteReturn, ProgramError> {
    if state.magic != MATCHER_MAGIC || state.version != MATCHER_VERSION {
        return Err(ProgramError::UninitializedAccount);
    }
    if state.is_active == 0 {
        return Err(ProgramError::InvalidAccountData);
    }
    if &state.market_slab != caller_slab {
        return Err(ProgramError::IncorrectAuthority);
    }

    let quote = quote_prop_amm(
        oracle_price,
        oracle_conf,
        state.net_inventory_base,
        state.max_inventory_base,
        state.base_spread_bps,
        state.skew_k_bps,
        state.conf_mult_bps,
        is_buy,
        size_base,
    )
    .map_err(|_| ProgramError::InvalidArgument)?;

    let delta_inv = i64::try_from(size_base).map_err(|_| ProgramError::ArithmeticOverflow)?;
    state.net_inventory_base = if is_buy {
        state
            .net_inventory_base
            .checked_sub(delta_inv)
            .ok_or(ProgramError::ArithmeticOverflow)?
    } else {
        state
            .net_inventory_base
            .checked_add(delta_inv)
            .ok_or(ProgramError::ArithmeticOverflow)?
    };
    state.quote_count = state.quote_count.saturating_add(1);
    state.last_oracle_price = oracle_price;
    state.last_oracle_conf = oracle_conf;
    state.last_exec_price = quote.exec_price;

    Ok(MatcherQuoteReturn {
        exec_price: quote.exec_price,
        total_spread_bps: quote.total_spread_bps,
        skew_bps: quote.skew_bps,
        conf_widening_bps: quote.conf_widening_bps,
    })
}

pub fn update_matcher_params_state(
    state: &mut MatcherState,
    authority: &[u8; 32],
    base_spread_bps: u16,
    skew_k_bps: u16,
    conf_mult_bps: u16,
    max_inventory_base: u64,
    is_active: u8,
) -> Result<(), ProgramError> {
    if state.magic != MATCHER_MAGIC {
        return Err(ProgramError::UninitializedAccount);
    }
    if &state.authority != authority {
        return Err(ProgramError::IncorrectAuthority);
    }
    if max_inventory_base == 0 {
        return Err(ProgramError::InvalidArgument);
    }
    state.base_spread_bps = base_spread_bps;
    state.skew_k_bps = skew_k_bps;
    state.conf_mult_bps = conf_mult_bps;
    state.max_inventory_base = max_inventory_base;
    state.is_active = if is_active == 0 { 0 } else { 1 };
    Ok(())
}

pub fn process_instruction(
    program_id: &Address,
    accounts: &[AccountView],
    instruction_data: &[u8],
) -> ProgramResult {
    let ix = MatcherInstruction::unpack(instruction_data)?;

    let matcher_account = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
    if !matcher_account.is_writable() {
        return Err(ProgramError::InvalidArgument);
    }

    match ix {
        MatcherInstruction::InitializeMatcher {
            market_slab,
            base_spread_bps,
            skew_k_bps,
            conf_mult_bps,
            max_inventory_base,
            bump,
        } => {
            let authority = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !authority.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            verify_matcher_pda(matcher_account, &market_slab, bump, program_id)?;

            if !matcher_account.owned_by(program_id) || matcher_account.data_len() < MATCHER_STATE_SIZE {
                let sys_prog = accounts
                    .get(2)
                    .filter(|a| a.address() == &SYSTEM_PROGRAM_ID)
                    .ok_or(ProgramError::InvalidAccountOwner)?;
                ensure_matcher_pda_initialized(
                    authority,
                    matcher_account,
                    sys_prog,
                    program_id,
                    &market_slab,
                    bump,
                )?;
            }

            if !matcher_account.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if matcher_account.data_len() < MATCHER_STATE_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }

            let mut data = matcher_account.try_borrow_mut()?;
            let state: &mut MatcherState = from_bytes_mut(&mut data[..MATCHER_STATE_SIZE]);
            let auth_bytes: [u8; 32] = *authority.address().as_array();
            initialize_matcher_state(
                state,
                auth_bytes,
                market_slab,
                base_spread_bps,
                skew_k_bps,
                conf_mult_bps,
                max_inventory_base,
            )
        }
        MatcherInstruction::QuoteAndFill {
            oracle_price,
            oracle_conf,
            is_buy,
            size_base,
        } => {
            if !matcher_account.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if matcher_account.data_len() < MATCHER_STATE_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let slab_signer = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !slab_signer.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            let mut data = matcher_account.try_borrow_mut()?;
            let state: &mut MatcherState = from_bytes_mut(&mut data[..MATCHER_STATE_SIZE]);
            let ret = quote_and_fill_state(
                state,
                slab_signer.address().as_array(),
                oracle_price,
                oracle_conf,
                is_buy != 0,
                size_base,
            )?;
            set_return_data(bytes_of(&ret));
            Ok(())
        }
        MatcherInstruction::UpdateMatcherParams {
            base_spread_bps,
            skew_k_bps,
            conf_mult_bps,
            max_inventory_base,
            is_active,
        } => {
            if !matcher_account.owned_by(program_id) {
                return Err(ProgramError::InvalidAccountOwner);
            }
            if matcher_account.data_len() < MATCHER_STATE_SIZE {
                return Err(ProgramError::AccountDataTooSmall);
            }
            let authority = accounts.get(1).ok_or(ProgramError::NotEnoughAccountKeys)?;
            if !authority.is_signer() {
                return Err(ProgramError::MissingRequiredSignature);
            }
            let mut data = matcher_account.try_borrow_mut()?;
            let state: &mut MatcherState = from_bytes_mut(&mut data[..MATCHER_STATE_SIZE]);
            update_matcher_params_state(
                state,
                authority.address().as_array(),
                base_spread_bps,
                skew_k_bps,
                conf_mult_bps,
                max_inventory_base,
                is_active,
            )
        }
    }
}
