import React, { useState, useEffect, useMemo } from 'react';
import {
  MARKET_SLAB_SIZE,
  MARGIN_ACCOUNT_SIZE,
  SESSION_KEY_SIZE,
  MATCHER_STATE_SIZE,
  computeHaircutRatio,
  deriveMarketSlabPda,
  quotePropAmm
} from '@bitmae/sdk';
import { useBitmae } from '../context/BitmaeContext';
import { formatPairText, formatPrice, formatUsd, truncatePubkey } from '../lib/format';

export const SlabRiskView = () => {
  const { activeMarket, prices, clusterConfig, onChainSync, refreshOnChainState } = useBitmae();
  const [slabPda, setSlabPda] = useState('Deriving...');
  const [vaultShockPct, setVaultShockPct] = useState(0);
  const [simConfBps, setSimConfBps] = useState(5);
  const [simInvPct, setSimInvPct] = useState(25);

  useEffect(() => {
    let active = true;
    deriveMarketSlabPda(clusterConfig.bitmaeCoreProgramId, activeMarket?.marketId || 0)
      .then(([pda]) => {
        if (active) setSlabPda(pda);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [clusterConfig.bitmaeCoreProgramId, activeMarket?.marketId]);

  // Solvency & Haircut H Simulator
  const simPrincipal = 1_000_000;
  const simPositivePnl = 250_000;
  const simBaseVault = 1_300_000; // $50k surplus buffer above Principal + PnL
  const shockedVault = Math.max(850_000, Math.round(simBaseVault * (1 - vaultShockPct / 100)));
  const haircutH = computeHaircutRatio(shockedVault, simPrincipal, simPositivePnl);
  const residual = Math.max(0, shockedVault - simPrincipal);
  const effectiveWinnerPayout = simPositivePnl * haircutH;

  // Prop-AMM Skew + Confidence Curve Simulator
  const liveOracle = Number(
    prices[activeMarket?.id]?.oraclePrice || (activeMarket?.marketKind === 1 ? activeMarket.initialPrice : 0)
  );
  const oracle = liveOracle > 0 ? liveOracle : 100;
  const maxInv = activeMarket?.maxInventoryBase || 50_000;
  const simQuote = useMemo(() => {
    const confUsd = (oracle * simConfBps) / 10_000;
    const netInv = (maxInv * simInvPct) / 100;
    const ask = quotePropAmm({
      oraclePrice: oracle,
      oracleConf: confUsd,
      netInventoryBase: netInv,
      maxInventoryBase: maxInv,
      baseSpreadBps: activeMarket?.baseSpreadBps || 4,
      skewKBps: activeMarket?.skewKBps || 45,
      confMultBps: activeMarket?.confMultBps || 10_000,
      isBuy: true,
      sizeBase: 10
    });
    const bid = quotePropAmm({
      oraclePrice: oracle,
      oracleConf: confUsd,
      netInventoryBase: netInv,
      maxInventoryBase: maxInv,
      baseSpreadBps: activeMarket?.baseSpreadBps || 4,
      skewKBps: activeMarket?.skewKBps || 45,
      confMultBps: activeMarket?.confMultBps || 10_000,
      isBuy: false,
      sizeBase: 10
    });
    return { ask, bid };
  }, [oracle, maxInv, simConfBps, simInvPct, activeMarket]);

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Header Summary */}
        <div className="bitmae-card rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold text-white tracking-tight">
              Pinocchio Slab &amp; Formal Solvency Inspector
            </h1>
            <p className="text-xs text-zinc-400">
              Live architectural telemetry for {formatPairText(activeMarket)} · PDA{' '}
              <span className="text-zinc-200 font-semibold">{truncatePubkey(slabPda, 8, 6)}</span>
            </p>
          </div>
          <div className="grid grid-cols-3 gap-5 tabular-nums text-xs shrink-0">
            <div>
              <div className="text-zinc-500">PlaceOrder CU</div>
              <div className="text-sm font-bold text-white">~28,400 CU</div>
            </div>
            <div>
              <div className="text-zinc-500">Slab Account</div>
              <div className="text-sm font-bold text-white">{MARKET_SLAB_SIZE} Bytes</div>
            </div>
            <div>
              <div className="text-zinc-500">Formal Proofs</div>
              <div className="text-sm font-bold text-emerald-400">Kani + Proptest</div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Interactive Haircut Ratio H vs Abrupt ADL Simulator */}
          <div className="bitmae-card rounded-2xl p-5 space-y-4">
            <div className="space-y-1">
              <div className="text-sm font-bold text-white">Percolator Haircut Ratio H vs Legacy ADL</div>
              <p className="text-xs text-zinc-400">
                Simulate an extreme black-swan vault drawdown. Instead of forcibly closing hedged winners via ADL,
                Bitmae enforces strict conservation: H = min(1, (Vault − Principal) / TotalPositivePnL).
              </p>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between tabular-nums">
                <span className="text-zinc-400">Simulated Vault Drawdown Shock</span>
                <span className="font-bold text-white">{vaultShockPct}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="30"
                step="1"
                value={vaultShockPct}
                onChange={(e) => setVaultShockPct(Number(e.target.value))}
                className="w-full accent-zinc-200 cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 tabular-nums text-xs">
              <div className="bitmae-surface rounded-xl p-3 space-y-1">
                <div className="text-zinc-500">Shocked Vault / Principal</div>
                <div className="text-sm font-bold text-zinc-100">
                  {formatUsd(shockedVault, 0)} / {formatUsd(simPrincipal, 0)}
                </div>
              </div>
              <div className="bitmae-surface rounded-xl p-3 space-y-1">
                <div className="text-zinc-500">Residual for PnL Pool</div>
                <div className="text-sm font-bold text-zinc-100">{formatUsd(residual, 0)}</div>
              </div>
              <div className="bitmae-surface rounded-xl p-3 space-y-1">
                <div className="text-zinc-500">Haircut Ratio H</div>
                <div className={`text-base font-extrabold ${haircutH >= 0.999 ? 'text-emerald-400' : 'text-zinc-100'}`}>
                  {haircutH.toFixed(4)} ({(haircutH * 100).toFixed(1)}%)
                </div>
              </div>
              <div className="bitmae-surface rounded-xl p-3 space-y-1">
                <div className="text-zinc-500">Hedged Winners Forcibly Closed</div>
                <div className="text-base font-extrabold text-emerald-400">
                  0% <span className="text-[11px] font-medium text-zinc-400">({formatUsd(effectiveWinnerPayout, 0)} backed)</span>
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Prop-AMM Confidence Widening & Skew Simulator */}
          <div className="bitmae-card rounded-2xl p-5 space-y-4">
            <div className="space-y-1">
              <div className="text-sm font-bold text-white">Prop-AMM CPI Matcher (Skew + Pyth Confidence)</div>
              <p className="text-xs text-zinc-400">
                When Pyth confidence widens during volatility or LP inventory skews, quotes dynamically widen and shade to stop toxic latency arbitrage.
              </p>
            </div>

            <div className="space-y-3 text-xs tabular-nums">
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Pyth Oracle Confidence Width</span>
                  <span className="font-bold text-white">±{simConfBps} bps</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="80"
                  value={simConfBps}
                  onChange={(e) => setSimConfBps(Number(e.target.value))}
                  className="w-full accent-zinc-200 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-zinc-400">LP Inventory Utilization</span>
                  <span className="font-bold text-white">{simInvPct > 0 ? `+${simInvPct}%` : `${simInvPct}%`}</span>
                </div>
                <input
                  type="range"
                  min="-100"
                  max="100"
                  step="5"
                  value={simInvPct}
                  onChange={(e) => setSimInvPct(Number(e.target.value))}
                  className="w-full accent-zinc-200 cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 tabular-nums text-xs">
              <div className="bitmae-surface rounded-xl p-3">
                <div className="text-zinc-500">Prop-AMM Bid</div>
                <div className="text-sm font-bold text-emerald-400">
                  {liveOracle > 0 ? `$${formatPrice(simQuote.bid.execPrice)}` : '—'}
                </div>
              </div>
              <div className="bitmae-surface rounded-xl p-3">
                <div className="text-zinc-500">Oracle Mid</div>
                <div className="text-sm font-bold text-white">
                  {liveOracle > 0 ? `$${formatPrice(liveOracle)}` : '—'}
                </div>
              </div>
              <div className="bitmae-surface rounded-xl p-3">
                <div className="text-zinc-500">Prop-AMM Ask</div>
                <div className="text-sm font-bold text-rose-400">
                  {liveOracle > 0 ? `$${formatPrice(simQuote.ask.execPrice)}` : '—'}
                </div>
              </div>
            </div>
            <div className="flex justify-between text-[11px] text-zinc-400 tabular-nums px-1">
              <span>Effective Total Spread: <strong className="text-zinc-200">{simQuote.ask.totalSpreadBps.toFixed(1)} bps</strong></span>
              <span>Inventory Skew: <strong className="text-zinc-200">{simQuote.ask.skewBps.toFixed(2)} bps</strong></span>
            </div>
          </div>
        </div>

        {/* Zero-Copy POD Byte Layout & Formal Invariant Matrix */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs tabular-nums">
          <div className="bitmae-card rounded-2xl p-5 space-y-3">
            <div className="text-sm font-bold text-white">Zero-Copy #[repr(C)] Account Architecture</div>
            <table className="w-full text-left text-[11px]">
              <thead>
                <tr className="text-zinc-500">
                  <th className="py-1.5">Account Struct</th>
                  <th className="py-1.5">Magic</th>
                  <th className="py-1.5">Exact Size</th>
                  <th className="py-1.5 text-right">Alignment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] text-zinc-300">
                <tr>
                  <td className="py-2 font-semibold text-white">MarketSlab (32x32 Book + 32 Fills)</td>
                  <td className="py-2">BITMSLAB</td>
                  <td className="py-2">{MARKET_SLAB_SIZE} B</td>
                  <td className="py-2 text-right">8-byte BPF</td>
                </tr>
                <tr>
                  <td className="py-2 font-semibold text-white">MarginAccount (8 Slots + Nonce)</td>
                  <td className="py-2">BITMMARG</td>
                  <td className="py-2">{MARGIN_ACCOUNT_SIZE} B</td>
                  <td className="py-2 text-right">8-byte BPF</td>
                </tr>
                <tr>
                  <td className="py-2 font-semibold text-white">SessionKey (Zero-Withdraw)</td>
                  <td className="py-2">BITMSESS</td>
                  <td className="py-2">{SESSION_KEY_SIZE} B</td>
                  <td className="py-2 text-right">8-byte BPF</td>
                </tr>
                <tr>
                  <td className="py-2 font-semibold text-white">MatcherState (Prop-AMM)</td>
                  <td className="py-2">BITMMTCH</td>
                  <td className="py-2">{MATCHER_STATE_SIZE} B</td>
                  <td className="py-2 text-right">8-byte BPF</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="bitmae-card rounded-2xl p-5 space-y-3">
            <div className="text-sm font-bold text-white">Verified Security Hardening &amp; Formal Invariants</div>
            <div className="space-y-1.5 text-[11px] text-zinc-300">
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between">
                <span>Pyth PriceUpdateV2 owner, feed ID, Full verification, Clock &amp; 5% conf guard</span>
                <span className="text-emerald-400 font-semibold">Hardened</span>
              </div>
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between">
                <span>SIMD-0075 Secp256r1 offsets + BITM_SESSION_V1 nonce replay protection</span>
                <span className="text-emerald-400 font-semibold">Hardened</span>
              </div>
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between">
                <span>SPL / Token-2022 TransferChecked CPI + multi-collateral bad-debt waterfall</span>
                <span className="text-emerald-400 font-semibold">Hardened</span>
              </div>
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between">
                <span>Haircut Ratio H + 300-slot PnL warmup + cross-market margin evaluation</span>
                <span className="text-emerald-400 font-semibold">Verified</span>
              </div>
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between">
                <span>SessionKey can_withdraw == 0 + lifetime spend cap + Self-Trade Prevention</span>
                <span className="text-emerald-400 font-semibold">Verified</span>
              </div>
            </div>
          </div>
        </div>

        {/* Autonomous Keeper & On-Chain Hydration */}
        <div className="bitmae-card rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 text-xs tabular-nums">
          <div className="space-y-1">
            <div className="text-sm font-bold text-white">Autonomous Keeper &amp; On-Chain Hydration</div>
            <p className="text-zinc-400">
              Scans <code className="text-zinc-200">pending_fills</code> (ix #13 SettleMakerFills) and cross-market health (ix #8 Liquidate · 50 bps bounty · 1.25x MMR target).
            </p>
            <div className="text-[11px] text-zinc-500">
              CLI: <code className="text-zinc-300">npm run keeper:dry</code> · Live loop: <code className="text-zinc-300">npm run keeper</code>
            </div>
          </div>
          <div className="flex items-center gap-5 shrink-0">
            <div>
              <div className="text-zinc-500">Sync Mode</div>
              <div className={`font-bold ${onChainSync?.synced ? 'text-emerald-400' : 'text-zinc-200'}`}>
                {onChainSync?.liveProgram ? (onChainSync?.synced ? 'Live RPC Hydrated' : 'Live Connecting') : 'Local Dry-Run'}
              </div>
            </div>
            <div>
              <div className="text-zinc-500">Slabs Loaded</div>
              <div className="font-bold text-white">{onChainSync?.onChainSlabsLoaded || 0} / 10</div>
            </div>
            <div>
              <div className="text-zinc-500">Pending Fills</div>
              <div className="font-bold text-white">{onChainSync?.pendingMakerFills || 0}</div>
            </div>
            <button
              type="button"
              onClick={refreshOnChainState}
              className="px-3 py-2 rounded-xl bitmae-surface text-zinc-200 hover:text-white font-semibold cursor-pointer"
            >
              Sync RPC
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
