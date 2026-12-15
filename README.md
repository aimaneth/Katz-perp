# Bitmae — Solana-Native Zero-Copy Perpetuals Protocol

**Bitmae** is a dual-mode perpetual futures protocol and monochrome trading workstation built natively for Solana using **Pinocchio (`#![no_std]`)**, **Isolated Sharded Slabs**, **Prop-AMM CPI matching**, **Percolator Haircut Ratio $H$ solvency**, **Trade-Only `SessionKey` PDAs + `secp256r1` passkeys**, and **MagicBlock Ephemeral Rollups**.

- **Devnet · Beta**: Runs Bitmae's native zero-copy Pinocchio Slab & Prop-AMM engine across 40 markets (38 continuous perpetuals plus 2 `[0, $1.00]` bounded outcome perps).
- **Mainnet · Live**: Runs real Mainnet cross-margin trading across **38 perpetual markets** with **Deposit / Withdraw**, **Limit / Reduce-Only / TP-SL / Partial Close**, **Gasless Signed Orders**, **1-Click Collateral Swap** (`SOL ↔ USDC ↔ jitoSOL`), and on-chain **Builder & Swap Fee** revenue, switching seamlessly to Bitmae's native Mainnet Slab engine via `VITE_MAINNET_ENGINE=bitmae-slab`.

## Repository Structure

```text
├── crates/
│   ├── bitmae-math/      # #![no_std] fixed-point risk, crankless funding, Haircut H, Prop-AMM + proptest & Kani proofs
│   ├── bitmae-matcher/   # Pinocchio zero-copy Prop-AMM CPI matcher program (128B MatcherState)
│   └── bitmae-program/   # Pinocchio zero-copy Sharded Slab perp program (6,736B MarketSlab, SessionKey, ER CPI)
├── packages/
│   ├── bitmae-sdk/       # @solana/kit v8 JavaScript SDK (with .d.ts types), zero-copy codecs & live feeds
│   └── bitmae-mcp/       # Trade-only Solana SessionKey MCP server (stdio + Streamable HTTP /api/mcp)
├── apps/
│   └── web/            # Monochrome obsidian terminal + Cloudflare Worker (/api/* & Static Assets)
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

### 3. Run the Bitmae Terminal Locally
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

## Live Endpoints (`apps/web/server/worker.js` & `apps/web/functions/api/`)
- `/` — Monochrome Obsidian Bitmae Perpetuals Terminal
- `/api/health` — Active cluster (`devnet` / `mainnet-beta`), engine mode & provider status
- `/api/prices` — Real-time Solana Pyth `PriceUpdateV2` L1 + global perp oracle ticker
- `/api/book` & `/api/trades` — Concurrent OKX SWAP + Hyperliquid L2 depth and live trade tape
- `/api/candles` — Live OHLCV candlesticks
- `/api/rpc` — Origin-restricted & rate-limited Solana JSON-RPC proxy (keeps `HELIUS_API_KEY` server-side only)
- `/api/mainnet/*` — Mainnet balances, 1-click collateral swap quotes/txs (`swap-quote`, `swap-tx`), pool liquidity & positions
- `/api/actions/trade` — Solana Actions / Blinks (`GET` action metadata + `POST` base64 transaction builder)
- `/api/mcp` — Streamable HTTP MCP server for Claude, Cursor, and Antigravity

### Revenue & Fee Setup (Builder Codes + Swap Fees)
Run `node scripts/setup-builder-fee.mjs --help` to initialize your on-chain `RevenueShare` account and USDC swap fee ATA (`--init`), check lifetime/claimable fee balances (`--status`), and withdraw earned fees (`--claim`).

## Hosting on Cloudflare (Workers Static Assets or Pages)

The repository configures **Cloudflare Workers Static Assets** via [apps/web/wrangler.jsonc](apps/web/wrangler.jsonc) (`name: "bitmae"`, `main: "server/worker.js"`, `assets.directory: "./dist"` with `run_worker_first: ["/api/*"]`), while preserving `apps/web/functions/api/*` for Cloudflare Pages compatibility:

1. Connect GitHub repository `aimaneth/Bitmae-perp` in **Cloudflare Dashboard → Workers & Pages**:
   - **Root directory**: `apps/web`
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy` (or `npx wrangler pages deploy dist` if deploying as Pages for `*.pages.dev`)
2. Add **Environment Variables & Encrypted Secrets** (Production & Preview):
   - Variable: `NODE_VERSION` = `22`
   - Variable (optional): `VITE_SOLANA_CLUSTER` = `devnet` (or `mainnet-beta`)
   - Variable (optional): `BITMAE_ALLOWED_ORIGINS` = comma-separated custom origins permitted to call `/api/rpc`
   - **Encrypted Secret**: `HELIUS_API_KEY` = your Helius key *(never use `VITE_` prefix for API keys)*
   - **Encrypted Secret** (optional): `ORBITFLARE_API_KEY` = your OrbitFlare key
3. **Domain Privacy Check**: Under **Workers & Pages → Overview → Your subdomain**, rename your account's `*.workers.dev` subdomain if it reflects your email prefix (or attach a custom domain and set `"workers_dev": false` in `apps/web/wrangler.jsonc`).
