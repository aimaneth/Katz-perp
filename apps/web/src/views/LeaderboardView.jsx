import React, { useCallback, useEffect, useState } from 'react';
import { useBitmae } from '../context/BitmaeContext';
import { fetchLeaderboardData } from '../lib/platformApi';
import { formatCompactUsd, formatPercent, formatSignedUsd, truncatePubkey } from '../lib/format';
import { Award, ChevronDown, RefreshCw, ShieldCheck, Trophy } from 'lucide-react';
import { handleHoloPointerMove } from '../components/landing/HoloVisuals';

const WINDOWS = [
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: 'all', label: 'All Time' }
];

const SORTS = [
  { id: 'points', label: 'Season Points' },
  { id: 'pnl', label: 'PnL ($)' },
  { id: 'roi', label: 'ROI (%)' },
  { id: 'volume', label: 'Volume' }
];

export const LeaderboardView = () => {
  const {
    wallet,
    setIsConnectModalOpen,
    platformConfig,
    syncTraderLeaderboardStats,
    pushToast
  } = useBitmae();

  const [windowKey, setWindowKey] = useState('7d');
  const [sortKey, setSortKey] = useState('points');
  const [search, setSearch] = useState('');
  const [handleInput, setHandleInput] = useState('');
  const [showTiers, setShowTiers] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [board, setBoard] = useState({
    seasonName: platformConfig.seasonName || 'Season 1',
    traders: [],
    me: null,
    totalTraders: 0,
    storageMode: 'memory'
  });

  const loadBoard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchLeaderboardData({
        window: windowKey,
        sort: sortKey,
        wallet: wallet.isConnected ? wallet.address : '',
        limit: 50
      });
      setBoard(res);
    } catch {
      // keep existing state on transient timeout
    } finally {
      setLoading(false);
    }
  }, [windowKey, sortKey, wallet.isConnected, wallet.address]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  const handleSync = async () => {
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    setSyncing(true);
    try {
      await syncTraderLeaderboardStats(handleInput.trim());
      await loadBoard();
      pushToast('Leaderboard Synced', 'Your live volume, PnL, tier, and points are updated.', 'success');
    } finally {
      setSyncing(false);
    }
  };

  const q = search.trim().toLowerCase();
  const visibleTraders = board.traders.filter(
    (t) =>
      !q ||
      t.wallet.toLowerCase().includes(q) ||
      (t.handle && t.handle.toLowerCase().includes(q)) ||
      (t.tierName && t.tierName.toLowerCase().includes(q))
  );

  const feeTiers = platformConfig.feeTiers || [];
  const profile = platformConfig.userFeeProfile;
  const activeVol30 = Number(profile?.volume30d ?? board.me?.volume30d ?? 0);
  const nextTier = profile?.nextTier;
  const progressPct = nextTier?.minVolumeUsd
    ? Math.min(100, Math.round((activeVol30 / nextTier.minVolumeUsd) * 100))
    : 100;

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none pb-20 sm:pb-6">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Top Hero & Sync Control */}
        <div
          onPointerMove={handleHoloPointerMove}
          className="bitmae-card bitmae-dither-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-400" />
              <h1 className="text-lg font-extrabold text-white tracking-tight">
                {board.seasonName || 'Season 1'} Leaderboard &amp; VIP Tiers
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-semibold text-zinc-400">
                {board.totalTraders} Traders
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Earn Season Points from verified Mainnet volume, profitable trades, and referrals while climbing VIP fee discount tiers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder="Optional trader alias..."
              maxLength={24}
              className="bitmae-input px-3 py-2 rounded-xl text-white placeholder-zinc-500 w-44"
            />
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing}
              className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{wallet.isConnected ? (syncing ? 'Syncing...' : 'Sync My Stats') : 'Connect to Rank'}</span>
            </button>
          </div>
        </div>

        {/* My Rank & VIP Tier Progress Card */}
        <div
          onPointerMove={handleHoloPointerMove}
          className="bitmae-card bitmae-dither-card rounded-2xl p-4 space-y-3 text-xs tabular-nums"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5" />
                <span>{profile?.tier || board.me?.tierName || 'Bronze'} VIP</span>
              </div>
              {board.me && (
                <span className="text-zinc-300 font-semibold">
                  Your Rank: <strong className="text-white">#{board.me.rank}</strong>
                </span>
              )}
              <span className="text-zinc-400">
                Points: <strong className="text-white">{Number(board.me?.points || profile?.points || 0).toLocaleString()}</strong>
              </span>
              <span className="text-zinc-400">
                30d Vol: <strong className="text-zinc-200">{formatCompactUsd(activeVol30)}</strong>
              </span>
              {profile && (
                <span className="text-emerald-400 font-semibold">
                  Effective Fees: {profile.effectiveBuilderFeeBps} bps Perp · {profile.effectiveSwapFeeBps} bps Swap
                  {profile.hasReferrer ? ` (${profile.inviteeDiscountPct}% Ref Off)` : ''}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowTiers((v) => !v)}
              className="flex items-center gap-1 text-zinc-300 hover:text-white font-semibold cursor-pointer self-start sm:self-auto"
            >
              <span>VIP Fee Schedule</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showTiers ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {nextTier && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-400">
                <span>Progress to {nextTier.name} VIP ({formatCompactUsd(nextTier.minVolumeUsd)} 30d vol)</span>
                <span>{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                <div className="h-full bg-emerald-400 rounded-full transition-all" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          )}

          {showTiers && (
            <div className="pt-2 border-t border-white/[0.06] overflow-x-auto thin-scrollbar">
              <table className="w-full text-left text-[11px]">
                <thead>
                  <tr className="text-zinc-500">
                    <th className="py-1.5 px-2">Tier</th>
                    <th className="py-1.5 px-2">30d Volume Req.</th>
                    <th className="py-1.5 px-2">Builder Routing Fee</th>
                    <th className="py-1.5 px-2">Swap Fee</th>
                    <th className="py-1.5 px-2 text-right">Points Multiplier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {feeTiers.map((t) => {
                    const isMine = (profile?.tier || 'Bronze') === t.name;
                    return (
                      <tr key={t.name} className={isMine ? 'bg-white/[0.04]' : ''}>
                        <td className="py-1.5 px-2 font-bold text-white">
                          {t.name} {isMine && <span className="ml-1 text-[10px] text-emerald-400">(Active)</span>}
                        </td>
                        <td className="py-1.5 px-2 text-zinc-300">{t.minVolumeUsd === 0 ? '$0' : formatCompactUsd(t.minVolumeUsd)}</td>
                        <td className="py-1.5 px-2 text-zinc-200">{t.builderFeeBps} bps</td>
                        <td className="py-1.5 px-2 text-zinc-200">{t.swapFeeBps} bps</td>
                        <td className="py-1.5 px-2 text-right font-semibold text-amber-300">{t.pointsMultiplier}x</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Top 3 Podium */}
        {visibleTraders.length >= 1 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
            {visibleTraders.slice(0, 3).map((t, idx) => (
              <div key={t.wallet} className="bitmae-card rounded-2xl p-4 space-y-2 border border-white/[0.07]">
                <div className="flex items-center justify-between">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    idx === 0
                      ? 'bg-amber-400/20 text-amber-300'
                      : idx === 1
                        ? 'bg-zinc-300/20 text-zinc-200'
                        : 'bg-orange-400/20 text-orange-300'
                  }`}>
                    #{t.rank}
                  </span>
                  <span className="text-[10px] font-semibold text-zinc-400">{t.tierName}</span>
                </div>
                <div className="font-bold text-sm text-white truncate">
                  {t.handle ? `${t.handle} · ${truncatePubkey(t.wallet)}` : truncatePubkey(t.wallet, 6, 6)}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                  <div>
                    <span className="block text-zinc-500 text-[10px]">Points</span>
                    <span className="font-bold text-amber-300">{t.points.toLocaleString()}</span>
                  </div>
                  <div>
                    <span className="block text-zinc-500 text-[10px]">PnL</span>
                    <span className={`font-bold ${t.windowPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {formatSignedUsd(t.windowPnl)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-zinc-500 text-[10px]">Volume</span>
                    <span className="font-semibold text-zinc-200">{formatCompactUsd(t.windowVolume)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Filter & Sort Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWindowKey(w.id)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  windowKey === w.id ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
                }`}
              >
                {w.label}
              </button>
            ))}
            <span className="text-zinc-700 mx-1">|</span>
            {SORTS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSortKey(s.id)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  sortKey === s.id ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter wallet or tier..."
            className="bitmae-input px-3 py-1.5 rounded-xl text-white placeholder-zinc-500 sm:w-52"
          />
        </div>

        {/* Rankings Table / Empty / Mobile Cards */}
        <div className="bitmae-card rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-zinc-500">Loading leaderboard rankings...</div>
          ) : visibleTraders.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <div className="text-xs font-semibold text-zinc-300">No ranked traders yet for this filter.</div>
              <p className="text-[11px] text-zinc-500">
                Connect your Solana wallet and tap <strong>Sync My Stats</strong> to claim your rank on the Season Leaderboard.
              </p>
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-white/[0.04] tabular-nums">
                {visibleTraders.map((t) => (
                  <div key={t.wallet} className="p-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-zinc-400">#{t.rank}</span>
                        <span className="font-bold text-white truncate">
                          {t.handle || truncatePubkey(t.wallet, 5, 5)}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">
                          {t.tierName}
                        </span>
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        Vol {formatCompactUsd(t.windowVolume)} · {t.tradesCount} fills · Win {t.winRate}%
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`font-bold ${t.windowPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {formatSignedUsd(t.windowPnl)}
                      </div>
                      <div className="text-[10px] text-amber-300 font-semibold">
                        {t.points.toLocaleString()} pts
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto thin-scrollbar">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="text-zinc-500 bg-white/[0.015] font-medium">
                      <th className="py-3 px-4">Rank</th>
                      <th className="py-3 px-4">Trader</th>
                      <th className="py-3 px-4">VIP Tier</th>
                      <th className="py-3 px-4">Volume</th>
                      <th className="py-3 px-4">PnL</th>
                      <th className="py-3 px-4">ROI %</th>
                      <th className="py-3 px-4">Win Rate</th>
                      <th className="py-3 px-4 text-right">Season Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {visibleTraders.map((t) => {
                      const isMe = wallet.isConnected && t.wallet === wallet.address;
                      return (
                        <tr key={t.wallet} className={isMe ? 'bg-white/[0.05]' : 'hover:bg-white/[0.02]'}>
                          <td className="py-3 px-4 font-extrabold text-zinc-300">#{t.rank}</td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-white flex items-center gap-1.5">
                              <span>{t.handle ? `${t.handle}` : truncatePubkey(t.wallet, 6, 6)}</span>
                              {isMe && <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />}
                            </div>
                            {t.handle && <div className="text-[10px] text-zinc-500">{truncatePubkey(t.wallet, 6, 6)}</div>}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[11px] font-semibold text-zinc-200">
                              {t.tierName}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-zinc-200">{formatCompactUsd(t.windowVolume)}</td>
                          <td className={`py-3 px-4 font-bold ${t.windowPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {formatSignedUsd(t.windowPnl)}
                          </td>
                          <td className={`py-3 px-4 font-semibold ${t.roiPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {formatPercent(t.roiPct)}
                          </td>
                          <td className="py-3 px-4 text-zinc-300">{t.winRate}% ({t.tradesCount})</td>
                          <td className="py-3 px-4 text-right font-extrabold text-amber-300">{t.points.toLocaleString()}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
