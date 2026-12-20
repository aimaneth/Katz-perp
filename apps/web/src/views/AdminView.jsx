import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBitmae } from '../context/BitmaeContext';
import {
  adminManageInviteAccessSigned,
  adminManageNotificationsSigned,
  adminUpdateAccountKycSigned,
  fetchAdminFeeAtasData,
  fetchAdminNotificationsData,
  fetchAdminOverviewData,
  fetchAdminWaitlistData,
  saveAdminConfigSigned,
  saveCompliancePolicySigned
} from '../lib/platformApi';
import { signAndSendWithWallet } from '../lib/walletStandard';
import { buildWaitlistCsv, downloadCsvFile } from '../lib/csvExport';
import { formatCompactUsd } from '../lib/format';
import { formatUserError } from '../lib/errors';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Coins,
  Copy,
  Database,
  Download,
  ExternalLink,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  Mail,
  Megaphone,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Unlock,
  UserCheck,
  Users,
  Wallet
} from 'lucide-react';

const SOLANA_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ATA_BATCH_SIZE = 6;

const ATA_PRESETS = [
  { id: 'core', label: 'Core (12)' },
  { id: 'stocks', label: 'xStocks (17)' },
  { id: 'all', label: 'All (32)' }
];

const ADMIN_TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'fees', label: 'Fees & Tiers', icon: Coins },
  { id: 'treasury', label: 'Treasury ATAs', icon: Wallet },
  { id: 'waitlist', label: 'Waitlist & Gate', icon: Users },
  { id: 'alerts', label: 'Markets & Alerts', icon: Bell },
  { id: 'compliance', label: 'Compliance', icon: ShieldCheck }
];

