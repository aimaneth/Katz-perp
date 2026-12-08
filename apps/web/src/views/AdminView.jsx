import React, { useCallback, useEffect, useState } from 'react';
import { useKatz } from '../context/KatzContext';
import { fetchAdminOverviewData, saveAdminConfigSigned } from '../lib/platformApi';
import { formatCompactUsd } from '../lib/format';
import { formatUserError } from '../lib/errors';
import { Database, Lock, Save, Settings } from 'lucide-react';

export const AdminView = () => {
  const {
    wallet,
    setIsConnectModalOpen,
    platformConfig,
    refreshPlatformConfig,
    pushToast
  } = useKatz();

  const [overview, setOverview] = useState(null);
  const [builderCode, setBuilderCode] = useState(platformConfig.builderCode || '');
  const [baseBuilderFeeBps, setBaseBuilderFeeBps] = useState(String(platformConfig.baseBuilderFeeBps ?? 5));
  const [swapFeeWallet, setSwapFeeWallet] = useState(platformConfig.swapFeeWallet || '');
  const [swapFeeBps, setSwapFeeBps] = useState(String(platformConfig.swapFeeBps ?? 20));
  const [inviteeDiscountPct, setInviteeDiscountPct] = useState(String(platformConfig.referralInviteeDiscountPct ?? 10));
  const [kickbackPct, setKickbackPct] = useState(String(platformConfig.referralKickbackPct ?? 20));
  const [seasonName, setSeasonName] = useState(platformConfig.seasonName || 'Season 1');
  const [announcement, setAnnouncement] = useState(platformConfig.announcement || '');
  const [feeTiers, setFeeTiers] = useState(platformConfig.feeTiers || []);
  const [saving, setSaving] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!wallet.isConnected || !platformConfig.isAdmin) return;
    try {
      const res = await fetchAdminOverviewData(wallet.address);
      setOverview(res);
      const c = res.config;
      if (c) {
        setBuilderCode(c.builderCode || '');
        setBaseBuilderFeeBps(String(c.baseBuilderFeeBps ?? 5));
        setSwapFeeWallet(c.swapFeeWallet || '');
        setSwapFeeBps(String(c.swapFeeBps ?? 20));
        setInviteeDiscountPct(String(c.referralInviteeDiscountPct ?? 10));
        setKickbackPct(String(c.referralKickbackPct ?? 20));
        setSeasonName(c.seasonName || 'Season 1');
        setAnnouncement(c.announcement || '');
        setFeeTiers(c.feeTiers || []);
      }
    } catch {}
  }, [wallet.isConnected, wallet.address, platformConfig.isAdmin]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const updateTierField = (idx, field, val) => {
    setFeeTiers((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row))
    );
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await saveAdminConfigSigned({
        wallet,
        payload: {
          builderCode: builderCode.trim(),
          baseBuilderFeeBps: Number(baseBuilderFeeBps),
          swapFeeWallet: swapFeeWallet.trim(),
          swapFeeBps: Number(swapFeeBps),
          referralInviteeDiscountPct: Number(inviteeDiscountPct),
          referralKickbackPct: Number(kickbackPct),
          seasonName: seasonName.trim() || 'Season 1',
          announcement: announcement.trim(),
          feeTiers: feeTiers.map((t, i) => ({
            name: String(t.name || `Tier ${i + 1}`).trim(),
            minVolumeUsd: i === 0 ? 0 : Number(t.minVolumeUsd || 0),
            builderFeeBps: Number(t.builderFeeBps || 0),
            swapFeeBps: Number(t.swapFeeBps || 0),
            pointsMultiplier: Number(t.pointsMultiplier || 1)
          }))
        }
      });
      await refreshPlatformConfig();
      await loadOverview();
      pushToast(
        'Platform Fees Updated',
        `Active swap fee: ${res.config?.swapFeeBps ?? swapFeeBps} bps (${res.config?.storageMode || 'live'})`,
        'success'
      );
    } catch (err) {
      pushToast('Admin Save Failed', formatUserError(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!wallet.isConnected) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 bg-[#07080b]">
        <div className="katz-card rounded-2xl p-6 max-w-md w-full text-center space-y-3 text-xs">
          <Lock className="w-7 h-7 text-zinc-400 mx-auto" />
          <div className="text-sm font-extrabold text-white">Admin Control Center</div>
          <p className="text-zinc-400">
            Connect an allowlisted admin Solana wallet to configure live platform fees, swap treasury, referral splits, and VIP tiers.
          </p>
          <button
            type="button"
            onClick={() => setIsConnectModalOpen(true)}
            className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer"
          >
            Connect Admin Wallet
          </button>
        </div>
      </div>
    );
  }

  if (!platformConfig.isAdmin) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 bg-[#07080b]">
        <div className="katz-card rounded-2xl p-6 max-w-md w-full text-center space-y-3 text-xs">
          <Lock className="w-7 h-7 text-rose-400 mx-auto" />
          <div className="text-sm font-extrabold text-white">Wallet Not Authorized</div>
          <p className="text-zinc-400 leading-relaxed">
            Connected wallet <code className="text-zinc-200">{wallet.address}</code> is not listed in{' '}
            <code className="text-zinc-200">KATZ_ADMIN_WALLETS</code>. Add your pubkey in Cloudflare Pages Variables &amp; Secrets or{' '}
            <code className="text-zinc-200">.env</code> to unlock live fee governance.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none pb-20 sm:pb-6">
      <form onSubmit={handleSave} className="max-w-5xl mx-auto space-y-4 text-xs">
        <div className="katz-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-emerald-400" />
              <h1 className="text-lg font-extrabold text-white">Platform Fee &amp; VIP Governance</h1>
            </div>
            <p className="text-zinc-400">
              Updates take effect immediately across collateral swaps, VIP discounts, referral rewards, and leaderboard seasons.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg katz-surface text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-emerald-400" />
              <span>{overview?.storageMode === 'd1' ? 'Cloudflare D1 Live' : 'Local Fallback Store'}</span>
            </span>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Sign in Wallet...' : 'Save Live Config'}</span>
            </button>
          </div>
        </div>

        {/* Live Telemetry Counters */}
        {overview?.stats && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
            <div className="katz-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Ranked Traders</div>
              <div className="text-xl font-extrabold text-white">{overview.stats.tradersCount}</div>
            </div>
            <div className="katz-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Attributed Volume</div>
              <div className="text-xl font-extrabold text-white">{formatCompactUsd(overview.stats.totalVolumeUsd)}</div>
            </div>
            <div className="katz-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Bound Referrals</div>
              <div className="text-xl font-extrabold text-white">{overview.stats.referralsCount}</div>
            </div>
            <div className="katz-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Feed Threads</div>
              <div className="text-xl font-extrabold text-white">{overview.stats.postsCount}</div>
            </div>
          </div>
        )}

        {/* Revenue & Referral Parameters */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="katz-card rounded-2xl p-5 space-y-3">
            <div className="text-sm font-bold text-white">Trading &amp; Swap Fee Revenue</div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-zinc-400">Builder Routing Code</label>
                <input
                  type="text"
                  value={builderCode}
                  onChange={(e) => setBuilderCode(e.target.value)}
                  placeholder="katz"
                  className="w-full katz-input px-3 py-2 rounded-xl text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-zinc-400">Base Builder Fee (bps, 0–10)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="10"
                  value={baseBuilderFeeBps}
                  onChange={(e) => setBaseBuilderFeeBps(e.target.value)}
                  className="w-full katz-input px-3 py-2 rounded-xl text-white tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-zinc-400">Swap Fee Treasury Wallet (Solana Mainnet)</label>
              <input
                type="text"
                value={swapFeeWallet}
                onChange={(e) => setSwapFeeWallet(e.target.value)}
                placeholder="Treasury Solana Pubkey..."
                className="w-full katz-input px-3 py-2 rounded-xl text-white tabular-nums"
              />
            </div>

            <div className="space-y-1">
              <label className="text-zinc-400">Base Swap Fee (bps, 0–200; 20 = 0.20%)</label>
              <input
                type="number"
                min="0"
                max="200"
                value={swapFeeBps}
                onChange={(e) => setSwapFeeBps(e.target.value)}
                className="w-full katz-input px-3 py-2 rounded-xl text-white tabular-nums"
              />
            </div>
          </div>

          <div className="katz-card rounded-2xl p-5 space-y-3">
            <div className="text-sm font-bold text-white">Referrals &amp; Global Terminal Banner</div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-zinc-400">Invitee Fee Discount (%, 0–50)</label>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="1"
                  value={inviteeDiscountPct}
                  onChange={(e) => setInviteeDiscountPct(e.target.value)}
                  className="w-full katz-input px-3 py-2 rounded-xl text-white tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-zinc-400">Referrer Kickback (%, 0–50)</label>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="1"
                  value={kickbackPct}
                  onChange={(e) => setKickbackPct(e.target.value)}
                  className="w-full katz-input px-3 py-2 rounded-xl text-white tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-zinc-400">Active Season Name</label>
              <input
                type="text"
                value={seasonName}
                onChange={(e) => setSeasonName(e.target.value)}
                maxLength={40}
                className="w-full katz-input px-3 py-2 rounded-xl text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-zinc-400">Global Top Banner (leave blank to hide)</label>
              <input
                type="text"
                value={announcement}
                onChange={(e) => setAnnouncement(e.target.value)}
                maxLength={180}
                placeholder="Season 1 trading rewards are live across 38 pairs!"
                className="w-full katz-input px-3 py-2 rounded-xl text-white"
              />
            </div>
          </div>
        </div>

        {/* Editable VIP Fee Tier Schedule */}
        <div className="katz-card rounded-2xl p-5 space-y-3">
          <div className="text-sm font-bold text-white">VIP Fee Tier Table</div>
          <div className="overflow-x-auto thin-scrollbar">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="text-zinc-500">
                  <th className="py-2 px-2">Tier Name</th>
                  <th className="py-2 px-2">Min 30d Volume ($)</th>
                  <th className="py-2 px-2">Builder Fee (bps)</th>
                  <th className="py-2 px-2">Swap Fee (bps)</th>
                  <th className="py-2 px-2">Points Mult</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {feeTiers.map((t, idx) => (
                  <tr key={idx}>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={t.name}
                        onChange={(e) => updateTierField(idx, 'name', e.target.value)}
                        className="katz-input px-2.5 py-1.5 rounded-lg text-white font-semibold w-28"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min="0"
                        disabled={idx === 0}
                        value={t.minVolumeUsd}
                        onChange={(e) => updateTierField(idx, 'minVolumeUsd', e.target.value)}
                        className="katz-input px-2.5 py-1.5 rounded-lg text-white w-32 disabled:opacity-50"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max="10"
                        value={t.builderFeeBps}
                        onChange={(e) => updateTierField(idx, 'builderFeeBps', e.target.value)}
                        className="katz-input px-2.5 py-1.5 rounded-lg text-white w-24"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min="0"
                        max="200"
                        value={t.swapFeeBps}
                        onChange={(e) => updateTierField(idx, 'swapFeeBps', e.target.value)}
                        className="katz-input px-2.5 py-1.5 rounded-lg text-white w-24"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.25"
                        min="0.5"
                        max="10"
                        value={t.pointsMultiplier}
                        onChange={(e) => updateTierField(idx, 'pointsMultiplier', e.target.value)}
                        className="katz-input px-2.5 py-1.5 rounded-lg text-white w-24"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </form>
    </div>
  );
};
