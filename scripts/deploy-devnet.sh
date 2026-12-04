#!/usr/bin/env bash
set -euo pipefail

# Build & Deploy Katz Pinocchio Programs to Solana Devnet (run inside WSL/Linux with Agave + cargo-build-sbf)
CLUSTER="${1:-devnet}"

command -v solana >/dev/null 2>&1 || {
  echo "[katz] ERROR: 'solana' CLI not found in PATH."
  echo "Install Agave CLI: sh -c \"\$(curl -sSfL https://release.anza.xyz/stable/install)\""
  exit 1
}

command -v cargo-build-sbf >/dev/null 2>&1 || {
  echo "[katz] ERROR: 'cargo-build-sbf' not found in PATH."
  echo "Ensure Solana release bin is exported to PATH (usually included with Agave CLI)."
  exit 1
}

echo "[katz] Target cluster: $CLUSTER"
solana config set --url "$CLUSTER"

if [ ! -f "$HOME/.config/solana/id.json" ]; then
  echo "[katz] Creating local deployer keypair at ~/.config/solana/id.json..."
  solana-keygen new --no-bip39-passphrase -o "$HOME/.config/solana/id.json"
fi

echo "[katz] Deployer address: $(solana address)"
if [ "$CLUSTER" = "devnet" ]; then
  BALANCE=$(solana balance 2>/dev/null | awk '{print $1}' || echo "0")
  echo "[katz] Current Devnet balance: $BALANCE SOL"
  awk "BEGIN {exit !($BALANCE < 3.5)}" && {
    echo "[katz] Requesting 2 SOL Devnet airdrop..."
    solana airdrop 2 || echo "[katz] Faucet rate-limited; fund wallet at https://faucet.solana.com if deploy fails."
  } || true
fi

echo "[katz] Running Rust unit & adversarial security tests..."
cargo test --workspace

echo "[katz] Building katz-matcher (Pinocchio Prop-AMM CPI)..."
cargo build-sbf --manifest-path crates/katz-matcher/Cargo.toml --features bpf-entrypoint

echo "[katz] Building katz-program (Pinocchio Sharded Slab Perps)..."
cargo build-sbf --manifest-path crates/katz-program/Cargo.toml --features bpf-entrypoint

echo "[katz] Deploying katz-matcher..."
MATCHER_JSON=$(solana program deploy target/deploy/katz_matcher.so --output json)
echo "$MATCHER_JSON"

echo "[katz] Deploying katz-program..."
CORE_JSON=$(solana program deploy target/deploy/katz_program.so --output json)
echo "$CORE_JSON"

EXTRACT_ID() {
  python3 -c 'import sys,json; print(json.load(sys.stdin).get("programId",""))' 2>/dev/null || echo ""
}

MATCHER_ID=$(echo "$MATCHER_JSON" | EXTRACT_ID)
CORE_ID=$(echo "$CORE_JSON" | EXTRACT_ID)

echo ""
echo "================================================================"
echo "[katz] Deployed cleanly to $CLUSTER! Paste into your .env:"
echo "VITE_KATZ_PROGRAM_ID=$CORE_ID"
echo "VITE_KATZ_MATCHER_PROGRAM_ID=$MATCHER_ID"
echo "KATZ_PROGRAM_ID=$CORE_ID"
echo "KATZ_MATCHER_PROGRAM_ID=$MATCHER_ID"
echo ""
echo "Then initialize all 10 MarketSlabs & Matchers:"
echo "  npm run init:slabs -- --send --keypair=\"$HOME/.config/solana/id.json\""
echo "================================================================"
