#!/usr/bin/env node
/**
 * Initializes all 10 Bitmae isolated MarketSlab PDAs + vault ATAs + MatcherState PDAs.
 *
 * Usage:
 *   node scripts/init-slabs.mjs           -> Dry-run preview (derives all PDAs & prints instruction counts)
 *   node scripts/init-slabs.mjs --send    -> Broadcasts initialization bundles to the active cluster (default devnet)
 */

import './load-env.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BITMAE_MARKETS,
  BitmaeTransport,
  address,
  compileTransaction,
  createKeyPairSignerFromBytes,
  deriveMarketSlabPda,
  deriveMatcherStatePda,
  getBase64EncodedWireTransaction,
  getSolscanTxUrl,
  isLiveDeployedProgram,
  signTransaction
} from '../packages/bitmae-sdk/src/index.js';

const args = process.argv.slice(2);
const sendFlag = args.includes('--send');
const keypairArg = args.find((a) => a.startsWith('--keypair='))?.split('=')[1];
const marketFilter = args.find((a) => a.startsWith('--market='))?.split('=')[1]?.toUpperCase();

const cluster = process.env.BITMAE_CLUSTER || process.env.VITE_SOLANA_CLUSTER || 'devnet';
const coreProgramId = process.env.BITMAE_PROGRAM_ID || process.env.VITE_BITMAE_PROGRAM_ID || '';
const matcherProgramId = process.env.BITMAE_MATCHER_PROGRAM_ID || process.env.VITE_BITMAE_MATCHER_PROGRAM_ID || '';

const transport = new BitmaeTransport(cluster, {
  bitmaeCoreProgramId: coreProgramId,
  bitmaeMatcherProgramId: matcherProgramId,
  heliusApiKey: process.env.VITE_HELIUS_API_KEY || '',
  heliusRpcUrl: process.env.VITE_HELIUS_RPC_URL || '',
  heliusSenderUrl: process.env.VITE_HELIUS_SENDER_URL || '',
  orbitflareRpcUrl: process.env.VITE_ORBITFLARE_RPC_URL || '',
  orbitflareWsUrl: process.env.VITE_ORBITFLARE_WS_URL || '',
  orbitflareApiKey: process.env.VITE_ORBITFLARE_API_KEY || process.env.ORBITFLARE_API_KEY || '',
  orbitflareDevnetRpcUrl: process.env.VITE_ORBITFLARE_DEVNET_RPC_URL || '',
  orbitflareCluster: process.env.VITE_ORBITFLARE_CLUSTER || (cluster === 'devnet' ? 'mainnet-beta' : '')
});

async function loadAuthoritySigner() {
  const inlineRaw = String(process.env.BITMAE_AUTHORITY_KEYPAIR || '').trim();
  if (inlineRaw) {
    const parsed = JSON.parse(inlineRaw);
    return createKeyPairSignerFromBytes(new Uint8Array(parsed));
  }
  const kpPath =
    keypairArg ||
    process.env.SOLANA_KEYPAIR_PATH ||
    path.join(os.homedir(), '.config', 'solana', 'id.json');
  if (!fs.existsSync(kpPath)) {
    throw new Error(
      `Authority keypair not found at ${kpPath}. Pass --keypair=<path> or set BITMAE_AUTHORITY_KEYPAIR.`
    );
  }
  const raw = JSON.parse(fs.readFileSync(kpPath, 'utf8'));
  return createKeyPairSignerFromBytes(new Uint8Array(raw));
}

async function confirmSignature(sig, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await transport.writeRpc.getSignatureStatuses([sig]).send();
    const row = st?.value?.[0];
    if (row) {
      if (row.err) throw new Error(`Tx failed on-chain: ${JSON.stringify(row.err)}`);
      if (row.confirmationStatus === 'confirmed' || row.confirmationStatus === 'finalized') {
        return row.confirmationStatus;
      }
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return 'sent';
}

const signer = sendFlag ? await loadAuthoritySigner() : null;
const authority = signer?.address || process.env.BITMAE_AUTHORITY_PUBKEY || '11111111111111111111111111111111';
const coreLive = isLiveDeployedProgram(transport.config.bitmaeCoreProgramId);

console.log(`Bitmae Isolated Slab & Prop-AMM Registry — Cluster: ${transport.config.label}`);
console.log(`Core Program   : ${transport.config.bitmaeCoreProgramId} (${coreLive ? 'LIVE' : 'DRY-RUN PLACEHOLDER'})`);
console.log(`Matcher Program: ${transport.config.bitmaeMatcherProgramId}`);
console.log(`Write Lane     : ${transport.config.writeProvider}`);
if (signer) console.log(`Authority      : ${signer.address}`);
console.log('');

if (sendFlag && !coreLive) {
  console.error('Refusing --send: VITE_BITMAE_PROGRAM_ID / BITMAE_PROGRAM_ID is still the placeholder.');
  console.error('Deploy programs first (`bash scripts/deploy-devnet.sh` inside WSL), paste both Program IDs into .env, then re-run.');
  process.exit(1);
}

const targetMarkets = marketFilter
  ? BITMAE_MARKETS.filter((m) => m.id === marketFilter || String(m.marketId) === marketFilter)
  : BITMAE_MARKETS;

for (const market of targetMarkets) {
  const [slabPda, slabBump] = await deriveMarketSlabPda(transport.config.bitmaeCoreProgramId, market.marketId);
  const [matcherPda] = await deriveMatcherStatePda(transport.config.bitmaeMatcherProgramId, slabPda);
  const ixs = await transport.buildInitializeMarketAndMatcherBundleIxs({
    authority,
    market,
    matcherStateAddress: matcherPda
  });

  if (!sendFlag) {
    console.log(
      `#${String(market.marketId).padStart(2, '0')} ${market.pair.padEnd(13)} | kind=${market.marketKind === 1 ? 'Bounded[0-1]' : 'Continuous  '} | slab=${slabPda} (bump=${slabBump}) | matcher=${matcherPda} | bundle=${ixs.length} ixs (slab=399B, matcher=48B)`
    );
    continue;
  }

  const accInfo = await transport.writeRpc
    .getMultipleAccounts([address(slabPda), address(matcherPda)], { encoding: 'base64', commitment: 'confirmed' })
    .send();
  const slabExists = Boolean(accInfo?.value?.[0]?.data?.[0]);
  const matcherExists = Boolean(accInfo?.value?.[1]?.data?.[0]);

  if (slabExists && matcherExists) {
    console.log(`#${String(market.marketId).padStart(2, '0')} ${market.pair.padEnd(13)} | SKIP (Slab + Matcher already initialized on ${transport.config.id})`);
    continue;
  }

  const toSend = slabExists ? [ixs[4]] : matcherExists ? ixs.slice(0, 4) : ixs;
  const fee = await transport.getPriorityFeeEstimate([slabPda, matcherPda], 'Medium');
  const msg = await transport.buildTransactionMessage({
    feePayer: signer.address,
    instructions: toSend,
    computeUnitLimit: slabExists ? 30_000 : 120_000,
    microLamports: fee.microLamports
  });
  const compiled = compileTransaction(msg);
  const signed = await signTransaction([signer.keyPair], compiled);
  const sent = await transport.sendSignedTransactionBase64(getBase64EncodedWireTransaction(signed));
  const confStatus = await confirmSignature(sent.signature);
  console.log(
    `#${String(market.marketId).padStart(2, '0')} ${market.pair.padEnd(13)} | INITIALIZED (${toSend.length} ixs, ${confStatus}, ${sent.latencyMs}ms) | ${getSolscanTxUrl(sent.signature, transport.config.id)}`
  );
}
