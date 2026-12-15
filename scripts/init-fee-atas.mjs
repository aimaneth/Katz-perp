#!/usr/bin/env node
/**
 * Bitmae Mainnet Treasury Fee-ATA Inspector & Initializer
 *
 * Pre-creates SPL & Token-2022 Associated Token Accounts (ATAs) on your
 * BITMAE_SWAP_FEE_WALLET so Mainnet spot swaps & trigger limit orders never
 * fall back to 0 bps when routing into a token whose fee ATA does not exist.
 *
 * Supports separate `--wallet` (cold/hardware/multisig owner) and `--payer`
 * (funded keypair) so you never need to expose the treasury private key.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import './load-env.mjs';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  SPOT_TOKEN_CATALOG,
  TOKEN_2022_PROGRAM_ID,
  base58ToBytes,
  deriveAssociatedTokenAddress
} from '../packages/bitmae-sdk/src/index.js';

const require = createRequire(import.meta.url);
const web3 = require('../apps/web/node_modules/@solana/web3.js');
const {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction
} = web3;

const CORE_SYMBOLS = new Set([
  'USDC',
  'SOL',
  'USDT',
  'JITOSOL',
  'WBTC',
  'WETH',
  'JUP',
  'NVDAX',
  'TSLAX',
  'AAPLX',
  'SPYX',
  'QQQX'
]);

const BATCH_SIZE = 6;

function printHelp() {
  console.log(`
Bitmae Mainnet Fee-ATA Initializer

Usage:
  node scripts/init-fee-atas.mjs --status [--wallet <PUBKEY>] [--preset core|stocks|all] [--symbols USDC,SOL]
  node scripts/init-fee-atas.mjs --execute [--wallet <PUBKEY>] [--payer <KEYPAIR_JSON>] [--preset core|stocks|all]

NPM Shortcuts:
  npm run fee-atas:status -- --wallet <TREASURY_PUBKEY>
  npm run fee-atas:init -- --wallet <TREASURY_PUBKEY> --payer ./id.json --preset stocks

Flags:
  --status, --dry-run   Check which fee ATAs exist on Mainnet without sending transactions (default).
  --execute             Send idempotent CreateAssociatedTokenAccount transactions for missing ATAs.
  --wallet <PUBKEY>     Treasury owner pubkey (defaults to BITMAE_SWAP_FEE_WALLET or BITMAE_BUILDER_WALLET).
  --payer <PATH>        Funded Solana keypair JSON paying rent/fees (defaults to BITMAE_PAYER_KEYPAIR_PATH / BITMAE_BUILDER_KEYPAIR_PATH).
  --preset <NAME>       core (default: 12 top tokens) | stocks (all xStocks + USDC/SOL) | all (${SPOT_TOKEN_CATALOG.length} catalog tokens).
  --symbols <CSV>       Comma-separated symbol filter overriding --preset (e.g. USDC,SOL,NVDAx,TSLAx).
  --rpc <URL>           Custom Solana Mainnet RPC URL (defaults to HELIUS_RPC_URL / HELIUS_API_KEY / public mainnet).
  --help, -h            Show this help message.
`);
}

function parseArgs(argv) {
  const flags = new Set();
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) continue;
    const stripped = a.replace(/^--+/, '');
    const eq = stripped.indexOf('=');
    if (eq > 0) {
      values[stripped.slice(0, eq)] = stripped.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) {
        values[stripped] = next;
        i++;
      } else {
        flags.add(stripped);
      }
    }
  }
  return { flags, values };
}

function resolveRpcUrl(cliRpc) {
  if (cliRpc) return cliRpc;
  if (process.env.HELIUS_RPC_URL) return process.env.HELIUS_RPC_URL.trim();
  if (process.env.HELIUS_API_KEY) {
    return `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY.trim()}`;
  }
  return 'https://api.mainnet-beta.solana.com';
}

function loadOptionalPayerKeypair(cliPath) {
  const filePath =
    cliPath ||
    process.env.BITMAE_PAYER_KEYPAIR_PATH ||
    process.env.BITMAE_BUILDER_KEYPAIR_PATH ||
    '';
  if (filePath) {
    const resolved = path.resolve(process.cwd(), filePath.trim());
    if (!fs.existsSync(resolved)) {
      throw new Error(`Payer keypair file not found: ${resolved}`);
    }
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    return Keypair.fromSecretKey(Uint8Array.from(raw));
  }

  const rawEnv = String(process.env.BITMAE_BUILDER_PRIVATE_KEY || '').trim();
  if (rawEnv) {
    if (rawEnv.startsWith('[')) {
      return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(rawEnv)));
    }
    return Keypair.fromSecretKey(base58ToBytes(rawEnv, 64));
  }

  return null;
}

function selectTokens({ preset = 'core', symbolsCsv = '' }) {
  const seenMints = new Set();
  const deduped = [];
  for (const tok of SPOT_TOKEN_CATALOG) {
    if (!tok?.mint || seenMints.has(tok.mint)) continue;
    seenMints.add(tok.mint);
    deduped.push(tok);
  }

  if (symbolsCsv) {
    const wanted = new Set(
      symbolsCsv
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    );
    const matched = deduped.filter((t) => wanted.has(t.symbol.toUpperCase()));
    if (matched.length === 0) {
      throw new Error(`No catalog tokens matched --symbols=${symbolsCsv}`);
    }
    return matched;
  }

  const mode = String(preset || 'core').trim().toLowerCase();
  if (mode === 'all') return deduped;
  if (mode === 'stocks') {
    return deduped.filter(
      (t) => t.assetClass === 'stock' || t.symbol.toUpperCase() === 'USDC' || t.symbol.toUpperCase() === 'SOL'
    );
  }
  if (mode === 'core') {
    return deduped.filter((t) => CORE_SYMBOLS.has(t.symbol.toUpperCase()));
  }
  throw new Error(`Unknown --preset "${preset}". Expected core, stocks, or all.`);
}

async function fetchAtaStates(connection, entries) {
  const results = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(
      chunk.map((c) => new PublicKey(c.ata)),
      'confirmed'
    );
    for (let j = 0; j < chunk.length; j++) {
      results.push({ ...chunk[j], exists: Boolean(infos[j]) });
    }
  }
  return results;
}

function buildCreateAtaIdempotentIx(payerPubkey, ataPubkey, ownerPubkey, mintPubkey, tokenProgramId) {
  return new TransactionInstruction({
    programId: new PublicKey(ASSOCIATED_TOKEN_PROGRAM_ID),
    keys: [
      { pubkey: payerPubkey, isSigner: true, isWritable: true },
      { pubkey: ataPubkey, isSigner: false, isWritable: true },
      { pubkey: ownerPubkey, isSigner: false, isWritable: false },
      { pubkey: mintPubkey, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: new PublicKey(tokenProgramId || SPL_TOKEN_PROGRAM_ID), isSigner: false, isWritable: false }
    ],
    data: Buffer.from([1])
  });
}

function printTable(rows) {
  const symW = 10;
  const stdW = 12;
  const ataW = 46;
  console.log(`${'SYMBOL'.padEnd(symW)}${'STANDARD'.padEnd(stdW)}${'ATA'.padEnd(ataW)}STATUS`);
  console.log('-'.repeat(symW + stdW + ataW + 8));
  for (const r of rows) {
    const std = (r.token.tokenProgram || SPL_TOKEN_PROGRAM_ID) === TOKEN_2022_PROGRAM_ID ? 'Token-2022' : 'SPL';
    const status = r.exists ? 'READY' : 'MISSING';
    console.log(`${r.token.symbol.padEnd(symW)}${std.padEnd(stdW)}${r.ata.padEnd(ataW)}${status}`);
  }
}

async function main() {
  const { flags, values } = parseArgs(process.argv.slice(2));
  if (flags.has('help') || flags.has('h')) {
    printHelp();
    return;
  }

  const executeMode = flags.has('execute') && !flags.has('dry-run');
  const payerKp = loadOptionalPayerKeypair(values.payer);

  const walletRaw = String(
    values.wallet ||
      process.env.BITMAE_SWAP_FEE_WALLET ||
      process.env.BITMAE_BUILDER_WALLET ||
      process.env.VITE_BITMAE_BUILDER_WALLET ||
      (payerKp ? payerKp.publicKey.toBase58() : '')
  ).trim();
  if (!walletRaw) {
    throw new Error('Missing treasury wallet. Pass --wallet <PUBKEY> or set BITMAE_SWAP_FEE_WALLET in .env.');
  }

  const ownerPubkey = new PublicKey(walletRaw);
  const tokens = selectTokens({
    preset: values.preset || 'core',
    symbolsCsv: values.symbols || ''
  });

  const rpcUrl = resolveRpcUrl(values.rpc);
  const connection = new Connection(rpcUrl, 'confirmed');

  const derived = await Promise.all(
    tokens.map(async (token) => {
      const tokenProgram = token.tokenProgram || SPL_TOKEN_PROGRAM_ID;
      const [ata] = await deriveAssociatedTokenAddress(ownerPubkey.toBase58(), token.mint, tokenProgram);
      return { token, tokenProgram, ata };
    })
  );

  const states = await fetchAtaStates(connection, derived);
  const missing = states.filter((s) => !s.exists);

  const [rentSpl, rentT22] = await Promise.all([
    connection.getMinimumBalanceForRentExemption(165),
    connection.getMinimumBalanceForRentExemption(170)
  ]);

  let estRentLamports = 0;
  for (const item of missing) {
    estRentLamports += item.tokenProgram === TOKEN_2022_PROGRAM_ID ? rentT22 : rentSpl;
  }
  const estTxBatches = Math.ceil(missing.length / BATCH_SIZE);
  const estTotalLamports = estRentLamports + estTxBatches * 10_000;

  console.log(`\nTreasury Wallet : ${ownerPubkey.toBase58()}`);
  console.log(`Cluster RPC     : ${rpcUrl.replace(/api-key=[^&]+/i, 'api-key=***')}`);
  console.log(`Preset / Filter : ${values.symbols ? `symbols=${values.symbols}` : `preset=${values.preset || 'core'}`}`);
  console.log(`Ready / Missing : ${states.length - missing.length} READY, ${missing.length} MISSING (out of ${states.length})\n`);

  printTable(states);

  if (missing.length === 0) {
    console.log('\nAll selected treasury fee ATAs are already initialized on-chain.');
    return;
  }

  console.log(`\nEstimated rent + fees for ${missing.length} missing ATAs: ~${(estTotalLamports / LAMPORTS_PER_SOL).toFixed(6)} SOL`);

  if (!executeMode) {
    console.log('Dry-run / status mode — no transactions sent. Pass `--execute --payer <KEYPAIR_JSON>` to initialize missing ATAs.\n');
    return;
  }

  if (!payerKp) {
    throw new Error('Execution requires a funded payer keypair. Pass --payer <KEYPAIR_JSON> or set BITMAE_PAYER_KEYPAIR_PATH in .env.');
  }

  const payerBal = await connection.getBalance(payerKp.publicKey, 'confirmed');
  if (payerBal < estTotalLamports) {
    throw new Error(
      `Insufficient payer balance on ${payerKp.publicKey.toBase58()}: ${(payerBal / LAMPORTS_PER_SOL).toFixed(6)} SOL < estimated ${(estTotalLamports / LAMPORTS_PER_SOL).toFixed(6)} SOL.`
    );
  }

  console.log(`\nInitializing ${missing.length} ATAs in ${estTxBatches} transaction(s) using payer ${payerKp.publicKey.toBase58()}...`);
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    const chunk = missing.slice(i, i + BATCH_SIZE);
    const tx = new Transaction();
    for (const item of chunk) {
      tx.add(
        buildCreateAtaIdempotentIx(
          payerKp.publicKey,
          new PublicKey(item.ata),
          ownerPubkey,
          new PublicKey(item.token.mint),
          item.tokenProgram
        )
      );
    }
    const labels = chunk.map((c) => c.token.symbol).join(', ');
    const sig = await sendAndConfirmTransaction(connection, tx, [payerKp], { commitment: 'confirmed' });
    console.log(`  Created [${labels}]: https://solscan.io/tx/${sig}`);
  }

  const verified = await fetchAtaStates(connection, derived);
  const remaining = verified.filter((v) => !v.exists).length;
  console.log(`\nVerification complete: ${verified.length - remaining}/${verified.length} READY (${remaining} remaining).\n`);
}

main().catch((err) => {
  console.error(`Error: ${err?.message || err}`);
  process.exit(1);
});