export const AdminView = () => {
  const {
    cluster,
    switchClusterMode,
    transport,
    networkStats,
    mainnetBalances,
    refreshMainnetState,
    wallet,
    setIsConnectModalOpen,
    platformConfig,
    refreshPlatformConfig,
    refreshAccessStatus,
    pushToast
  } = useBitmae();

  const [activeTab, setActiveTab] = useState('overview');
  const [refreshing, setRefreshing] = useState(false);
  const [overview, setOverview] = useState(null);
  const [waitlistData, setWaitlistData] = useState(null);

  // Waitlist & Invite Code state
  const [newInviteCode, setNewInviteCode] = useState('');
  const [newInviteTier, setNewInviteTier] = useState('GENESIS');
  const [newInviteMaxUses, setNewInviteMaxUses] = useState('5');
  const [newInviteNote, setNewInviteNote] = useState('');
  const [busyWaitlistAction, setBusyWaitlistAction] = useState('');
  const [waitlistSearch, setWaitlistSearch] = useState('');
  const [waitlistStatusFilter, setWaitlistStatusFilter] = useState('all');

  // Markets Catalog & Notifications state
  const [alertsData, setAlertsData] = useState(null);
  const [catalogFilter, setCatalogFilter] = useState('all'); // 'all' | 'active' | 'new' | 'delisted'
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annSeverity, setAnnSeverity] = useState('info');
  const [annMarketId, setAnnMarketId] = useState('');
  const [annShowBanner, setAnnShowBanner] = useState(false);
  const [annSendWebhook, setAnnSendWebhook] = useState(false);
  const [busyAlertsAction, setBusyAlertsAction] = useState('');

  // Fee & Revenue Governance state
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

  // Treasury Fee-ATA Initializer state
  const [ataPreset, setAtaPreset] = useState('core');
  const [ataTreasuryInput, setAtaTreasuryInput] = useState(
    platformConfig.swapFeeWallet || wallet.address || ''
  );
  const ataTreasuryTouchedRef = useRef(false);
  const [ataFilter, setAtaFilter] = useState('all');
  const [ataData, setAtaData] = useState(null);
  const [ataLoading, setAtaLoading] = useState(false);
  const [ataError, setAtaError] = useState('');
  const [ataInitBusy, setAtaInitBusy] = useState(false);
  const [ataInitProgress, setAtaInitProgress] = useState('');
  const [ataBatchReceipts, setAtaBatchReceipts] = useState([]);

  const loadFeeAtas = useCallback(
    async ({ preset, treasury } = {}) => {
      if (!wallet.isConnected || !platformConfig.isAdmin) return null;
      const targetPreset = preset || ataPreset;
      const targetTreasury = String(treasury !== undefined ? treasury : ataTreasuryInput).trim();
      setAtaLoading(true);
      setAtaError('');
      try {
        const res = await fetchAdminFeeAtasData({
          wallet: wallet.address,
          treasury: SOLANA_PUBKEY_RE.test(targetTreasury) ? targetTreasury : '',
          preset: targetPreset
        });
        setAtaData(res);
        if (!ataTreasuryTouchedRef.current && res?.treasuryWallet) {
          setAtaTreasuryInput(res.treasuryWallet);
        }
        return res;
      } catch (err) {
        const msg = formatUserError(err);
        setAtaError(msg);
        return null;
      } finally {
        setAtaLoading(false);
      }
    },
    [wallet.isConnected, wallet.address, platformConfig.isAdmin, ataPreset, ataTreasuryInput]
  );

  const loadOverview = useCallback(async () => {
    if (!wallet.isConnected || !platformConfig.isAdmin) return;
    try {
      const [res, wlRes, alertsRes] = await Promise.all([
        fetchAdminOverviewData(wallet.address),
        fetchAdminWaitlistData(wallet.address).catch(() => null),
        fetchAdminNotificationsData(wallet.address).catch(() => null)
      ]);
      setOverview(res);
      if (wlRes) setWaitlistData(wlRes);
      if (alertsRes) setAlertsData(alertsRes);
      const c = res?.config;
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
        if (!ataTreasuryTouchedRef.current) {
          const fallbackTreasury = c.swapFeeWallet || platformConfig.swapFeeWallet || wallet.address || '';
          if (fallbackTreasury) setAtaTreasuryInput(fallbackTreasury);
        }
      }
      if (res?.compliancePolicy) {
        setPolicyMode(res.compliancePolicy.mode || 'defi_open');
        setKycProvider(res.compliancePolicy.kycProvider || 'none');
        setSasIssuerPubkey(res.compliancePolicy.sasIssuerPubkey || '');
        setBlockedCountriesStr((res.compliancePolicy.blockedCountries || []).join(', '));
        setPolicyProducts(res.compliancePolicy.products || {});
      }
    } catch {}
  }, [wallet.isConnected, wallet.address, platformConfig.isAdmin, platformConfig.swapFeeWallet]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!wallet.isConnected || !platformConfig.isAdmin) return;
    loadFeeAtas({ preset: ataPreset });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.isConnected, wallet.address, platformConfig.isAdmin, ataPreset]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadOverview(),
        loadFeeAtas({ preset: ataPreset }),
        refreshMainnetState?.().catch(() => null)
      ]);
    } finally {
      setRefreshing(false);
    }
  };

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
      await Promise.all([refreshPlatformConfig(), loadOverview()]);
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

  const handleInitializeAtas = async (targetItems = null) => {
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    if (cluster !== 'mainnet-beta' || !transport?.config?.isMainnet) {
      pushToast(
        'Mainnet Required',
        'Switch the terminal to Mainnet before initializing Mainnet treasury fee ATAs.',
        'error'
      );
      return;
    }

    const targetTreasury = String(ataTreasuryInput || ataData?.treasuryWallet || '').trim();
    if (!SOLANA_PUBKEY_RE.test(targetTreasury)) {
      pushToast('Invalid Treasury Pubkey', 'Enter a valid Solana Mainnet treasury public key.', 'error');
      return;
    }

    const sourceList = Array.isArray(targetItems) ? targetItems : ataData?.items || [];
    const missing = sourceList.filter((item) => !item.exists);
    if (missing.length === 0) {
      pushToast('Already Initialized', 'All selected fee ATAs already exist on Solana Mainnet.', 'success');
      return;
    }

    const batches = [];
    for (let i = 0; i < missing.length; i += ATA_BATCH_SIZE) {
      batches.push(missing.slice(i, i + ATA_BATCH_SIZE));
    }

    setAtaInitBusy(true);
    setAtaBatchReceipts([]);
    let sentCount = 0;
    let initializedCount = 0;

    try {
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const batchIxs = await Promise.all(
          batch.map((item) =>
            transport.buildCreateAtaIdempotentIx({
              payer: wallet.address,
              owner: targetTreasury,
              mint: item.mint,
              tokenProgramId: item.tokenProgram
            })
          )
        );

        setAtaInitProgress(
          `Signing batch ${i + 1}/${batches.length} (${batch.length} ATA${batch.length > 1 ? 's' : ''}) in wallet...`
        );

        const sent = await signAndSendWithWallet({
          wallet,
          transport,
          instructions: batchIxs,
          computeUnitLimit: Math.max(120_000, batch.length * 50_000),
          microLamports: Math.max(10_000, Number(networkStats?.priorityMicroLamports || 15_000)),
          useEr: false
        });
        sentCount++;

        setAtaInitProgress(`Confirming batch ${i + 1}/${batches.length} on Solana Mainnet...`);
        const confirm = await transport.confirmSignature(sent.signature, { timeoutMs: 25_000 });
        if (confirm.err) {
          throw new Error(`On-chain ATA batch reverted: ${JSON.stringify(confirm.err)}`);
        }

        initializedCount += batch.length;
        const receipt = {
          batchIndex: i + 1,
          totalBatches: batches.length,
          symbols: batch.map((x) => x.symbol),
          signature: sent.signature,
          explorerUrl: sent.explorerUrl,
          confirmed: Boolean(confirm.confirmed),
          timedOut: Boolean(confirm.timedOut)
        };
        setAtaBatchReceipts((prev) => [...prev, receipt]);
      }

      pushToast(
        'Treasury ATAs Initialized',
        `Initialized ${initializedCount} Mainnet fee ATA${initializedCount > 1 ? 's' : ''} across ${batches.length} transaction${batches.length > 1 ? 's' : ''}.`,
        'success'
      );
    } catch (err) {
      pushToast('ATA Initialization Failed', formatUserError(err), 'error');
    } finally {
      setAtaInitBusy(false);
      setAtaInitProgress('');
      if (sentCount > 0) {
        await Promise.all([
          loadFeeAtas({ treasury: targetTreasury, preset: ataPreset }),
          refreshMainnetState?.().catch(() => null)
        ]);
      }
    }
  };

  const filteredAtaItems = useMemo(() => {
    const rows = ataData?.items || [];
    if (ataFilter === 'missing') return rows.filter((r) => !r.exists);
    if (ataFilter === 'ready') return rows.filter((r) => r.exists);
    return rows;
  }, [ataData, ataFilter]);

  const queuedCount = useMemo(
    () => (waitlistData?.applicants || []).filter((a) => a.status === 'queued').length,
    [waitlistData]
  );

  const waitlistStatusCounts = useMemo(() => {
    const list = waitlistData?.applicants || [];
    let queued = 0;
    let approved = 0;
    let rejected = 0;
    for (const a of list) {
      if (a.status === 'approved') approved++;
      else if (a.status === 'rejected') rejected++;
      else queued++;
    }
    return { all: list.length, queued, approved, rejected };
  }, [waitlistData]);

  const filteredApplicants = useMemo(() => {
    const list = waitlistData?.applicants || [];
    const q = waitlistSearch.trim().toLowerCase();
    return list.filter((a) => {
      if (waitlistStatusFilter !== 'all' && a.status !== waitlistStatusFilter) return false;
      if (!q) return true;
      return (
        String(a.email || '').toLowerCase().includes(q) ||
        String(a.twitterHandle || '').toLowerCase().includes(q) ||
        String(a.wallet || '').toLowerCase().includes(q) ||
        String(a.role || '').toLowerCase().includes(q) ||
        String(a.primaryVenue || '').toLowerCase().includes(q) ||
        String(a.referralCode || '').toLowerCase().includes(q) ||
        String(a.assignedInviteCode || '').toLowerCase().includes(q)
      );
    });
  }, [waitlistData, waitlistSearch, waitlistStatusFilter]);

  const copyText = async (label, value) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      pushToast(label, value.length > 20 ? `${value.slice(0, 8)}...${value.slice(-6)}` : value, 'success');
    } catch {}
  };

  if (!wallet.isConnected) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 bg-[#07080b]">
        <div className="bitmae-card rounded-2xl p-6 max-w-md w-full text-center space-y-3 text-xs">
          <Lock className="w-7 h-7 text-zinc-400 mx-auto" />
          <div className="text-sm font-extrabold text-white">Admin Control Center</div>
          <p className="text-zinc-400">
            Connect an allowlisted admin Solana wallet to configure live platform fees, swap treasury ATAs, referral splits, waitlist access, and VIP tiers.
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

  const payerSol = Number(mainnetBalances?.sol || 0);
  const estRentSol = Number(ataData?.estRentSol || 0);
  const hasInsufficientSol = Boolean(ataData && ataData.missingCount > 0 && cluster === 'mainnet-beta' && payerSol < estRentSol + 0.0005);

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none pb-20 sm:pb-6">
      <div className="max-w-5xl mx-auto space-y-4 text-xs">
        {/* Persistent Header */}
        <div className="bitmae-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-emerald-400" />
              <h1 className="text-lg font-extrabold text-white">Admin Control Center</h1>
            </div>
            <p className="text-zinc-400">
              Manage platform fee schedules, Mainnet treasury ATAs, private waitlist gating, and CeDeFi compliance rules.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bitmae-surface text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-emerald-400" />
              <span>{overview?.storageMode === 'd1' ? 'Cloudflare D1 Live' : 'Local Fallback Store'}</span>
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg bitmae-surface text-[11px] font-semibold ${
                cluster === 'mainnet-beta' ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {cluster === 'mainnet-beta' ? 'Mainnet' : 'Devnet'}
            </span>
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefreshAll}
              className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Clean 5-Tab Navigation Bar */}
        <div
          role="tablist"
          aria-label="Admin sections"
          className="bg-[#0e1017] p-1 rounded-2xl flex items-center gap-1 overflow-x-auto no-scrollbar"
        >
          {ADMIN_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-white/[0.11] text-white'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                {tab.id === 'treasury' && ataData && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                      ataData.missingCount > 0
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-400'
                    }`}
                  >
                    {ataData.missingCount > 0 ? `${ataData.missingCount} missing` : 'Ready'}
                  </span>
                )}
                {tab.id === 'waitlist' && queuedCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-white/[0.1] text-zinc-200">
                    {queuedCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ===================================================================
            TAB 1: OVERVIEW
           =================================================================== */}
        {activeTab === 'overview' && (
          <div className="space-y-4">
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

            {/* Quick Operational Jump Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('treasury')}
                className="bitmae-card-interactive rounded-2xl p-4 text-left space-y-2 cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <Wallet className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Treasury Fee ATAs</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                </div>
                <div className="flex items-baseline justify-between tabular-nums">
                  <span className={`text-base font-extrabold ${ataData?.missingCount > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
                    {ataData ? `${ataData.readyCount}/${ataData.totalCount} Ready` : ataLoading ? 'Checking...' : 'Not Checked'}
                  </span>
                  {ataData?.missingCount > 0 && (
                    <span className="text-[11px] text-zinc-400">~{ataData.estRentSol} SOL rent</span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-500">
                  Initialize SPL &amp; Token-2022 fee accounts with 1 click in your browser wallet.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('waitlist')}
                className="bitmae-card-interactive rounded-2xl p-4 text-left space-y-2 cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-zinc-300" />
                    <span>Access Gate &amp; Waitlist</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                </div>
                <div className="flex items-baseline justify-between tabular-nums">
                  <span className="text-base font-extrabold text-white">
                    {waitlistData?.gate?.enabled !== false ? 'Invite-Only' : 'Open Public'}
                  </span>
                  <span className="text-[11px] text-zinc-400">{queuedCount} queued</span>
                </div>
                <p className="text-[11px] text-zinc-500">
                  Approve priority applicants, issue invite codes, or open public terminal access.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('compliance')}
                className="bitmae-card-interactive rounded-2xl p-4 text-left space-y-2 cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                    <span>Compliance Mode</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-base font-extrabold text-sky-400">
                    {policyMode === 'hybrid_cedefi' ? 'Hybrid CeDeFi' : '100% Open DeFi'}
                  </span>
                  <span className="text-[11px] text-zinc-400 uppercase">{kycProvider}</span>
                </div>
                <p className="text-[11px] text-zinc-500">
                  Configure product KYC gates, SAS attestations, and country rules.
                </p>
              </button>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 2: FEES & TIERS
           =================================================================== */}
        {activeTab === 'fees' && (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="bitmae-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-white">Live Fee, Referral &amp; VIP Governance</div>
                <p className="text-[11px] text-zinc-400">
                  Signed updates apply immediately across spot swaps, perps builder routing, referral splits, and VIP leaderboard seasons.
                </p>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Sign in Wallet...' : 'Save Live Config'}</span>
              </button>
            </div>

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
                  <div className="flex items-center justify-between">
                    <label className="text-zinc-400">Swap Fee Treasury Wallet (Solana Mainnet)</label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('treasury')}
                      className="text-[11px] font-semibold text-emerald-400 hover:underline cursor-pointer"
                    >
                      Manage Fee ATAs →
                    </button>
                  </div>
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
                  <tbody className="divide-y divide-white/[0.04]">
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
        )}

        {/* ===================================================================
            TAB 3: TREASURY ATAs (1-CLICK BROWSER WALLET INITIALIZER)
           =================================================================== */}
        {activeTab === 'treasury' && (
          <div className="space-y-4">
            {cluster !== 'mainnet-beta' && (
              <div className="bitmae-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold text-white">Terminal is currently on Devnet</div>
                    <p className="text-[11px] text-zinc-400">
                      Treasury fee ATAs live on Solana Mainnet. Switch cluster mode to Mainnet before signing initialization transactions.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => switchClusterMode('mainnet-beta')}
                  className="px-3.5 py-1.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold shrink-0 cursor-pointer"
                >
                  Switch to Mainnet
                </button>
              </div>
            )}

            <div className="bitmae-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-emerald-400" />
                    <span>Mainnet Swap &amp; Limit Fee-ATA Initializer</span>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Spot swap &amp; trigger-limit fee collection requires the treasury&apos;s destination token account (SPL or Token-2022) to already exist on-chain. Initialize missing accounts directly from your connected Solana wallet in batches of {ATA_BATCH_SIZE}.
                  </p>
                </div>

                {/* Preset Switcher */}
                <div className="bg-[#0e1017] p-1 rounded-xl flex items-center gap-1 shrink-0 self-start">
                  {ATA_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={ataLoading || ataInitBusy}
                      onClick={() => setAtaPreset(p.id)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors disabled:opacity-60 ${
                        ataPreset === p.id
                          ? 'bg-white/[0.11] text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Target Treasury Address Bar */}
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1">
                  <input
                    type="text"
                    value={ataTreasuryInput}
                    onChange={(e) => {
                      ataTreasuryTouchedRef.current = true;
                      setAtaTreasuryInput(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        loadFeeAtas({ preset: ataPreset, treasury: ataTreasuryInput });
                      }
                    }}
                    placeholder="Target Treasury Solana Mainnet Pubkey..."
                    className="w-full bitmae-input px-3 py-2 rounded-xl text-white font-mono text-[11px] tabular-nums"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {wallet.address && ataTreasuryInput.trim() !== wallet.address && (
                    <button
                      type="button"
                      disabled={ataInitBusy}
                      onClick={() => {
                        ataTreasuryTouchedRef.current = true;
                        setAtaTreasuryInput(wallet.address);
                        loadFeeAtas({ preset: ataPreset, treasury: wallet.address });
                      }}
                      className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 font-semibold cursor-pointer"
                    >
                      Use Connected
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={ataLoading || ataInitBusy}
                    onClick={() => loadFeeAtas({ preset: ataPreset, treasury: ataTreasuryInput })}
                    className="px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${ataLoading ? 'animate-spin' : ''}`} />
                    <span>Check Status</span>
                  </button>
                </div>
              </div>

              {/* ATA Readiness Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
                <div className="bitmae-surface rounded-xl p-3.5 space-y-1">
                  <div className="text-[11px] text-zinc-400">Ready ATAs</div>
                  <div className="text-lg font-extrabold text-emerald-400">
                    {ataData ? `${ataData.readyCount} / ${ataData.totalCount}` : ataLoading ? '...' : '—'}
                  </div>
                </div>
                <div className="bitmae-surface rounded-xl p-3.5 space-y-1">
                  <div className="text-[11px] text-zinc-400">Missing ATAs</div>
                  <div className={`text-lg font-extrabold ${ataData?.missingCount > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
                    {ataData ? ataData.missingCount : ataLoading ? '...' : '—'}
                  </div>
                </div>
                <div className="bitmae-surface rounded-xl p-3.5 space-y-1">
                  <div className="text-[11px] text-zinc-400">Est. Rent Reserve</div>
                  <div className="text-lg font-extrabold text-white">
                    {ataData ? `${ataData.estRentSol} SOL` : ataLoading ? '...' : '—'}
                  </div>
                  {ataData?.estBatches > 0 && (
                    <div className="text-[10px] text-zinc-500">
                      {ataData.estBatches} wallet signature{ataData.estBatches > 1 ? 's' : ''}
                    </div>
                  )}
                </div>
                <div className="bitmae-surface rounded-xl p-3.5 space-y-1">
                  <div className="text-[11px] text-zinc-400">Payer SOL Balance</div>
                  <div className={`text-lg font-extrabold ${hasInsufficientSol ? 'text-amber-300' : 'text-white'}`}>
                    {cluster === 'mainnet-beta' ? `${payerSol.toFixed(4)} SOL` : 'Switch to Mainnet'}
                  </div>
                  {hasInsufficientSol && (
                    <div className="text-[10px] text-amber-300">Top up SOL for rent</div>
                  )}
                </div>
              </div>

              {ataError && (
                <div className="bitmae-surface rounded-xl px-3.5 py-2.5 text-rose-400 text-[11px] flex items-center justify-between gap-2">
                  <span>{ataError}</span>
                  <button
                    type="button"
                    onClick={() => loadFeeAtas({ preset: ataPreset, treasury: ataTreasuryInput })}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.08] text-white font-semibold cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Action Bar & Filter Pills */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="bg-[#0e1017] p-1 rounded-xl flex items-center gap-1">
                  {[
                    { id: 'all', label: `All (${ataData?.totalCount || 0})` },
                    { id: 'missing', label: `Missing (${ataData?.missingCount || 0})` },
                    { id: 'ready', label: `Ready (${ataData?.readyCount || 0})` }
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setAtaFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        ataFilter === f.id ? 'bg-white/[0.11] text-white' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={
                    ataInitBusy ||
                    ataLoading ||
                    cluster !== 'mainnet-beta' ||
                    !ataData ||
                    ataData.missingCount === 0
                  }
                  onClick={() => handleInitializeAtas()}
                  className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {ataInitBusy ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{ataInitProgress || 'Initializing...'}</span>
                    </>
                  ) : ataData?.missingCount > 0 ? (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>Initialize Missing ATAs ({ataData.missingCount})</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>All Selected ATAs Ready</span>
                    </>
                  )}
                </button>
              </div>

              {/* Execution Batch Receipts */}
              {ataBatchReceipts.length > 0 && (
                <div className="bitmae-surface rounded-xl p-3 space-y-2">
                  <div className="text-[11px] font-bold text-white">Submitted Initialization Batches</div>
                  <div className="space-y-1.5">
                    {ataBatchReceipts.map((r) => (
                      <div key={r.signature} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="font-semibold text-zinc-200">
                            Batch {r.batchIndex}/{r.totalBatches}: {r.symbols.join(', ')}
                          </span>
                          <span className="text-[10px] font-mono text-zinc-400">
                            {r.confirmed ? 'Confirmed' : r.timedOut ? 'Sent (Confirming)' : 'Submitted'}
                          </span>
                        </div>
                        <a
                          href={r.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-emerald-400 hover:underline"
                        >
                          <span>{r.signature.slice(0, 8)}...{r.signature.slice(-6)}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ATA Inventory Table */}
              <div className="overflow-x-auto thin-scrollbar max-h-[460px]">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="text-zinc-500">
                      <th className="py-2 px-2">Asset</th>
                      <th className="py-2 px-2">Standard</th>
                      <th className="py-2 px-2">Derived Treasury ATA</th>
                      <th className="py-2 px-2">Status</th>
                      <th className="py-2 px-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {filteredAtaItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-zinc-500">
                          {ataLoading ? 'Checking Mainnet treasury ATAs...' : 'No token accounts match this filter.'}
                        </td>
                      </tr>
                    ) : (
                      filteredAtaItems.map((item) => (
                        <tr key={item.mint}>
                          <td className="py-2.5 px-2">
                            <div className="font-bold text-white">{item.symbol}</div>
                            <div className="text-[10px] text-zinc-500">{item.name}</div>
                          </td>
                          <td className="py-2.5 px-2">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-mono ${
                                item.standard === 'Token-2022'
                                  ? 'bg-sky-500/15 text-sky-400'
                                  : 'bg-white/[0.06] text-zinc-300'
                              }`}
                            >
                              {item.standard}
                            </span>
                          </td>
                          <td className="py-2.5 px-2">
                            <div className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-300">
                              <span>{item.ata.slice(0, 8)}...{item.ata.slice(-6)}</span>
                              <button
                                type="button"
                                onClick={() => copyText('ATA Copied', item.ata)}
                                className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-white cursor-pointer"
                                title="Copy ATA address"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-2">
                            {item.exists ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 text-[10px] font-bold">
                                READY
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10px] font-bold">
                                MISSING
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            {!item.exists ? (
                              <button
                                type="button"
                                disabled={ataInitBusy || cluster !== 'mainnet-beta'}
                                onClick={() => handleInitializeAtas([item])}
                                className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-white text-[11px] font-bold cursor-pointer disabled:opacity-40"
                              >
                                Init
                              </button>
                            ) : (
                              <span className="text-[11px] text-zinc-500">On-chain</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 4: WAITLIST & GATE
           =================================================================== */}
        {activeTab === 'waitlist' && (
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
              {/* Issue Invite Code */}
              <div className="lg:col-span-5">
                <div className="bitmae-surface rounded-xl p-4 space-y-3 h-full">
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
              </div>

              {/* Codes Inventory */}
              <div className="lg:col-span-7">
                <div className="bitmae-surface rounded-xl p-4 space-y-2.5 max-h-60 overflow-y-auto thin-scrollbar h-full">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase text-zinc-400">
                    <span>Invite Codes ({waitlistData?.codes?.length || 0})</span>
                    <span>{waitlistData?.stats?.redeemedCount || 0} Redeemed</span>
                  </div>
                  {(waitlistData?.codes || []).length === 0 ? (
                    <div className="text-xs text-zinc-500 py-6 text-center">No invite codes created yet.</div>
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
                            onClick={() => copyText('Copied Code', c.code)}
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
            </div>

            {/* Full Ranked Waitlist Applicants Table */}
            <div className="bitmae-surface rounded-xl p-4 space-y-3.5 tabular-nums">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <Users className="w-4 h-4 text-zinc-300" />
                  <span className="font-bold text-white">
                    Waitlist Submissions ({waitlistData?.stats?.totalApplicants || waitlistStatusCounts.all})
                  </span>
                  <span className="text-[11px] font-mono text-zinc-400">
                    · {waitlistData?.stats?.approvedCount || waitlistStatusCounts.approved} Approved
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={filteredApplicants.length === 0}
                    onClick={() => {
                      const csv = buildWaitlistCsv(filteredApplicants);
                      downloadCsvFile(csv, `bitmae-waitlist-${new Date().toISOString().slice(0, 10)}.csv`);
                      pushToast(
                        'Waitlist CSV Exported',
                        `${filteredApplicants.length} applicant${filteredApplicants.length === 1 ? '' : 's'} exported`,
                        'success'
                      );
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV ({filteredApplicants.length})</span>
                  </button>
                </div>
              </div>

              {/* Filter & Search Toolbar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {[
                    { id: 'all', label: `All (${waitlistStatusCounts.all})` },
                    { id: 'queued', label: `Queued (${waitlistStatusCounts.queued})` },
                    { id: 'approved', label: `Approved (${waitlistStatusCounts.approved})` },
                    { id: 'rejected', label: `Rejected (${waitlistStatusCounts.rejected})` }
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setWaitlistStatusFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                        waitlistStatusFilter === f.id
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'bg-white/[0.05] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="relative sm:w-64">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={waitlistSearch}
                    onChange={(e) => setWaitlistSearch(e.target.value)}
                    placeholder="Search email, @handle, wallet, code..."
                    className="w-full bitmae-input pl-8 pr-3 py-1.5 rounded-xl text-[11px] text-white placeholder-zinc-500"
                  />
                </div>
              </div>

              {filteredApplicants.length === 0 ? (
                <div className="text-xs text-zinc-500 py-10 text-center">
                  {(waitlistData?.applicants || []).length === 0
                    ? 'No waitlist applications recorded yet.'
                    : 'No applicants match the current filter.'}
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto thin-scrollbar max-h-[520px]">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead>
                        <tr className="text-[10px] uppercase tracking-wider text-zinc-500 border-b border-white/[0.06]">
                          <th className="py-2 px-2 font-semibold">#</th>
                          <th className="py-2 px-2 font-semibold">Email / Social</th>
                          <th className="py-2 px-2 font-semibold">Wallet</th>
                          <th className="py-2 px-2 font-semibold">Profile / Vol</th>
                          <th className="py-2 px-2 font-semibold">Venue</th>
                          <th className="py-2 px-2 font-semibold text-right">Score / Refs</th>
                          <th className="py-2 px-2 font-semibold">Status / Code</th>
                          <th className="py-2 px-2 font-semibold">Joined</th>
                          <th className="py-2 px-2 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04]">
                        {filteredApplicants.map((app) => (
                          <tr key={app.id} className="hover:bg-white/[0.025] transition-colors">
                            <td className="py-2.5 px-2 font-mono text-zinc-400">#{app.position}</td>
                            <td className="py-2.5 px-2 max-w-[210px]">
                              <div className="font-semibold text-white truncate" title={app.email}>
                                {app.email}
                              </div>
                              {app.twitterHandle && (
                                <div className="text-[10px] text-zinc-400 truncate">{app.twitterHandle}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 font-mono text-zinc-300">
                              {app.wallet ? (
                                <button
                                  type="button"
                                  onClick={() => copyText('Wallet Copied', app.wallet)}
                                  className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                                  title={app.wallet}
                                >
                                  <span>{app.wallet.slice(0, 5)}...{app.wallet.slice(-4)}</span>
                                  <Copy className="w-2.5 h-2.5 text-zinc-500" />
                                </button>
                              ) : (
                                <span className="text-zinc-600">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-2">
                              <div className="text-zinc-200 font-semibold">{app.role}</div>
                              <div className="text-[10px] font-mono text-zinc-400">{app.monthlyVolumeBand}</div>
                            </td>
                            <td className="py-2.5 px-2 text-zinc-300">{app.primaryVenue}</td>
                            <td className="py-2.5 px-2 text-right font-mono">
                              <div className="font-bold text-white">{app.priorityScore}</div>
                              <div className="text-[10px] text-zinc-400">
                                {app.referralsCount} ref{app.referralsCount === 1 ? '' : 's'}
                                {app.referredByCode ? ` · via ${app.referredByCode}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-2">
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-mono uppercase ${
                                  app.status === 'approved'
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : app.status === 'rejected'
                                      ? 'bg-rose-500/15 text-rose-300'
                                      : 'bg-white/[0.08] text-zinc-200'
                                }`}
                              >
                                {app.status}
                              </span>
                              {app.assignedInviteCode && (
                                <div className="text-[10px] font-mono text-zinc-300 mt-0.5">{app.assignedInviteCode}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-[10px] font-mono text-zinc-400 whitespace-nowrap">
                              {app.createdAt ? new Date(app.createdAt).toLocaleDateString() : '—'}
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                {(app.status === 'queued' || app.status === 'rejected') && (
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
                                      className="px-2 py-1 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-[10px] font-bold cursor-pointer"
                                    >
                                      {busyWaitlistAction === `approve:${app.id}` ? '...' : 'Approve'}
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
                                )}
                                {app.assignedInviteCode && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => copyText('Code Copied', app.assignedInviteCode)}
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
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards */}
                  <div className="md:hidden space-y-2 max-h-[460px] overflow-y-auto thin-scrollbar pr-1">
                    {filteredApplicants.map((app) => (
                      <div key={app.id} className="bitmae-input rounded-xl px-3.5 py-2.5 flex flex-col gap-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[11px] text-zinc-400">#{app.position}</span>
                              <span className="font-semibold text-white truncate">{app.email}</span>
                            </div>
                            <div className="text-[10px] text-zinc-400 flex flex-wrap gap-x-2">
                              {app.twitterHandle && <span>{app.twitterHandle}</span>}
                              <span>{app.role}</span>
                              <span className="font-mono text-zinc-200">{app.monthlyVolumeBand}</span>
                              <span>· {app.primaryVenue}</span>
                            </div>
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono uppercase shrink-0 ${
                              app.status === 'approved'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : app.status === 'rejected'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : 'bg-white/[0.08] text-zinc-200'
                            }`}
                          >
                            {app.status}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-zinc-400">
                          <div>
                            Score {app.priorityScore} · Refs {app.referralsCount}
                            {app.wallet ? ` · ${app.wallet.slice(0, 5)}...${app.wallet.slice(-4)}` : ''}
                            {app.assignedInviteCode ? ` · ${app.assignedInviteCode}` : ''}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {(app.status === 'queued' || app.status === 'rejected') && (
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
                                className="px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-950 font-bold cursor-pointer"
                              >
                                {busyWaitlistAction === `approve:${app.id}` ? '...' : 'Approve'}
                              </button>
                            )}
                            {app.assignedInviteCode && (
                              <button
                                type="button"
                                onClick={() => copyText('Code Copied', app.assignedInviteCode)}
                                className="p-1.5 rounded-lg bg-white/[0.06] text-zinc-300 cursor-pointer"
                                title="Copy assigned code"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 5: COMPLIANCE (CEDEFI GOVERNANCE & KYC OVERRIDES)
           =================================================================== */}
        {activeTab === 'compliance' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
        )}

        {/* Markets & Alerts Tab */}
        {activeTab === 'alerts' && (() => {
          const allCatalogRows = Array.isArray(alertsData?.catalogRows) ? alertsData.catalogRows : [];
          const filteredCatalogRows = allCatalogRows.filter((r) => {
            if (catalogFilter === 'active') return r.status === 'active';
            if (catalogFilter === 'new') return r.isNew;
            if (catalogFilter === 'delisted') return r.status === 'delisted';
            return true;
          });
          const adminNotifs = Array.isArray(alertsData?.notifications) ? alertsData.notifications : [];
          const webhooks = alertsData?.webhooks || { telegramConfigured: false, discordConfigured: false };

          const handleSyncCatalog = async () => {
            setBusyAlertsAction('sync');
            try {
              const out = await adminManageNotificationsSigned({ wallet, action: 'sync_catalog' });
              await loadOverview();
              if (out?.seeded) {
                pushToast('Catalog Baseline Seeded', `Tracking ${out.activeCount} active perpetual markets.`, 'success');
              } else if (out?.skipped) {
                pushToast('Catalog Sync Skipped', out.reason || 'Upstream catalog returned insufficient rows.', 'info');
              } else {
                pushToast(
                  'Catalog Synced',
                  `Active: ${out.activeCount} · Listed: ${out.listed?.length || 0} · Delisted: ${out.delisted?.length || 0}`,
                  'success'
                );
              }
            } catch (err) {
              pushToast('Catalog Sync Failed', formatUserError(err), 'error');
            } finally {
              setBusyAlertsAction('');
            }
          };

          const handleTestWebhook = async () => {
            setBusyAlertsAction('webhook');
            try {
              const out = await adminManageNotificationsSigned({ wallet, action: 'test_webhook' });
              if (!out?.webhook?.configured) {
                pushToast('No Webhook Configured', 'Set TELEGRAM_BOT_TOKEN + TELEGRAM_ADMIN_CHAT_ID or DISCORD_WEBHOOK_URL in Cloudflare secrets.', 'info');
              } else if (out.webhook.ok) {
                pushToast('Test Webhook Sent', 'Check your Telegram/Discord admin channel.', 'success');
              } else {
                pushToast('Webhook Failed', out.webhook.telegram?.error || out.webhook.discord?.error || 'Delivery failed', 'error');
              }
            } catch (err) {
              pushToast('Webhook Error', formatUserError(err), 'error');
            } finally {
              setBusyAlertsAction('');
            }
          };

          const handlePublishAnnouncement = async (e) => {
            e.preventDefault();
            if (!annTitle.trim() || !annBody.trim()) return;
            setBusyAlertsAction('publish');
            try {
              await adminManageNotificationsSigned({
                wallet,
                action: 'create_announcement',
                payload: {
                  title: annTitle.trim(),
                  body: annBody.trim(),
                  severity: annSeverity,
                  marketId: annMarketId.trim().toUpperCase(),
                  showBanner: annShowBanner,
                  sendWebhook: annSendWebhook
                }
              });
              setAnnTitle('');
              setAnnBody('');
              setAnnMarketId('');
              setAnnShowBanner(false);
              setAnnSendWebhook(false);
              await loadOverview();
              pushToast('Announcement Published', 'Visible immediately in the Notification Center.', 'success');
            } catch (err) {
              pushToast('Publish Failed', formatUserError(err), 'error');
            } finally {
              setBusyAlertsAction('');
            }
          };

          const handleToggleNotif = async (notif) => {
            setBusyAlertsAction(`toggle-${notif.id}`);
            try {
              await adminManageNotificationsSigned({
                wallet,
                action: 'toggle_notification',
                payload: { id: notif.id, active: !notif.active }
              });
              await loadOverview();
              pushToast(notif.active ? 'Notification Archived' : 'Notification Restored', notif.title, 'success');
            } catch (err) {
              pushToast('Update Failed', formatUserError(err), 'error');
            } finally {
              setBusyAlertsAction('');
            }
          };

          return (
            <div className="space-y-4">
              {/* Catalog Sync & Webhook Status Card */}
              <div className="bitmae-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-extrabold text-white">Market Catalog Tracker &amp; Webhooks</h2>
                    <p className="text-[11px] text-zinc-400">
                      Automated diff runs every 15 minutes via Cloudflare Cron with 2-strike delisting confirmation.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAlertsAction === 'sync'}
                      onClick={handleSyncCatalog}
                      className="px-3 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyAlertsAction === 'sync' ? 'animate-spin' : ''}`} />
                      <span>{busyAlertsAction === 'sync' ? 'Syncing...' : 'Sync Catalog Now'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAlertsAction === 'webhook'}
                      onClick={handleTestWebhook}
                      className="px-3 py-2 rounded-xl bitmae-surface hover:bg-white/[0.1] text-zinc-100 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{busyAlertsAction === 'webhook' ? 'Sending...' : 'Send Test Webhook'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs tabular-nums">
                  <div className="bitmae-surface rounded-xl p-3">
                    <div className="text-[10px] text-zinc-500">Active Perps</div>
                    <div className="text-base font-extrabold text-white">{alertsData?.catalogSummary?.activeCount ?? 0}</div>
                  </div>
                  <div className="bitmae-surface rounded-xl p-3">
                    <div className="text-[10px] text-zinc-500">New (7d)</div>
                    <div className="text-base font-extrabold text-emerald-400">{alertsData?.newSymbols?.length ?? 0}</div>
                  </div>
                  <div className="bitmae-surface rounded-xl p-3">
                    <div className="text-[10px] text-zinc-500">Delisted</div>
                    <div className="text-base font-extrabold text-amber-300">{alertsData?.catalogSummary?.delistedCount ?? 0}</div>
                  </div>
                  <div className="bitmae-surface rounded-xl p-3">
                    <div className="text-[10px] text-zinc-500">Telegram Bot</div>
                    <div className={`text-xs font-bold mt-1 ${webhooks.telegramConfigured ? 'text-emerald-400' : 'text-zinc-500'}`}>
                      {webhooks.telegramConfigured ? 'Configured' : 'Not Set'}
                    </div>
                  </div>
                  <div className="bitmae-surface rounded-xl p-3">
                    <div className="text-[10px] text-zinc-500">Discord Hook</div>
                    <div className={`text-xs font-bold mt-1 ${webhooks.discordConfigured ? 'text-emerald-400' : 'text-zinc-500'}`}>
                      {webhooks.discordConfigured ? 'Configured' : 'Not Set'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Publish Global Announcement */}
                <form onSubmit={handlePublishAnnouncement} className="lg:col-span-5 bitmae-card rounded-2xl p-5 space-y-3 text-xs">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-zinc-200" />
                    <h3 className="text-sm font-extrabold text-white">Publish Announcement</h3>
                  </div>
                  <input
                    type="text"
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="Title (e.g. Zero Maker Fee Week)"
                    maxLength={140}
                    className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
                  />
                  <textarea
                    value={annBody}
                    onChange={(e) => setAnnBody(e.target.value)}
                    placeholder="Short announcement body shown in the Notification Inbox and optional banner..."
                    rows={3}
                    maxLength={600}
                    className="w-full bitmae-input px-3 py-2 rounded-xl text-white resize-none"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={annSeverity}
                      onChange={(e) => setAnnSeverity(e.target.value)}
                      className="bitmae-input px-2.5 py-2 rounded-xl text-white"
                    >
                      <option value="info" className="bg-[#0b0d12]">Info</option>
                      <option value="success" className="bg-[#0b0d12]">Success</option>
                      <option value="warning" className="bg-[#0b0d12]">Warning</option>
                      <option value="critical" className="bg-[#0b0d12]">Critical</option>
                    </select>
                    <input
                      type="text"
                      value={annMarketId}
                      onChange={(e) => setAnnMarketId(e.target.value)}
                      placeholder="Market ID (e.g. SOL-PERP)"
                      className="bitmae-input px-2.5 py-2 rounded-xl text-white uppercase"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-300">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={annShowBanner} onChange={(e) => setAnnShowBanner(e.target.checked)} className="accent-zinc-200" />
                      <span>Pin as Top Banner</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={annSendWebhook} onChange={(e) => setAnnSendWebhook(e.target.checked)} className="accent-zinc-200" />
                      <span>Send to Telegram / Discord</span>
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={busyAlertsAction === 'publish' || !annTitle.trim() || !annBody.trim()}
                    className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {busyAlertsAction === 'publish' ? 'Sign in Wallet...' : 'Publish Announcement'}
                  </button>
                </form>

                {/* Notifications & Listing Changelog */}
                <div className="lg:col-span-7 bitmae-card rounded-2xl p-5 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-white">Listing &amp; Notification Changelog ({adminNotifs.length})</h3>
                  </div>
                  <div className="space-y-2 max-h-80 overflow-y-auto thin-scrollbar">
                    {adminNotifs.length === 0 ? (
                      <div className="bitmae-surface rounded-xl py-8 text-center text-zinc-500">
                        No notifications recorded yet. Listings, delistings, and announcements appear here.
                      </div>
                    ) : (
                      adminNotifs.map((n) => (
                        <div key={n.id} className={`bitmae-surface rounded-xl p-3 flex items-start justify-between gap-3 ${!n.active ? 'opacity-55' : ''}`}>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                n.kind === 'listing' ? 'bg-emerald-500/15 text-emerald-400'
                                : n.kind === 'delisting' ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-white/[0.08] text-zinc-200'
                              }`}>
                                {n.kind}
                              </span>
                              {n.showBanner && (
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.1] text-[9px] font-bold text-white uppercase">
                                  Banner
                                </span>
                              )}
                              <span className="font-bold text-white">{n.title}</span>
                            </div>
                            <div className="text-[11px] text-zinc-400">{n.body}</div>
                            <div className="text-[10px] text-zinc-500">
                              {new Date(n.createdAt).toLocaleString()} · {n.createdBy === 'system' ? 'Auto Cron' : `${n.createdBy.slice(0, 6)}...`}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busyAlertsAction === `toggle-${n.id}`}
                            onClick={() => handleToggleNotif(n)}
                            className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-zinc-200 cursor-pointer shrink-0"
                          >
                            {n.active ? 'Archive' : 'Restore'}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Tracked Catalog State Table */}
              <div className="bitmae-card rounded-2xl p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-white">Tracked Market Catalog ({filteredCatalogRows.length})</h3>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0e1017] text-[11px] font-bold">
                    {[
                      { id: 'all', label: 'All' },
                      { id: 'active', label: 'Active' },
                      { id: 'new', label: 'New' },
                      { id: 'delisted', label: 'Delisted' }
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setCatalogFilter(f.id)}
                        className={`px-2.5 py-1 rounded-md cursor-pointer ${
                          catalogFilter === f.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto max-h-96 overflow-y-auto thin-scrollbar">
                  <table className="w-full text-left text-[11px] tabular-nums">
                    <thead>
                      <tr className="text-zinc-500 font-medium border-b border-white/[0.05]">
                        <th className="py-2 px-2">Symbol</th>
                        <th className="py-2 px-2">Status</th>
                        <th className="py-2 px-2">Max Lev</th>
                        <th className="py-2 px-2">Tick / Lot</th>
                        <th className="py-2 px-2">Missed Polls</th>
                        <th className="py-2 px-2">First Seen</th>
                        <th className="py-2 px-2 text-right">Delisted</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {filteredCatalogRows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-zinc-500">
                            No tracked markets match this filter yet. Click Sync Catalog Now to seed the baseline.
                          </td>
                        </tr>
                      ) : (
                        filteredCatalogRows.map((row) => (
                          <tr key={row.symbol} className="hover:bg-white/[0.02]">
                            <td className="py-2 px-2 font-bold text-white">{row.symbol}</td>
                            <td className="py-2 px-2">
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                row.status === 'delisted'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : row.isNew
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-white/[0.07] text-zinc-300'
                              }`}>
                                {row.status === 'delisted' ? 'Delisted' : row.isNew ? 'New' : 'Active'}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-zinc-200">{row.maxLeverage > 0 ? `${row.maxLeverage}x` : '—'}</td>
                            <td className="py-2 px-2 text-zinc-400">{row.tickSize || '—'} / {row.lotSize || '—'}</td>
                            <td className="py-2 px-2 text-zinc-400">{row.missedPolls}</td>
                            <td className="py-2 px-2 text-zinc-400">{row.firstSeenAt ? new Date(row.firstSeenAt).toLocaleDateString() : '—'}</td>
                            <td className="py-2 px-2 text-right text-zinc-500">{row.delistedAt ? new Date(row.delistedAt).toLocaleDateString() : '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
