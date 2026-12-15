#![cfg_attr(any(target_os = "solana", target_arch = "bpf"), no_std)]

pub mod constants;
pub mod instruction;
pub mod oracle;
pub mod processor;
pub mod security;
pub mod state;
pub mod token_cpi;

#[cfg(all(feature = "bpf-entrypoint", any(target_os = "solana", target_arch = "bpf")))]
mod bpf_entry {
    use pinocchio::{
        no_allocator, nostd_panic_handler, program_entrypoint, AccountView, Address, ProgramResult,
    };

    program_entrypoint!(process_instruction);
    no_allocator!();
    nostd_panic_handler!();

    #[inline(always)]
    pub fn process_instruction(
        program_id: &Address,
        accounts: &[AccountView],
        instruction_data: &[u8],
    ) -> ProgramResult {
        crate::processor::process_instruction(program_id, accounts, instruction_data)
    }
}
