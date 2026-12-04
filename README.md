# Katz — Solana-Native Zero-Copy Perpetuals Protocol

**Katz** is a dual-mode perpetual futures protocol and monochrome trading workstation built natively for Solana using **Pinocchio (`#![no_std]`)**, **Isolated Sharded Slabs**, **Prop-AMM CPI matching**, **Percolator Haircut Ratio $H$ solvency**, **Trade-Only `SessionKey` PDAs + `secp256r1` passkeys**, and **MagicBlock Ephemeral Rollups**.

- **Devnet · Beta**: Runs Katz's native zero-copy Pinocchio Slab & Prop-AMM engine across 10 markets (continuous majors, ecosystem tokens, and `[0, $1.00]` bounded outcome perps).
- **Mainnet · Live**: Routes live Mainnet perpetual trades immediately with `$0` self-seeded LP, switching seamlessly to Katz's native Mainnet Slab engine via `VITE_MAINNET_ENGINE=katz-slab`.

## Repository Structure

```text
├── crates/
│   ├── katz-math/      # #![no_std] fixed-point risk, crankless funding, Haircut H, Prop-AMM + proptest & Kani proofs
│   ├── katz-matcher/   # Pinocchio zero-copy Prop-AMM CPI matcher program (128B MatcherState)
│   └── katz-program/   # Pinocchio zero-copy Sharded Slab perp program (6,736B MarketSlab, SessionKey, ER CPI)
├── packages/
│   ├── katz-sdk/       # @solana/kit v8 TypeScript SDK, zero-copy codecs, dual-mode execution & live feeds
│   └── katz-mcp/       # Trade-only Solana SessionKey MCP server (stdio + Streamable HTTP /api/mcp)
├── apps/
│   └── web/            # Monochrome obsidian terminal + Cloudflare Pages Functions (/api/*)
├── scripts/            # WSL/Agave Devnet deploy, Slab initialization, RPC check & Keeper scripts
└── docs/ARCHITECTURE.md
```

## Quick Start

### 1. Verify Rust Core, Programs & Formal Invariants
```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```

### 2. Verify TypeScript SDK & MCP Server
```bash
npm run test:sdk
npm run test:mcp
```

### 3. Run the Katz Terminal Locally
Copy `.env.example` to `.env` and set **server-only** credentials (`HELIUS_API_KEY` and optional `ORBITFLARE_API_KEY`):
```bash
npm --prefix apps/web run dev -- --host
```

### 4. Build Production Bundle
```bash
npm run build:web
```

### 5. Compile SBF `.so` Binaries & Deploy to Solana Devnet (WSL / Linux)
```bash
bash scripts/deploy-devnet.sh devnet
node scripts/init-slabs.mjs
```

## Live Endpoints (`apps/web/functions/api/`)
- `/` — Monochrome Obsidian Katz Perpetuals Terminal
- `/api/health` — Active cluster (`devnet` / `mainnet-beta`), engine mode & provider status
- `/api/prices` — Real-time Solana Pyth `PriceUpdateV2` L1 + global perp oracle ticker
- `/api/book` & `/api/trades` — Real-time L2 depth and live trade tape
- `/api/candles` — Live OHLCV candlesticks
- `/api/rpc` — Edge Solana JSON-RPC proxy (keeps `HELIUS_API_KEY` server-side only)
- `/api/mainnet/*` — Mainnet pool liquidity, balances, positions, trades & v0 tx builders
- `/api/actions/trade` — Solana Actions / Blinks (`GET` action metadata + `POST` base64 transaction builder)
- `/api/mcp` — Streamable HTTP MCP server for Claude, Cursor, and Antigravity

## Hosting on Cloudflare Pages (Privacy-Safe `*.pages.dev` Domain)

Deploy on **Cloudflare Pages** (not Workers) so your public URL uses your chosen project name (`<project>.pages.dev`) or custom domain rather than any email-derived `*.workers.dev` subdomain:

1. Connect GitHub repository `aimaneth/Katz-perp` in **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Configure build settings:
   - **Root directory**: `apps/web`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Add **Environment Variables & Encrypted Secrets** (Production & Preview):
   - Variable: `NODE_VERSION` = `22`
   - Variable (optional): `VITE_SOLANA_CLUSTER` = `devnet` (or `mainnet-beta`)
   - **Encrypted Secret**: `HELIUS_API_KEY` = your Helius key *(never use `VITE_` prefix for API keys)*
   - **Encrypted Secret** (optional): `ORBITFLARE_API_KEY` = your OrbitFlare key
4. Deploy — Cloudflare automatically serves the SPA from `apps/web/dist` and edge API routes from `apps/web/functions/api/*`.
