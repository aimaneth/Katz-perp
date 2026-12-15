#!/usr/bin/env node
/**
 * Autonomous Bitmae Keeper Bot (`SettleMakerFills` + Permissionless `Liquidate`)
 *
 * - Scans initialized `MarketSlab` PDAs (`pendingFills`) for unsettled maker trades and dispatches `SettleMakerFills` (ix #13).
 * - Scans active `MarginAccount` PDAs (`equity < MMR`) across ALL cross-market slabs and dispatches partial `Liquidate` (ix #8).
 * - Supports `--once`, `--dry-run`, `--cluster=devnet|mainnet-beta`, and `--interval-ms=4000`.
 */

import './load-env.mjs';
import {
  BITMAE_MARKETS,
  BitmaeTransport,
  compileTransaction,
  computeMarginHealth,
  computePositionPnl,
  createKeyPairSignerFromBytes,
  evaluateCollateral,
  getBase64EncodedWireTransaction,
  isLiveDeployedProgram,
  signTransaction
} from '../packages/bitmae-sdk/src/index.js';

const args = process.argv.slice(2);
const runOnce = args.includes('--once');
const dryRunFlag = args.includes('--dry-run');
const clusterArg =
  args.find((a) => a.startsWith('--cluster='))?.split('=')[1] ||
  process.env.BITMAE_CLUSTER ||
  process.env.VITE_SOLANA_CLUSTER ||
  'devnet';
const intervalMs = Math.max(
  1000,
  Number(args.find((a) => a.startsWith('--interval-ms='))?.split('=')[1] || 4000)
);

const transport = new BitmaeTransport(clusterArg, {
  bitmaeCoreProgramId: process.env.BITMAE_PROGRAM_ID || process.env.VITE_BITMAE_PROGRAM_ID || '',
  bitmaeMatcherProgramId: process.env.BITMAE_MATCHER_PROGRAM_ID || process.env.VITE_BITMAE_MATCHER_PROGRAM_ID || '',
  heliusApiKey: process.env.VITE_HELIUS_API_KEY || '',
  heliusRpcUrl: process.env.VITE_HELIUS_RPC_URL || '',
  orbitflareRpcUrl: process.env.VITE_ORBITFLARE_RPC_URL || '',
  orbitflareApiKey: process.env.VITE_ORBITFLARE_API_KEY || process.env.ORBITFLARE_API_KEY || '',
  orbitflareCluster: process.env.VITE_ORBITFLARE_CLUSTER || (clusterArg === 'devnet' ? 'mainnet-beta' : '')
});

async function loadKeeperSigner() {
  const rawKey = String(process.env.BITMAE_KEEPER_KEYPAIR || '').trim();
  if (!rawKey) return null;
  try {
    const parsed = JSON.parse(rawKey);
    if (Array.isArray(parsed) && parsed.length === 64) {
      return await createKeyPairSignerFromBytes(new Uint8Array(parsed));
    }
  } catch {
    // ignore invalid keeper secret
  }
  return null;
}

async function runDrySimulation(keeperPubkey) {
  // Deterministic local audit verifying exact instruction builders for SettleMakerFills & Liquidate
  const simulatedMaker = '7xK9demoMaker1111111111111111111111111111111';
  const simulatedTarget = '4yT2demoTarget111111111111111111111111111111';

  const settleIx = await transport.buildSettleMakerFillsIx({
    makerOwner: simulatedMaker,
    marketId: 0
  });

  // Simulated cross-market margin evaluation across SOL-PERP (mId 0) + BTC-PERP (mId 1)
  const col = evaluateCollateral({ usdc: 42, sol: 0.4, jitosol: 0 }, { solPrice: 145, jitosolPrice: 158 });
  const solPosPnl = computePositionPnl(10, 181, 145); // -$360 drawdown on 10 SOL long
  const mmrUsd = 10 * 145 * 0.01;
  const health = computeMarginHealth({
    weightedUsd: col.weightedUsd,
    unrealizedPnl: solPosPnl,
    totalMmrUsd: mmrUsd
  });

  const slabAddrs = [];
  for (const m of BITMAE_MARKETS.slice(0, 2)) {
    const s = await transport.buildSettleMakerFillsIx({ makerOwner: simulatedTarget, marketId: m.marketId });
    slabAddrs.push(s.accounts[0].address);
  }

  const liqIx = await transport.buildLiquidateIx({
    targetOwner: simulatedTarget,
    keeperOwner: keeperPubkey,
    marketId: 0,
    extraSlabAddresses: [slabAddrs[1]]
  });

  console.log(
    `[bitmae-keeper] DRY-RUN tick OK | cluster=${transport.config.id} | settleMakerIx=${settleIx.data.length}B (${settleIx.accounts.length} accs) | liquidateIx=${liqIx.data.length}B (${liqIx.accounts.length} accs, equity=$${health.equityUsd.toFixed(2)}, liquidatable=${health.isLiquidatable})`
  );
}

