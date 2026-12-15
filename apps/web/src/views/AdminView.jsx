import React, { useCallback, useEffect, useState } from 'react';
import { useBitmae } from '../context/BitmaeContext';
import {
  adminManageInviteAccessSigned,
  adminUpdateAccountKycSigned,
  fetchAdminOverviewData,
  fetchAdminWaitlistData,
  saveAdminConfigSigned,
  saveCompliancePolicySigned
} from '../lib/platformApi';
import { formatCompactUsd } from '../lib/format';
import { formatUserError } from '../lib/errors';
import { Copy, Database, KeyRound, Lock, Mail, Plus, Save, Settings, ShieldCheck, Unlock, UserCheck, Users } from 'lucide-react';

export const AdminView = () => {
  const {
    wallet,
    setIsConnectModalOpen,
    platformConfig,
    refreshPlatformConfig,
    refreshAccessStatus,
    pushToast
  } = useBitmae();

  const [overview, setOverview] = useState(null);
  const [waitlistData, setWaitlistData] = useState(null);
  const [newInviteCode, setNewInviteCode] = useState('');
  const [newInviteTier, setNewInviteTier] = useState('GENESIS');
  const [newInviteMaxUses, setNewInviteMaxUses] = useState('5');
  const [newInviteNote, setNewInviteNote] = useState('');
  const [busyWaitlistAction, setBusyWaitlistAction] = useState('');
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

  // CeDeFi & Compliance Governance state
  const [policyMode, setPolicyMode] = useState(platformConfig?.compliancePolicy?.mode || 'defi_open');
  const [kycProvider, setKycProvider] = useState(platformConfig?.compliancePolicy?.kycProvider || 'none');
  const [sasIssuerPubkey, setSasIssuerPubkey] = useState(platformConfig?.compliancePolicy?.sasIssuerPubkey || '');
  const [blockedCountriesStr, setBlockedCountriesStr] = useState((platformConfig?.compliancePolicy?.blockedCountries || []).join(', '));
  const [policyProducts, setPolicyProducts] = useState(platformConfig?.compliancePolicy?.products || {});
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Admin Account Compliance Override state
  const [kycWallet, setKycWallet] = useState('');
  const [kycTier, setKycTier] = useState('1');
  const [kycStatus, setKycStatus] = useState('approved');
  const [kycOverrideProvider, setKycOverrideProvider] = useState('sas');
  const [kycOverrideCountry, setKycOverrideCountry] = useState('');
  const [kycOverridePda, setKycOverridePda] = useState('');
  const [savingKycOverride, setSavingKycOverride] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!wallet.isConnected || !platformConfig.isAdmin) return;
    try {
      const [res, wlRes] = await Promise.all([
        fetchAdminOverviewData(wallet.address),
        fetchAdminWaitlistData(wallet.address).catch(() => null)
      ]);
      setOverview(res);
      if (wlRes) setWaitlistData(wlRes);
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
      if (res.compliancePolicy) {
        setPolicyMode(res.compliancePolicy.mode || 'defi_open');
        setKycProvider(res.compliancePolicy.kycProvider || 'none');
        setSasIssuerPubkey(res.compliancePolicy.sasIssuerPubkey || '');
        setBlockedCountriesStr((res.compliancePolicy.blockedCountries || []).join(', '));
        setPolicyProducts(res.compliancePolicy.products || {});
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

  const runSignedWaitlistAction = async ({ action, payload, busyKey, okTitle, getOkMsg, errTitle = 'Action Failed' }) => {
    setBusyWaitlistAction(busyKey);
    try {
      const res = await adminManageInviteAccessSigned({ wallet, action, payload });
      await Promise.all([loadOverview(), refreshAccessStatus?.()]);
      pushToast(okTitle, typeof getOkMsg === 'function' ? getOkMsg(res) : getOkMsg || '', 'success');
      return res;
    } catch (err) {
      pushToast(errTitle, formatUserError(err), 'error');
      return null;
    } finally {
      setBusyWaitlistAction('');
    }
  };

  if (!wallet.isConnected) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 bg-[#07080b]">
        <div className="bitmae-card rounded-2xl p-6 max-w-md w-full text-center space-y-3 text-xs">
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
        <div className="bitmae-card rounded-2xl p-6 max-w-md w-full text-center space-y-3 text-xs">
          <Lock className="w-7 h-7 text-rose-400 mx-auto" />
          <div className="text-sm font-extrabold text-white">Wallet Not Authorized</div>
          <p className="text-zinc-400 leading-relaxed">
            Connected wallet <code className="text-zinc-200">{wallet.address}</code> is not listed in{' '}
            <code className="text-zinc-200">BITMAE_ADMIN_WALLETS</code>. Add your pubkey in Cloudflare Pages Variables &amp; Secrets or{' '}
            <code className="text-zinc-200">.env</code> to unlock live fee governance.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none pb-20 sm:pb-6">
      <form onSubmit={handleSave} className="max-w-5xl mx-auto space-y-4 text-xs">
        <div className="bitmae-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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
            <span className="px-2.5 py-1 rounded-lg bitmae-surface text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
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
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 tabular-nums">
            <div className="bitmae-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Accounts</div>
              <div className="text-xl font-extrabold text-white">{overview.stats.accountsCount || 0}</div>
            </div>
            <div className="bitmae-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Verified KYC</div>
              <div className="text-xl font-extrabold text-sky-400">{overview.stats.verifiedAccountsCount || 0}</div>
            </div>
            <div className="bitmae-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Ranked Traders</div>
              <div className="text-xl font-extrabold text-white">{overview.stats.tradersCount}</div>
            </div>
            <div className="bitmae-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Attributed Volume</div>
              <div className="text-xl font-extrabold text-white">{formatCompactUsd(overview.stats.totalVolumeUsd)}</div>
            </div>
            <div className="bitmae-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Bound Referrals</div>
              <div className="text-xl font-extrabold text-white">{overview.stats.referralsCount}</div>
            </div>
            <div className="bitmae-card rounded-2xl p-4 space-y-1">
              <div className="text-zinc-500">Feed Threads</div>
              <div className="text-xl font-extrabold text-white">{overview.stats.postsCount}</div>
            </div>
          </div>
        )}

        {/* Infrastructure & Rate-Limit Health */}
        {overview?.infrastructure && (
          <div className="bitmae-card rounded-2xl p-4 space-y-2.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-white flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-emerald-400" />
                <span>Infrastructure &amp; Rate-Limit Health</span>
              </span>
              <span className="text-zinc-500">Cluster: {overview.infrastructure.cluster}</span>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
              {[
                {
                  label: 'Dedicated RPC',
                  ok: overview.infrastructure.heliusConfigured || overview.infrastructure.orbitflareConfigured,
                  okText: 'Dedicated Active',
                  warnText: `Public Multi-RPC (${overview.infrastructure.fallbackRpcsCount || 2})`
                },
                {
                  label: 'Swap Router API',
                  ok: overview.infrastructure.jupiterKeyConfigured,
                  okText: 'Pro Tier Key',
                  warnText: 'Free Public Tier'
                },
                {
                  label: 'Cloudflare D1',
                  ok: overview.infrastructure.d1Bound,
                  okText: 'D1 Persistent',
                  warnText: 'Memory Fallback'
                },
                {
                  label: 'Fee Treasury',
                  ok: overview.infrastructure.swapFeeConfigured,
                  okText: 'Wallet Set',
                  warnText: 'Not Configured'
                },
                {
                  label: 'KYC Webhook',
                  ok: overview.infrastructure.kycWebhookConfigured,
                  okText: 'HMAC Active',
                  warnText: 'Optional (DeFi)'
                }
              ].map((item) => (
                <div key={item.label} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-zinc-400 truncate">{item.label}</span>
                  <span className={`font-bold shrink-0 ${item.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {item.ok ? item.okText : item.warnText}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {overview?.builderMetrics?.builderCode && (
          <div className="bitmae-card rounded-2xl p-4 space-y-2.5 text-[11px] tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-white flex items-center gap-2">
                <span>Builder Routing Telemetry</span>
                <span className="px-2 py-0.5 rounded bg-white/[0.08] font-mono text-[10px] text-zinc-200 uppercase">
                  {overview.builderMetrics.builderCode}
                </span>
              </span>
              <span className={overview.builderMetrics.degraded ? 'text-amber-300' : 'text-emerald-400 font-semibold'}>
                {overview.builderMetrics.degraded ? 'Upstream Degraded' : 'Live Attribution'}
              </span>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-zinc-400">Attributed Fills</span>
                <span className="font-bold text-white">{overview.builderMetrics.tradesCount || 0}</span>
              </div>
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-zinc-400">Attributed Volume</span>
                <span className="font-bold text-white">{formatCompactUsd(overview.builderMetrics.volumeUsd || 0)}</span>
              </div>
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-zinc-400">Unique Traders</span>
                <span className="font-bold text-white">{overview.builderMetrics.uniqueTraders || 0}</span>
              </div>
              <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-zinc-400">Est. Builder Fees</span>
                <span className="font-bold text-emerald-400">
                  ${Number(overview.builderMetrics.feesUsd || 0).toFixed(4)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Revenue & Referral Parameters */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bitmae-card rounded-2xl p-5 space-y-3">
            <div className="text-sm font-bold text-white">Trading &amp; Swap Fee Revenue</div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-zinc-400">Builder Routing Code</label>
                <input
                  type="text"
                  value={builderCode}
                  onChange={(e) => setBuilderCode(e.target.value)}
                  placeholder="bitmae"
                  className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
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
                  className="w-full bitmae-input px-3 py-2 rounded-xl text-white tabular-nums"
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
                className="w-full bitmae-input px-3 py-2 rounded-xl text-white tabular-nums"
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
                className="w-full bitmae-input px-3 py-2 rounded-xl text-white tabular-nums"
              />
            </div>
          </div>

          <div className="bitmae-card rounded-2xl p-5 space-y-3">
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
                  className="w-full bitmae-input px-3 py-2 rounded-xl text-white tabular-nums"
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
                  className="w-full bitmae-input px-3 py-2 rounded-xl text-white tabular-nums"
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
                className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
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
                className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
              />
            </div>
          </div>
        </div>

        {/* Editable VIP Fee Tier Schedule */}
        <div className="bitmae-card rounded-2xl p-5 space-y-3">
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
                        className="bitmae-input px-2.5 py-1.5 rounded-lg text-white font-semibold w-28"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min="0"
                        disabled={idx === 0}
                        value={t.minVolumeUsd}
                        onChange={(e) => updateTierField(idx, 'minVolumeUsd', e.target.value)}
                        className="bitmae-input px-2.5 py-1.5 rounded-lg text-white w-32 disabled:opacity-50"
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
                        className="bitmae-input px-2.5 py-1.5 rounded-lg text-white w-24"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        min="0"
                        max="200"
                        value={t.swapFeeBps}
                        onChange={(e) => updateTierField(idx, 'swapFeeBps', e.target.value)}
                        className="bitmae-input px-2.5 py-1.5 rounded-lg text-white w-24"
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
                        className="bitmae-input px-2.5 py-1.5 rounded-lg text-white w-24"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </form>

      {/* CeDeFi & Compliance Readiness + Account KYC Manager */}
      <div className="max-w-5xl mx-auto mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="bitmae-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-400" />
              <span>CeDeFi &amp; Compliance Policy</span>
            </span>
            <button
              type="button"
              disabled={savingPolicy}
              onClick={async () => {
                setSavingPolicy(true);
                try {
                  await saveCompliancePolicySigned({
                    wallet,
                    payload: {
                      mode: policyMode,
                      kycProvider,
                      sasIssuerPubkey: sasIssuerPubkey.trim(),
                      blockedCountries: blockedCountriesStr
                        .split(/[\s,;]+/)
                        .map((c) => c.trim().toUpperCase())
                        .filter(Boolean),
                      products: policyProducts
                    }
                  });
                  await Promise.all([refreshPlatformConfig(), loadOverview()]);
                  pushToast('Compliance Policy Saved', `Mode: ${policyMode}`, 'success');
                } catch (err) {
                  pushToast('Policy Save Failed', formatUserError(err), 'error');
                } finally {
                  setSavingPolicy(false);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
            >
              {savingPolicy ? 'Sign...' : 'Save Policy'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-zinc-400">Compliance Mode</label>
              <select
                value={policyMode}
                onChange={(e) => setPolicyMode(e.target.value)}
                className="w-full bitmae-input px-2.5 py-2 rounded-xl text-white"
              >
                <option value="defi_open" className="bg-[#0b0d12]">100% Open DeFi (Default)</option>
                <option value="hybrid_cedefi" className="bg-[#0b0d12]">Hybrid CeDeFi (Selective KYC)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-zinc-400">KYC / Attestation Provider</label>
              <select
                value={kycProvider}
                onChange={(e) => setKycProvider(e.target.value)}
                className="w-full bitmae-input px-2.5 py-2 rounded-xl text-white"
              >
                <option value="none" className="bg-[#0b0d12]">None (Permissionless)</option>
                <option value="sas" className="bg-[#0b0d12]">Solana Attestation Service (SAS)</option>
                <option value="civic" className="bg-[#0b0d12]">Civic Pass Gateway</option>
                <option value="sumsub" className="bg-[#0b0d12]">Sumsub Identity</option>
                <option value="persona" className="bg-[#0b0d12]">Persona KYC</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-zinc-400">SAS Issuer Pubkey (optional)</label>
              <input
                type="text"
                value={sasIssuerPubkey}
                onChange={(e) => setSasIssuerPubkey(e.target.value)}
                placeholder="On-chain SAS Authority..."
                className="w-full bitmae-input px-2.5 py-1.5 rounded-xl text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-zinc-400">Blocked Countries (ISO-2)</label>
              <input
                type="text"
                value={blockedCountriesStr}
                onChange={(e) => setBlockedCountriesStr(e.target.value)}
                placeholder="KP, IR..."
                className="w-full bitmae-input px-2.5 py-1.5 rounded-xl text-white uppercase"
              />
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="text-zinc-400 font-semibold">Product Gate Matrix (Tier 0 = Open DeFi, 1 = KYC, 2 = Pro)</div>
            <div className="space-y-1">
              {Object.entries(policyProducts || {}).map(([key, prod]) => (
                <div key={key} className="bitmae-surface rounded-xl px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-200">{prod.label}</span>
                  <select
                    value={String(prod.minKycTier ?? 0)}
                    onChange={(e) =>
                      setPolicyProducts((prev) => ({
                        ...prev,
                        [key]: { ...prod, minKycTier: Number(e.target.value) }
                      }))
                    }
                    className="bitmae-input px-2 py-1 rounded-lg text-white text-[11px]"
                  >
                    <option value="0" className="bg-[#0b0d12]">Tier 0 · Open DeFi</option>
                    <option value="1" className="bg-[#0b0d12]">Tier 1 · KYC Required</option>
                    <option value="2" className="bg-[#0b0d12]">Tier 2 · Accredited</option>
                  </select>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Account KYC Tier / SAS Attestation Override */}
        <div className="bitmae-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-400" />
            <span className="text-sm font-bold text-white">Account Verification Override (CeDeFi)</span>
          </div>
          <p className="text-zinc-400">
            Manually approve or revoke a trader&apos;s Tier 1 / Tier 2 verification or attach an on-chain SAS attestation PDA. Automated provider webhooks also hit <code className="text-zinc-300">/api/account/compliance/webhook</code>.
          </p>
          <div className="space-y-2">
            <input
              type="text"
              value={kycWallet}
              onChange={(e) => setKycWallet(e.target.value)}
              placeholder="Target Solana wallet pubkey..."
              className="w-full bitmae-input px-3 py-2 rounded-xl text-white tabular-nums"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={kycTier}
                onChange={(e) => setKycTier(e.target.value)}
                className="bitmae-input px-2.5 py-2 rounded-xl text-white"
              >
                <option value="0" className="bg-[#0b0d12]">Tier 0</option>
                <option value="1" className="bg-[#0b0d12]">Tier 1 KYC</option>
                <option value="2" className="bg-[#0b0d12]">Tier 2 Pro</option>
              </select>
              <select
                value={kycStatus}
                onChange={(e) => setKycStatus(e.target.value)}
                className="bitmae-input px-2.5 py-2 rounded-xl text-white"
              >
                <option value="approved" className="bg-[#0b0d12]">Approved</option>
                <option value="pending" className="bg-[#0b0d12]">Pending</option>
                <option value="rejected" className="bg-[#0b0d12]">Rejected</option>
                <option value="none" className="bg-[#0b0d12]">Reset (None)</option>
              </select>
              <select
                value={kycOverrideProvider}
                onChange={(e) => setKycOverrideProvider(e.target.value)}
                className="bitmae-input px-2.5 py-2 rounded-xl text-white"
              >
                <option value="sas" className="bg-[#0b0d12]">SAS</option>
                <option value="civic" className="bg-[#0b0d12]">Civic</option>
                <option value="sumsub" className="bg-[#0b0d12]">Sumsub</option>
                <option value="persona" className="bg-[#0b0d12]">Persona</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={kycOverrideCountry}
                onChange={(e) => setKycOverrideCountry(e.target.value.toUpperCase().slice(0, 2))}
                placeholder="Country (SG)"
                maxLength={2}
                className="bitmae-input px-2.5 py-2 rounded-xl text-white uppercase text-center"
              />
              <input
                type="text"
                value={kycOverridePda}
                onChange={(e) => setKycOverridePda(e.target.value)}
                placeholder="Optional On-Chain SAS Attestation PDA..."
                className="col-span-2 bitmae-input px-2.5 py-2 rounded-xl text-white tabular-nums"
              />
            </div>
            <button
              type="button"
              disabled={savingKycOverride || !kycWallet.trim()}
              onClick={async () => {
                setSavingKycOverride(true);
                try {
                  await adminUpdateAccountKycSigned({
                    wallet,
                    payload: {
                      targetWallet: kycWallet.trim(),
                      kycTier: Number(kycTier),
                      kycStatus,
                      provider: kycOverrideProvider,
                      jurisdictionCountry: kycOverrideCountry.trim().toUpperCase(),
                      attestationPda: kycOverridePda.trim()
                    }
                  });
                  await loadOverview();
                  pushToast('Account Verification Updated', `${kycWallet.trim().slice(0, 6)}... -> Tier ${kycTier} (${kycStatus})`, 'success');
                } catch (err) {
                  pushToast('Verification Update Failed', formatUserError(err), 'error');
                } finally {
                  setSavingKycOverride(false);
                }
              }}
              className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
            >
              {savingKycOverride ? 'Sign in Wallet...' : 'Apply Verification Status'}
            </button>
          </div>
        </div>
      </div>

      {/* Waitlist & Private Access Gate Management */}
      <div className="bitmae-card rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-zinc-200" />
            <div>
              <h2 className="text-sm font-bold text-white">Waitlist &amp; Private Access Gate</h2>
              <p className="text-[11px] text-zinc-500">
                Manage invite-only Mainnet gating, generate access codes, and admit queued applicants.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono uppercase tracking-wider ${
                waitlistData?.gate?.enabled !== false
                  ? 'bg-white/[0.12] text-white'
                  : 'bg-white/[0.05] text-zinc-400'
              }`}
            >
              {waitlistData?.gate?.enabled !== false ? 'Gate Locked (Invite-Only)' : 'Gate Open (Public)'}
            </span>
            <button
              type="button"
              disabled={busyWaitlistAction === 'toggle_gate'}
              onClick={() => {
                const nextEnabled = waitlistData?.gate?.enabled === false;
                return runSignedWaitlistAction({
                  action: 'toggle_gate',
                  payload: { enabled: nextEnabled },
                  busyKey: 'toggle_gate',
                  okTitle: 'Access Gate Updated',
                  getOkMsg: nextEnabled
                    ? 'Invite-only gate enabled for /app.'
                    : 'Gate opened for public access.',
                  errTitle: 'Gate Update Failed'
                });
              }}
              className="px-3.5 py-1.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {waitlistData?.gate?.enabled !== false ? (
                <>
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{busyWaitlistAction === 'toggle_gate' ? 'Signing...' : 'Open Gate'}</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>{busyWaitlistAction === 'toggle_gate' ? 'Signing...' : 'Enable Gate'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Issue Invite Code + Codes Inventory */}
          <div className="lg:col-span-5 space-y-3">
            <div className="bitmae-surface rounded-xl p-4 space-y-3">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-zinc-300" />
                <span>Create Invite Code</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={newInviteCode}
                  onChange={(e) => setNewInviteCode(e.target.value.toUpperCase())}
                  placeholder="Auto (BITMAE-...)"
                  className="col-span-2 bitmae-input px-3 py-2 rounded-xl text-xs font-mono text-white uppercase"
                />
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={newInviteMaxUses}
                  onChange={(e) => setNewInviteMaxUses(e.target.value)}
                  placeholder="Uses"
                  className="bitmae-input px-3 py-2 rounded-xl text-xs font-mono text-white text-center"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={newInviteTier}
                  onChange={(e) => setNewInviteTier(e.target.value)}
                  className="bitmae-input px-2.5 py-2 rounded-xl text-xs text-white"
                >
                  <option value="GENESIS" className="bg-[#0b0d12]">GENESIS</option>
                  <option value="PRIME" className="bg-[#0b0d12]">PRIME</option>
                  <option value="MM" className="bg-[#0b0d12]">MM</option>
                  <option value="PARTNER" className="bg-[#0b0d12]">PARTNER</option>
                </select>
                <input
                  type="text"
                  value={newInviteNote}
                  onChange={(e) => setNewInviteNote(e.target.value)}
                  placeholder="Optional cohort note..."
                  className="col-span-2 bitmae-input px-3 py-2 rounded-xl text-xs text-white"
                />
              </div>
              <button
                type="button"
                disabled={busyWaitlistAction === 'create_code'}
                onClick={async () => {
                  const res = await runSignedWaitlistAction({
                    action: 'create_code',
                    payload: {
                      code: newInviteCode.trim(),
                      tierLabel: newInviteTier,
                      maxUses: Number(newInviteMaxUses || 1),
                      note: newInviteNote.trim()
                    },
                    busyKey: 'create_code',
                    okTitle: 'Invite Code Issued',
                    getOkMsg: (r) => `${r.inviteCode?.code} (${r.inviteCode?.maxUses} uses)`,
                    errTitle: 'Failed to Create Code'
                  });
                  if (res) {
                    setNewInviteCode('');
                    setNewInviteNote('');
                  }
                }}
                className="w-full py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {busyWaitlistAction === 'create_code' ? 'Sign in Wallet...' : 'Generate & Sign Code'}
              </button>
            </div>

            <div className="bitmae-surface rounded-xl p-4 space-y-2.5 max-h-72 overflow-y-auto thin-scrollbar">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase text-zinc-400">
                <span>Invite Codes ({waitlistData?.codes?.length || 0})</span>
                <span>{waitlistData?.stats?.redeemedCount || 0} Redeemed</span>
              </div>
              {(waitlistData?.codes || []).length === 0 ? (
                <div className="text-xs text-zinc-500 py-4 text-center">No invite codes created yet.</div>
              ) : (
                (waitlistData?.codes || []).map((c) => (
                  <div key={c.code} className="bitmae-input rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-white truncate">{c.code}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                          {c.tierLabel}
                        </span>
                      </div>
                      <div className="text-[10px] text-zinc-500 truncate">
                        {c.usedCount}/{c.maxUses} used {c.issuedToEmail ? `· ${c.issuedToEmail}` : c.note ? `· ${c.note}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(c.code);
                            pushToast('Copied Code', c.code, 'success');
                          } catch {}
                        }}
                        className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer"
                        title="Copy invite code"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyWaitlistAction === `code:${c.code}`}
                        onClick={() =>
                          runSignedWaitlistAction({
                            action: c.active ? 'revoke_code' : 'restore_code',
                            payload: { code: c.code },
                            busyKey: `code:${c.code}`,
                            okTitle: c.active ? 'Code Revoked' : 'Code Restored',
                            getOkMsg: c.code
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-semibold text-zinc-300 cursor-pointer"
                      >
                        {c.active ? 'Revoke' : 'Restore'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Ranked Waitlist Applicants */}
          <div className="lg:col-span-7 bitmae-surface rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-bold text-white">
                <Users className="w-3.5 h-3.5 text-zinc-300" />
                <span>Priority Waitlist Queue ({waitlistData?.stats?.totalApplicants || 0})</span>
              </div>
              <span className="text-[11px] font-mono text-zinc-400">
                {waitlistData?.stats?.approvedCount || 0} Approved
              </span>
            </div>

            <div className="space-y-2 max-h-[370px] overflow-y-auto thin-scrollbar pr-1">
              {(waitlistData?.applicants || []).length === 0 ? (
                <div className="text-xs text-zinc-500 py-10 text-center">
                  No waitlist applications recorded yet.
                </div>
              ) : (
                (waitlistData?.applicants || []).map((app) => (
                  <div key={app.id} className="bitmae-input rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[11px] text-zinc-400">#{app.position}</span>
                        <span className="font-semibold text-white truncate">{app.email}</span>
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">
                          {app.role}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.08] text-[10px] font-mono text-zinc-200">
                          {app.monthlyVolumeBand}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-zinc-500 flex flex-wrap gap-x-2">
                        <span>Score {app.priorityScore}</span>
                        <span>· {app.primaryVenue}</span>
                        <span>· Refs {app.referralsCount}</span>
                        {app.wallet && <span>· {app.wallet.slice(0, 6)}...</span>}
                        {app.assignedInviteCode && <span className="text-zinc-300">· Code {app.assignedInviteCode}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {app.status === 'queued' || app.status === 'rejected' ? (
                        <>
                          <button
                            type="button"
                            disabled={busyWaitlistAction === `approve:${app.id}`}
                            onClick={() =>
                              runSignedWaitlistAction({
                                action: 'approve_applicant',
                                payload: { id: app.id, tierLabel: 'PRIME' },
                                busyKey: `approve:${app.id}`,
                                okTitle: 'Applicant Approved',
                                getOkMsg: (res) =>
                                  `${app.email} -> ${res.inviteCode?.code}${
                                    res.emailDelivery?.sent
                                      ? ` · emailed via ${res.emailDelivery.provider}`
                                      : ' · copy code (email not configured)'
                                  }`,
                                errTitle: 'Approve Failed'
                              })
                            }
                            className="px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-bold cursor-pointer"
                          >
                            {busyWaitlistAction === `approve:${app.id}` ? 'Signing...' : 'Approve + Code'}
                          </button>
                          {app.status === 'queued' && (
                            <button
                              type="button"
                              disabled={busyWaitlistAction === `reject:${app.id}`}
                              onClick={() =>
                                runSignedWaitlistAction({
                                  action: 'reject_applicant',
                                  payload: { id: app.id },
                                  busyKey: `reject:${app.id}`,
                                  okTitle: 'Applicant Rejected',
                                  getOkMsg: app.email
                                })
                              }
                              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-400 hover:text-zinc-200 text-[10px] font-semibold cursor-pointer"
                            >
                              {busyWaitlistAction === `reject:${app.id}` ? '...' : 'Reject'}
                            </button>
                          )}
                        </>
                      ) : (
                        <span className="px-2 py-1 rounded-lg bg-white/[0.06] text-[10px] font-mono uppercase text-zinc-200">
                          {app.status}
                        </span>
                      )}
                      {app.assignedInviteCode && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(app.assignedInviteCode);
                                pushToast('Code Copied', app.assignedInviteCode, 'success');
                              } catch {}
                            }}
                            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer"
                            title="Copy assigned code"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={busyWaitlistAction === `mail:${app.id}`}
                            onClick={() =>
                              runSignedWaitlistAction({
                                action: 'resend_invite_email',
                                payload: { id: app.id },
                                busyKey: `mail:${app.id}`,
                                okTitle: 'Invite Email Processed',
                                getOkMsg: (res) =>
                                  res.emailDelivery?.sent
                                    ? `Sent ${app.assignedInviteCode} to ${app.email} (${res.emailDelivery.provider})`
                                    : res.emailDelivery?.error || 'Email provider not configured'
                              })
                            }
                            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer disabled:opacity-50"
                            title="Send / Resend approval email"
                          >
                            <Mail className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
