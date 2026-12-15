#!/usr/bin/env node
/**
 * Bitmae Builder & Collateral Swap Fee Setup / Claim CLI (Mainnet-Beta)
 *
 * Initializes on-chain accounts required to earn protocol revenue from:
 *   1. Perpetual Builder Codes (RevenueShareAccount PDA + Subaccount 0)
 *   2. Collateral Swap Fees (USDC / WSOL fee token accounts)
 *
 * Uses @drift-labs/sdk/lib/browser/index.js so it runs cleanly on Windows, macOS,
 * and Linux without native Yellowstone gRPC bindings.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import './load-env.mjs';
import { SWAP_COLLATERAL_TOKENS, base58ToBytes, deriveAssociatedTokenAddress } from '../packages/bitmae-sdk/src/index.js';

const require = createRequire(import.meta.url);
const web3 = require('../apps/web/node_modules/@solana/web3.js');
const driftSdk = require('../apps/web/node_modules/@drift-labs/sdk/lib/browser/index.js');

const { Connection, Keypair, PublicKey, VersionedTransaction, Transaction } = web3;
const {
  BN,
  BulkAccountLoader,
  DriftClient,
  QUOTE_PRECISION,
  SpotMarkets,
  convertToNumber,
  fetchRevenueShareAccount,
  getRevenueShareAccountPublicKey,
  getUserAccountPublicKey,
  initialize
} = driftSdk;

function parseArgs(argv) {
  const args = { flags: new Set(), values: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) {
      args.values[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args.values[key] = next;
        i++;
      } else {
        args.flags.add(key);
      }
    }
  }
  return args;
}

function resolveRpcUrl(cliRpc) {
  if (cliRpc) return cliRpc;
  if (process.env.HELIUS_RPC_URL) return process.env.HELIUS_RPC_URL;
  if (process.env.HELIUS_API_KEY) {
    return `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`;
  }
  return 'https://api.mainnet-beta.solana.com';
}

function loadKeypair(cliPath) {
  const filePath = cliPath || process.env.BITMAE_BUILDER_KEYPAIR_PATH || '';
  if (filePath) {
    const resolved = path.resolve(process.cwd(), filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Keypair file not found: ${resolved}`);
    }
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    return Keypair.fromSecretKey(Uint8Array.from(raw));
  }

  const rawEnv = String(process.env.BITMAE_BUILDER_PRIVATE_KEY || '').trim();
  if (rawEnv) {
    if (rawEnv.startsWith('[')) {
      return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(rawEnv)));
    }
    return Keypair.fromSecretKey(base58ToBytes(rawEnv));
  }

  throw new Error(
    'No builder keypair configured. Set BITMAE_BUILDER_KEYPAIR_PATH in .env or pass --keypair <path-to-id.json>.'
  );
}

function createKeypairWallet(kp) {
  const signOne = (tx) => {
    if (tx instanceof VersionedTransaction || typeof tx?.version === 'number') {
      tx.sign([kp]);
    } else if (tx instanceof Transaction || typeof tx?.partialSign === 'function') {
      tx.partialSign(kp);
    }
    return tx;
  };
  return {
    publicKey: kp.publicKey,
    payer: kp,
    signTransaction: async (tx) => signOne(tx),
    signAllTransactions: async (txs) => txs.map(signOne)
  };
}

function createReadOnlyWallet(pubkey) {
  return {
    publicKey: pubkey,
    signTransaction: async (tx) => tx,
    signAllTransactions: async (txs) => txs
  };
}

async function createMinimalClient(connection, ownerPubkey, walletAdapter, hasUserOnChain) {
  const sdkConfig = initialize({ env: 'mainnet-beta' });
  const programId = new PublicKey(sdkConfig.DRIFT_PROGRAM_ID);
  const spotZero = (SpotMarkets['mainnet-beta'] || []).find((m) => m.marketIndex === 0);
  const oracleInfos = spotZero?.oracle
    ? [{ publicKey: spotZero.oracle, source: spotZero.oracleSource }]
    : [];
  const accountLoader = new BulkAccountLoader(connection, 'confirmed', 15_000);
  const client = new DriftClient({
    connection,
    wallet: walletAdapter,
    programID: programId,
    env: 'mainnet-beta',
    authority: ownerPubkey,
    activeSubAccountId: 0,
    txVersion: 0,
    txParams: { computeUnits: 300_000, computeUnitsPrice: 10_000 },
    perpMarketIndexes: [],
    spotMarketIndexes: [0],
    oracleInfos,
    ...(hasUserOnChain
      ? { subAccountIds: [0], skipLoadUsers: false }
      : { subAccountIds: [], skipLoadUsers: true }),
    accountSubscription: { type: 'polling', accountLoader }
  });
  await client.subscribe();
  return { client, programId };
}

function printHelp() {
  console.log(`
Bitmae Builder & Collateral Swap Fee Setup CLI

Usage:
  node scripts/setup-builder-fee.mjs --status [--wallet <PUBKEY>]
  node scripts/setup-builder-fee.mjs --init [--keypair <PATH>] [--rpc <URL>]
  node scripts/setup-builder-fee.mjs --claim [--amount <USDC|all>] [--keypair <PATH>]

Commands:
  --status   Read-only check of RevenueShare PDA, Cross-Margin subaccount 0, claimable USDC,
             and USDC / WSOL Swap fee token accounts (no private key required).
  --init     Initialize Drift User subaccount 0 (required by program settle_pnl),
             initialize RevenueShareAccount PDA, and create USDC Swap fee ATA if missing.
  --claim    Withdraw accumulated USDC builder fees from subaccount 0 to your wallet's USDC ATA.

Environment Variables (root .env):
  BITMAE_BUILDER_KEYPAIR_PATH=./builder-keypair.json
  VITE_BITMAE_BUILDER_WALLET=<your-wallet-pubkey>
  VITE_BITMAE_BUILDER_FEE_TENTH_BPS=50       # 50 = 5 bps (0.05%) perp taker builder fee (max 100)
  BITMAE_SWAP_FEE_WALLET=<your-wallet-pubkey>
  BITMAE_SWAP_FEE_BPS=20                     # 20 = 0.20% collateral swap fee
  HELIUS_API_KEY=<server-only-key>         # optional, falls back to public mainnet-beta RPC
`);
}

async function runStatus(connection, pubkeyStr) {
  const ownerPubkey = new PublicKey(pubkeyStr);
  const sdkConfig = initialize({ env: 'mainnet-beta' });
  const programId = new PublicKey(sdkConfig.DRIFT_PROGRAM_ID);
  const userPda = await getUserAccountPublicKey(programId, ownerPubkey, 0);
  const revSharePda = getRevenueShareAccountPublicKey(programId, ownerPubkey);
  const [usdcAtaStr] = await deriveAssociatedTokenAddress(
    ownerPubkey.toBase58(),
    SWAP_COLLATERAL_TOKENS.USDC.mint
  );
  const [wsolAtaStr] = await deriveAssociatedTokenAddress(
    ownerPubkey.toBase58(),
    SWAP_COLLATERAL_TOKENS.SOL.mint
  );

  const [userInfo, revInfo, usdcAtaInfo, wsolAtaInfo] = await Promise.all([
    connection.getAccountInfo(userPda),
    connection.getAccountInfo(revSharePda),
    connection.getAccountInfo(new PublicKey(usdcAtaStr)),
    connection.getAccountInfo(new PublicKey(wsolAtaStr))
  ]);

  let totalBuilderRewardsUsdc = 0;
  let claimableUsdc = 0;
  let client = null;
  try {
    const res = await createMinimalClient(
      connection,
      ownerPubkey,
      createReadOnlyWallet(ownerPubkey),
      Boolean(userInfo)
    );
    client = res.client;
    if (revInfo) {
      const revAcct = await fetchRevenueShareAccount(connection, client.program, ownerPubkey).catch(() => null);
      if (revAcct?.totalBuilderRewards) {
        totalBuilderRewardsUsdc = convertToNumber(revAcct.totalBuilderRewards, QUOTE_PRECISION);
      }
    }
    if (userInfo && client.hasUser(0)) {
      const user = client.getUser(0);
      await user.fetchAccounts().catch(() => {});
      claimableUsdc = convertToNumber(user.getTokenAmount(0), new BN(1_000_000));
    }
  } finally {
    await client?.unsubscribe?.().catch(() => {});
  }

  console.log('\n=== Bitmae Revenue Status ===');
  console.log(`Builder Wallet        : ${ownerPubkey.toBase58()}`);
  console.log(`Subaccount 0 PDA      : ${userPda.toBase58()} (${userInfo ? 'INITIALIZED' : 'MISSING'})`);
  console.log(`RevenueShare PDA      : ${revSharePda.toBase58()} (${revInfo ? 'INITIALIZED' : 'MISSING'})`);
  console.log(`Lifetime Builder Fees : ${totalBuilderRewardsUsdc.toFixed(6)} USDC`);
  console.log(`Claimable USDC Bal.   : ${claimableUsdc.toFixed(6)} USDC`);
  console.log(`Swap USDC Fee ATA     : ${usdcAtaStr} (${usdcAtaInfo ? 'READY' : 'MISSING'})`);
  console.log(`Swap WSOL Fee ATA     : ${wsolAtaStr} (${wsolAtaInfo ? 'READY' : 'OPTIONAL / MISSING'})\n`);
}

async function runInit(connection, kp) {
  const ownerPubkey = kp.publicKey;
  const sdkConfig = initialize({ env: 'mainnet-beta' });
  const programId = new PublicKey(sdkConfig.DRIFT_PROGRAM_ID);
  const userPda = await getUserAccountPublicKey(programId, ownerPubkey, 0);
  const revSharePda = getRevenueShareAccountPublicKey(programId, ownerPubkey);
  const [usdcAtaStr] = await deriveAssociatedTokenAddress(
    ownerPubkey.toBase58(),
    SWAP_COLLATERAL_TOKENS.USDC.mint
  );

  let hasUser = Boolean(await connection.getAccountInfo(userPda));
  const { client } = await createMinimalClient(connection, ownerPubkey, createKeypairWallet(kp), hasUser);

  try {
    if (!hasUser) {
      console.log('1/3 Initializing builder Cross-Margin subaccount 0...');
      const [sig] = await client.initializeUserAccount(0, 'BitmaeBuilder');
      console.log(`    Initialized User PDA (${userPda.toBase58()}): https://solscan.io/tx/${sig}`);
      hasUser = true;
    } else {
      console.log(`1/3 Subaccount 0 already initialized (${userPda.toBase58()})`);
    }

    const revExists = Boolean(await connection.getAccountInfo(revSharePda));
    if (!revExists) {
      console.log('2/3 Initializing on-chain RevenueShare PDA...');
      const sig = await client.initializeRevenueShare(ownerPubkey);
      console.log(`    Initialized RevenueShare (${revSharePda.toBase58()}): https://solscan.io/tx/${sig}`);
    } else {
      console.log(`2/3 RevenueShare PDA already initialized (${revSharePda.toBase58()})`);
    }

    const usdcAta = new PublicKey(usdcAtaStr);
    const usdcInfo = await connection.getAccountInfo(usdcAta);
    if (!usdcInfo) {
      console.log('3/3 Creating USDC Swap Fee Token Account (ATA)...');
      const ix = client.createAssociatedTokenAccountIdempotentInstruction(
        usdcAta,
        ownerPubkey,
        ownerPubkey,
        new PublicKey(SWAP_COLLATERAL_TOKENS.USDC.mint)
      );
      const tx = await client.buildTransaction([ix], client.txParams, 0);
      const { txSig } = await client.sendTransaction(tx, [], client.opts);
      console.log(`    Created USDC ATA (${usdcAtaStr}): https://solscan.io/tx/${txSig}`);
    } else {
      console.log(`3/3 Swap USDC Fee ATA already exists (${usdcAtaStr})`);
    }
  } finally {
    await client.unsubscribe().catch(() => {});
  }

  const walletStr = ownerPubkey.toBase58();
  console.log('\nAdd these variables to your local .env AND Cloudflare Pages Environment Variables:');
  console.log(`  VITE_MAINNET_ENGINE=drift-perps`);
  console.log(`  VITE_BITMAE_BUILDER_WALLET=${walletStr}`);
  console.log(`  VITE_BITMAE_BUILDER_FEE_TENTH_BPS=50`);
  console.log(`  BITMAE_SWAP_FEE_WALLET=${walletStr}`);
  console.log(`  BITMAE_SWAP_FEE_BPS=20\n`);
}

async function runClaim(connection, kp, rawAmount) {
  const ownerPubkey = kp.publicKey;
  const sdkConfig = initialize({ env: 'mainnet-beta' });
  const programId = new PublicKey(sdkConfig.DRIFT_PROGRAM_ID);
  const userPda = await getUserAccountPublicKey(programId, ownerPubkey, 0);
  const userInfo = await connection.getAccountInfo(userPda);
  if (!userInfo) {
    throw new Error('Builder subaccount 0 is not initialized yet. Run --init first.');
  }

  const { client } = await createMinimalClient(connection, ownerPubkey, createKeypairWallet(kp), true);
  try {
    const user = client.getUser(0);
    await user.fetchAccounts();
    const available = convertToNumber(user.getTokenAmount(0), new BN(1_000_000));
    if (available <= 0) {
      console.log('No claimable USDC fees yet (balance = 0.000000 USDC).');
      return;
    }

    const reqAmt = !rawAmount || String(rawAmount).toLowerCase() === 'all'
      ? available
      : Math.min(available, Number(rawAmount));
    if (!Number.isFinite(reqAmt) || reqAmt <= 0) {
      throw new Error(`Invalid claim amount: ${rawAmount}`);
    }

    const withdrawBn = new BN(Math.floor(reqAmt * 1_000_000));
    const usdcAta = await client.getAssociatedTokenAccount(0, true);
    const sig = await client.withdraw(withdrawBn, 0, usdcAta, true, 0);
    console.log(`Claimed ${(withdrawBn.toNumber() / 1_000_000).toFixed(6)} USDC to ${usdcAta.toBase58()}`);
    console.log(`Solscan: https://solscan.io/tx/${sig}`);
  } finally {
    await client.unsubscribe().catch(() => {});
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (
    parsed.flags.has('help') ||
    parsed.flags.has('h') ||
    (!parsed.flags.has('status') && !parsed.flags.has('init') && !parsed.flags.has('claim'))
  ) {
    printHelp();
    return;
  }

  const rpcUrl = resolveRpcUrl(parsed.values.rpc);
  const connection = new Connection(rpcUrl, 'confirmed');

  if (parsed.flags.has('status')) {
    let walletStr =
      parsed.values.wallet ||
      process.env.VITE_BITMAE_BUILDER_WALLET ||
      process.env.BITMAE_SWAP_FEE_WALLET ||
      '';
    if (!walletStr) {
      const kp = loadKeypair(parsed.values.keypair);
      walletStr = kp.publicKey.toBase58();
    }
    await runStatus(connection, walletStr);
    return;
  }

  const kp = loadKeypair(parsed.values.keypair);
  if (parsed.flags.has('init')) {
    await runInit(connection, kp);
    return;
  }
  if (parsed.flags.has('claim')) {
    await runClaim(connection, kp, parsed.values.amount || 'all');
  }
}

main().catch((err) => {
  console.error(`Error: ${err?.message || err}`);
  process.exit(1);
});