async function executeKeeperTick(keeperSigner) {
  const liveDeployed = isLiveDeployedProgram(transport.config.bitmaeCoreProgramId);
  const keeperPubkey = keeperSigner?.address || process.env.BITMAE_KEEPER_PUBKEY || '11111111111111111111111111111111';

  if (dryRunFlag || !liveDeployed) {
    await runDrySimulation(keeperPubkey);
    return;
  }

  const slabs = await transport.fetchAllMarketSlabs(BITMAE_MARKETS);
  const slabById = new Map(slabs.map((s) => [s.market.marketId, s]));
  const margins = await transport.fetchProgramMarginAccounts();

  const solPx = slabById.get(0)?.slab.markPrice || 185;
  const jitoPx = solPx * 1.08;
  const pendingIxs = [];

  // 1. Settle resting maker fills (`SettleMakerFills`, ix #13)
  for (const entry of slabs) {
    const seenMakers = new Set();
    for (const fill of entry.slab.pendingFills) {
      if (seenMakers.has(fill.maker)) continue;
      seenMakers.add(fill.maker);
      const ix = await transport.buildSettleMakerFillsIx({
        makerOwner: fill.maker,
        marketId: entry.market.marketId
      });
      pendingIxs.push({ kind: 'SettleMakerFills', label: `${entry.market.pair}:${fill.maker.slice(0, 6)}`, ix, cu: 14_000 });
    }
  }

  // 2. Check every active MarginAccount for liquidation eligibility across all markets
  for (const acc of margins) {
    const m = acc.margin;
    if (!m.positions || m.positions.length === 0) continue;

    const col = evaluateCollateral(
      { usdc: m.usdcBalance, sol: m.solBalance, jitosol: m.jitosolBalance },
      { solPrice: solPx, jitosolPrice: jitoPx }
    );
    let totalUnrealized = 0;
    let totalMmr = 0;
    let worstPos = null;
    const otherSlabs = [];

    for (const pos of m.positions) {
      const sEntry = slabById.get(pos.marketId);
      if (!sEntry) continue;
      const mark = sEntry.slab.markPrice || pos.entryPrice;
      const pnl = computePositionPnl(pos.sizeSigned, pos.entryPrice, mark);
      const notional = Math.abs(pos.sizeSigned) * mark;
      const mmr = (notional * sEntry.slab.mmrBps) / 10_000;
      totalUnrealized += pnl;
      totalMmr += mmr;
      if (!worstPos) worstPos = sEntry;
      else otherSlabs.push(sEntry.address);
    }

    if (!worstPos) continue;
    const health = computeMarginHealth({
      weightedUsd: col.weightedUsd,
      warmingPnlUsd: m.warmingPnlUsd,
      haircutRatio: worstPos.slab.haircutRatio,
      unrealizedPnl: totalUnrealized,
      totalMmrUsd: totalMmr
    });

    if (health.isLiquidatable) {
      const ix = await transport.buildLiquidateIx({
        targetOwner: m.owner,
        keeperOwner: keeperPubkey,
        marketId: worstPos.market.marketId,
        extraSlabAddresses: otherSlabs
      });
      pendingIxs.push({ kind: 'Liquidate', label: `${worstPos.market.pair}:${m.owner.slice(0, 6)}`, ix, cu: 28_000 });
    }
  }

  console.log(
    `[bitmae-keeper] Scanned ${slabs.length} slabs, ${margins.length} margin accounts -> ${pendingIxs.length} actionable instructions`
  );

  for (const job of pendingIxs) {
    if (!keeperSigner) {
      console.log(`[bitmae-keeper] Prepared ${job.kind} (${job.label}) — set BITMAE_KEEPER_KEYPAIR to auto-submit`);
      continue;
    }
    const fee = await transport.getPriorityFeeEstimate(
      job.ix.accounts.map((a) => a.address),
      'High'
    );
    const msg = await transport.buildTransactionMessage({
      feePayer: keeperSigner.address,
      instructions: [job.ix],
      computeUnitLimit: job.cu,
      microLamports: fee.microLamports
    });
    const compiled = compileTransaction(msg);
    const signed = await signTransaction([keeperSigner.keyPair], compiled);
    const sent = await transport.sendSignedTransactionBase64(getBase64EncodedWireTransaction(signed));
    console.log(`[bitmae-keeper] Confirmed ${job.kind} (${job.label}) | sig=${sent.signature} | ${sent.latencyMs}ms`);
  }
}

const signer = await loadKeeperSigner();
await executeKeeperTick(signer);

if (!runOnce) {
  setInterval(() => {
    executeKeeperTick(signer).catch((err) => console.error('[bitmae-keeper] tick error:', err?.message || err));
  }, intervalMs);
}
