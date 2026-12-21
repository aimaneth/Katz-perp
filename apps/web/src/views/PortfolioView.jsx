import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useBitmae } from '../context/BitmaeContext';
import {
  formatCompactUsd,
  formatPrice,
  formatSignedUsd,
  formatUsd,
  truncatePubkey
} from '../lib/format';
import { formatUserError } from '../lib/errors';
import { buildPortfolioSummary } from '../lib/portfolioValuation';
import { loadLocalSpotSwaps, mergeSpotSwaps } from '../lib/spotHistory';
import {
  fetchSpotSwapsApi,
  getCachedSpotCatalog,
  linkSecondaryWalletApi,
  requestComplianceUpgradeApi,
  signLinkWalletProof,
  unlinkSecondaryWalletApi,
  updateAccountProfileApi
} from '../lib/platformApi';
import {
  connectExtensionWallet,
  discoverSolanaWallets,
  subscribeSolanaWallets
} from '../lib/walletStandard';
import { CoinIcon } from '../components/ui/BitmaeMark';
import { PortfolioAllocationCard } from '../components/portfolio/PortfolioAllocationCard';
import { PortfolioAssetsSection } from '../components/portfolio/PortfolioAssetsSection';
import { PortfolioAnalyticsCard } from '../components/portfolio/PortfolioAnalyticsCard';
import { handleHoloPointerMove } from '../components/landing/HoloVisuals';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Link2,
  RefreshCw,
  Shield,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Zap
} from 'lucide-react';

const HIDE_BALANCES_KEY = 'bitmae_hide_balances_v1';

const PORTFOLIO_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'assets', label: 'Assets' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'referrals', label: 'Referrals' },
  { id: 'security', label: 'Security' }
];

export const PortfolioView = () => {
  const {
    wallet,
    setIsConnectModalOpen,
    disconnectWallet,
    portfolioStats,
    collateral,
    collateralValuation,
    prices,
    sessionKey,
    setIsSessionModalOpen,
    revokeSessionKey,
    isDelegatedEr,
    toggleEphemeralDelegation,
    openDepositModal,
    livePositions,
    mainnetBalances,
    driftAccount,
    mainnetDelegate,
    revokeMainnetDelegate,
    referrerWallet,
    referralLink,
    copyReferralLink,
    platformConfig,
    accountProfile,
    refreshAccountProfile,
    siwsSession,
    signInWithSolana,
    signOutSiws,
    spotBalances,
    refreshSpotBalances,
    openSpotMarket,
    referralStats,
    bindReferrerWallet,
    syncTraderLeaderboardStats,
    setActiveView,
    setActiveMarketId,
    approveMainnetBuilder,
    revokeMainnetBuilder,
    isMainnetLive,
    isMainnetDrift,
    isMainnetJupiter,
    clusterConfig,
    refreshMainnetState,
    pushToast,
    theme,
    tradeHistory,
    fundingHistory,
    mainnetFundingHistory
  } = useBitmae();

  const pendingRef = !referralStats?.referrerWallet
    ? (referrerWallet || referralStats?.suggestedReferrerWallet || '')
    : '';
  const [activeTab, setActiveTab] = useState('overview');
  const [hideBalances, setHideBalances] = useState(() => {
    if (typeof localStorage === 'undefined') return false;
    try {
      return localStorage.getItem(HIDE_BALANCES_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [spotSwaps, setSpotSwaps] = useState([]);
  const [refInput, setRefInput] = useState(pendingRef);
  const [bindingRef, setBindingRef] = useState(false);

  // Unified Account & CeDeFi Verification states
  const [handleInput, setHandleInput] = useState('');
  const [countryInput, setCountryInput] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [showManualLink, setShowManualLink] = useState(false);
  const [installedWallets, setInstalledWallets] = useState(() =>
    discoverSolanaWallets().filter((w) => w.installed)
  );
  const [guidedBusyId, setGuidedBusyId] = useState('');
  const [sameAccountHint, setSameAccountHint] = useState('');
  const [pendingProof, setPendingProof] = useState(null);
  const [secWallet, setSecWallet] = useState('');
  const [secLabel, setSecLabel] = useState('Trading Vault');
  const [secTimestamp, setSecTimestamp] = useState(() => String(Date.now()));
  const [secSig, setSecSig] = useState('');
  const [linkingWallet, setLinkingWallet] = useState(false);
  const [showKycForm, setShowKycForm] = useState(false);
  const [kycProvider, setKycProvider] = useState('sas');
  const [kycTierTarget, setKycTierTarget] = useState('1');
  const [kycPda, setKycPda] = useState('');
  const [submittingKyc, setSubmittingKyc] = useState(false);
  const [showAudit, setShowAudit] = useState(false);

  useEffect(() => {
    if (pendingRef) setRefInput((prev) => prev || pendingRef);
  }, [pendingRef]);

  useEffect(() => {
    if (accountProfile?.account) {
      setHandleInput(accountProfile.account.handle || '');
      setCountryInput(accountProfile.account.jurisdictionCountry || '');
    }
  }, [accountProfile?.account?.accountId]);

  useEffect(() => {
    if (!showLinkForm) {
      setSameAccountHint('');
      setPendingProof(null);
      setShowManualLink(false);
      return undefined;
    }
    const refresh = () => setInstalledWallets(discoverSolanaWallets().filter((w) => w.installed));
    refresh();
    return subscribeSolanaWallets(refresh);
  }, [showLinkForm]);

  const acct = accountProfile?.account || null;
  const linkedWallets = accountProfile?.wallets || [];
  const auditRows = accountProfile?.auditLog || [];
  const activePolicy = accountProfile?.compliancePolicy || platformConfig?.compliancePolicy;
  const isLight = theme === 'light';

  const summary = useMemo(
    () =>
      buildPortfolioSummary({
        isMainnetLive,
        isMainnetDrift,
        isMainnetJupiter,
        portfolioStats,
        collateral,
        collateralValuation,
        mainnetBalances,
        spotBalances,
        prices,
        livePositions,
        isLight
      }),
    [
      isMainnetLive,
      isMainnetDrift,
      isMainnetJupiter,
      portfolioStats,
      collateral,
      collateralValuation,
      mainnetBalances,
      spotBalances,
      prices,
      livePositions,
      isLight
    ]
  );

  const maskUsd = (val, signed = false) => {
    if (hideBalances) return '••••••';
    return signed ? formatSignedUsd(val) : formatUsd(val);
  };

  const toggleHideBalances = () => {
    setHideBalances((prev) => {
      const next = !prev;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(HIDE_BALANCES_KEY, next ? '1' : '0');
        } catch {}
      }
      return next;
    });
  };

  const handleCopyWalletAddress = async () => {
    if (!wallet.address) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopiedAddr(true);
      setTimeout(() => setCopiedAddr(false), 1800);
      pushToast('Address Copied', truncatePubkey(wallet.address, 6, 6), 'info');
    } catch {
      pushToast('Wallet Address', wallet.address, 'info');
    }
  };

  const loadSpotSwaps = useCallback(async () => {
    if (!wallet.isConnected || !wallet.address) {
      setSpotSwaps([]);
      return;
    }
    const localRows = loadLocalSpotSwaps(wallet.address);
    const catalog = getCachedSpotCatalog();
    setSpotSwaps((prev) => mergeSpotSwaps(prev.filter((r) => r.verified), localRows, catalog));
    try {
      const res = await fetchSpotSwapsApi(wallet.address, 100);
      setSpotSwaps(mergeSpotSwaps(res?.swaps || [], localRows, catalog));
    } catch {
      setSpotSwaps(mergeSpotSwaps([], localRows, catalog));
    }
  }, [wallet.isConnected, wallet.address]);

  useEffect(() => {
    loadSpotSwaps();
  }, [loadSpotSwaps]);

  const handleRefreshAll = async () => {
    if (!wallet.isConnected || refreshing) return;
    setRefreshing(true);
    try {
      await Promise.allSettled([
        refreshSpotBalances?.(),
        refreshMainnetState?.(),
        refreshAccountProfile?.(),
        loadSpotSwaps()
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!wallet.isConnected) return;
    setSavingProfile(true);
    try {
      await updateAccountProfileApi({
        wallet,
        handle: handleInput.trim(),
        jurisdictionCountry: countryInput.trim().toUpperCase()
      });
      await refreshAccountProfile();
      pushToast('Account Updated', 'Handle and residency profile saved.', 'success');
    } catch (err) {
      pushToast('Profile Update Failed', formatUserError(err), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleGuidedWalletPick = async (entry) => {
    if (!wallet.isConnected) return;
    setGuidedBusyId(entry.id);
    setSameAccountHint('');
    setPendingProof(null);
    try {
      const conn = await connectExtensionWallet(entry);
      if (!conn?.address) {
        throw new Error(`Could not read account address from ${entry.name}.`);
      }
      if (conn.address === wallet.address) {
        setSameAccountHint(
          `Returned your active primary wallet (${truncatePubkey(wallet.address)}). Switch to your second account inside ${entry.name} and click Retry, or pick another installed wallet.`
        );
        return;
      }
      if (linkedWallets.some((w) => w.wallet === conn.address)) {
        pushToast('Already Linked', `${truncatePubkey(conn.address)} is already linked to this account.`, 'info');
        return;
      }

      const proof = await signLinkWalletProof({
        secondaryWalletObj: conn,
        primaryWalletAddress: wallet.address
      });

      const label = secLabel.trim() || `${entry.name} Secondary`;
      const sameExtension = entry.id === wallet.id;
      if (sameExtension && !siwsSession.active) {
        setPendingProof({
          ...proof,
          label,
          extensionName: entry.name
        });
        pushToast('Step 2 Ready', `Switch back to Primary in ${entry.name} and click Complete Link.`, 'info');
        return;
      }

      await linkSecondaryWalletApi({
        wallet,
        ...proof,
        label,
        custodyType: 'self_custody'
      });
      await refreshAccountProfile();
      setShowLinkForm(false);
      setPendingProof(null);
      pushToast('Wallet Linked', `${truncatePubkey(conn.address)} merged into VIP volume & account.`, 'success');
    } catch (err) {
      pushToast('Guided Link Failed', formatUserError(err), 'error');
    } finally {
      setGuidedBusyId('');
    }
  };

  const handleFinalizePendingLink = async () => {
    if (!pendingProof || !wallet.isConnected) return;
    setLinkingWallet(true);
    try {
      await linkSecondaryWalletApi({
        wallet,
        secondaryWallet: pendingProof.secondaryWallet,
        secondaryTimestamp: pendingProof.secondaryTimestamp,
        secondarySignature: pendingProof.secondarySignature,
        label: pendingProof.label || 'Linked Wallet',
        custodyType: 'self_custody'
      });
      await refreshAccountProfile();
      setPendingProof(null);
      setShowLinkForm(false);
      pushToast('Wallet Linked', '30d VIP volume now aggregates across linked wallets.', 'success');
    } catch (err) {
      pushToast('Complete Link Failed', formatUserError(err), 'error');
    } finally {
      setLinkingWallet(false);
    }
  };

  const handleCopyManualLinkPayload = async () => {
    const freshTs = Date.now();
    setSecTimestamp(String(freshTs));
    const targetAddr = secWallet.trim() || '<secondaryWalletPubkey>';
    const payload = `BITMAE_AUTH_V1|link_wallet|${targetAddr}|${freshTs}|{"primaryWallet":"${wallet.address}"}`;
    try {
      await navigator.clipboard.writeText(payload);
      pushToast('Auth String Copied', 'Sign this exact message with your secondary wallet.', 'info');
    } catch {
      pushToast('Auth String Ready', payload, 'info');
    }
  };

  const handleLinkWallet = async (e) => {
    e.preventDefault();
    if (!wallet.isConnected) return;
    setLinkingWallet(true);
    try {
      await linkSecondaryWalletApi({
        wallet,
        secondaryWallet: secWallet.trim(),
        secondaryTimestamp: Number(secTimestamp),
        secondarySignature: secSig.trim(),
        label: secLabel.trim() || 'Linked Wallet',
        custodyType: 'self_custody'
      });
      await refreshAccountProfile();
      setShowLinkForm(false);
      setSecWallet('');
      setSecSig('');
      pushToast('Wallet Linked', '30d VIP volume now aggregates across linked wallets.', 'success');
    } catch (err) {
      pushToast('Link Wallet Failed', formatUserError(err), 'error');
    } finally {
      setLinkingWallet(false);
    }
  };

  const handleUnlinkWallet = async (targetWallet) => {
    try {
      await unlinkSecondaryWalletApi({ wallet, targetWallet });
      await refreshAccountProfile();
      pushToast('Wallet Unlinked', truncatePubkey(targetWallet), 'info');
    } catch (err) {
      pushToast('Unlink Failed', formatUserError(err), 'error');
    }
  };

  const handleSubmitKyc = async (e) => {
    e.preventDefault();
    setSubmittingKyc(true);
    try {
      await requestComplianceUpgradeApi({
        wallet,
        provider: kycProvider,
        targetTier: Number(kycTierTarget),
        jurisdictionCountry: countryInput.trim().toUpperCase(),
        attestationPda: kycPda.trim()
      });
      await refreshAccountProfile();
      setShowKycForm(false);
      pushToast('Verification Submitted', `Tier ${kycTierTarget} attestation queued (${kycProvider.toUpperCase()}).`, 'success');
    } catch (err) {
      pushToast('Verification Request Failed', formatUserError(err), 'error');
    } finally {
      setSubmittingKyc(false);
    }
  };

  const vipTierName = platformConfig?.userFeeProfile?.tier || 'Bronze';
  const isDelegatedActive = isMainnetDrift ? mainnetDelegate.active : !isMainnetJupiter && sessionKey.active;
  const securityReady = Boolean(isDelegatedActive || siwsSession.active);
  const holdingsCount = summary.allHoldings.length;

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-3 sm:px-5 pt-4 pb-24 md:pb-8 bg-[#07080b] select-none">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* CEX Hero Balance & Identity Header */}
        <div className="bitmae-card rounded-2xl p-4 sm:p-6 space-y-4">
          {/* Identity Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <div className="w-8 h-8 rounded-xl bitmae-surface flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4 text-zinc-200" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {wallet.isConnected ? (
                    <button
                      type="button"
                      onClick={handleCopyWalletAddress}
                      className="inline-flex items-center gap-1.5 text-sm font-extrabold text-white hover:text-zinc-200 tabular-nums cursor-pointer"
                      title="Copy Solana address"
                    >
                      <span>{truncatePubkey(wallet.address, 6, 6)}</span>
                      {copiedAddr ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-zinc-500" />
                      )}
                    </button>
                  ) : (
                    <span className="text-sm font-extrabold text-white">Portfolio &amp; Account</span>
                  )}

                  {wallet.isConnected && wallet.name && (
                    <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-semibold text-zinc-300">
                      {wallet.name}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-amber-300">
                    {vipTierName} VIP
                  </span>
                </div>
                <div className="text-[11px] text-zinc-500 truncate">
                  {acct?.handle ? `@${acct.handle} · ` : ''}
                  {isMainnetJupiter
                    ? 'Solana Mainnet Wallet'
                    : isMainnetDrift
                      ? 'Cross-Margin & Spot Account (Mainnet)'
                      : `Cross-Margin & Spot (${clusterConfig.shortLabel})`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleHideBalances}
                aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
                title={hideBalances ? 'Show balances' : 'Hide balances'}
                className="p-2 rounded-xl bitmae-surface text-zinc-300 hover:text-white cursor-pointer"
              >
                {hideBalances ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              {wallet.isConnected && (
                <>
                  <button
                    type="button"
                    onClick={handleRefreshAll}
                    aria-label="Refresh portfolio balances"
                    title="Refresh balances"
                    className="p-2 rounded-xl bitmae-surface text-zinc-300 hover:text-white cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${refreshing || spotBalances?.loading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={disconnectWallet}
                    className="px-3 py-2 rounded-xl bitmae-surface text-zinc-300 hover:text-white font-semibold text-xs cursor-pointer"
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Total Valuation & Quick Actions */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pt-1">
            <div className="space-y-1.5 tabular-nums">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Estimated Total Balance
              </div>
              <div className="flex flex-wrap items-baseline gap-3">
                <span className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                  {maskUsd(summary.totalBalanceUsd)}
                </span>
                <span
                  className={`text-xs font-bold ${
                    summary.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  uPnL {maskUsd(summary.unrealizedPnlUsd, true)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-400">
                <span>
                  Perp Equity: <strong className="text-zinc-200">{maskUsd(summary.perpEquityUsd)}</strong>
                </span>
                <span>
                  Spot Wallet: <strong className="text-zinc-200">{maskUsd(summary.spotTotalUsd)}</strong>
                </span>
                <span>
                  Open Positions: <strong className="text-zinc-200">{summary.openPositionsCount}</strong>
                </span>
              </div>
            </div>

            {wallet.isConnected ? (
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs">
                {!isMainnetJupiter ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openDepositModal('deposit')}
                      className="px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ArrowDownLeft className="w-3.5 h-3.5" />
                      <span>Deposit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openDepositModal('withdraw')}
                      className="px-4 py-2.5 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>Withdraw</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleRefreshAll}
                    className="px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    <span>Refresh Balances</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveView('trade')}
                  className="px-4 py-2.5 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Trade Perps</span>
                </button>
                <button
                  type="button"
                  onClick={() => openSpotMarket('NVDAx')}
                  className="px-4 py-2.5 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5 text-sky-400" />
                  <span>Spot Market</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setIsConnectModalOpen(true)}
                  className="px-5 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer"
                >
                  Connect Solana Wallet
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('markets')}
                  className="px-4 py-2.5 rounded-xl bitmae-surface text-zinc-200 hover:text-white font-bold cursor-pointer"
                >
                  Explore Markets
                </button>
              </div>
            )}
          </div>
        </div>

        {/* CEX Section Navigation Tabs */}
        <div
          className="flex items-center gap-1 p-1 rounded-xl bg-[#0e1017] overflow-x-auto no-scrollbar text-xs"
          role="tablist"
          aria-label="Account sections"
        >
          {PORTFOLIO_TABS.map((t) => {
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 rounded-lg font-bold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                  isActive ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{t.label}</span>
                {t.id === 'assets' && holdingsCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-white/[0.08] text-[10px] tabular-nums">
                    {holdingsCount}
                  </span>
                )}
                {t.id === 'security' && securityReady && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                )}
              </button>
            );
          })}
        </div>

        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="space-y-4">
            {/* 4-Stat CEX Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 tabular-nums">
              <div className="bitmae-card rounded-2xl p-3.5 sm:p-4 space-y-1">
                <div className="text-[11px] text-zinc-500">
                  {isMainnetJupiter ? 'Active Position Margin' : 'Perp Margin Equity'}
                </div>
                <div className="text-lg sm:text-xl font-extrabold text-white">
                  {maskUsd(isMainnetJupiter ? portfolioStats.totalMarginUsed : portfolioStats.equity)}
                </div>
                <div className="text-[11px] text-zinc-500">
                  Avail: {maskUsd(portfolioStats.availableBalance)}
                </div>
              </div>

              <div className="bitmae-card rounded-2xl p-3.5 sm:p-4 space-y-1">
                <div className="text-[11px] text-zinc-500">Spot Wallet Value</div>
                <div className="text-lg sm:text-xl font-extrabold text-white">
                  {maskUsd(summary.spotTotalUsd)}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {summary.spotHoldings.length} wallet asset{summary.spotHoldings.length === 1 ? '' : 's'}
                </div>
              </div>

              <div className="bitmae-card rounded-2xl p-3.5 sm:p-4 space-y-1">
                <div className="text-[11px] text-zinc-500">Open Perp Positions</div>
                <div
                  className={`text-lg sm:text-xl font-extrabold ${
                    summary.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {maskUsd(summary.unrealizedPnlUsd, true)}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {summary.openPositionsCount} open · {maskUsd(summary.positionsNotionalUsd)} size
                </div>
              </div>

              <div className="bitmae-card rounded-2xl p-3.5 sm:p-4 space-y-1">
                <div className="text-[11px] text-zinc-500">
                  {isMainnetJupiter ? 'Settlement Mode' : 'Margin Health (MMR)'}
                </div>
                <div className="text-lg sm:text-xl font-extrabold text-white">
                  {isMainnetJupiter
                    ? 'Atomic'
                    : `${Math.min(999, Number(portfolioStats.marginRatio || 100)).toFixed(1)}%`}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {vipTierName} · {platformConfig?.userFeeProfile?.effectiveBuilderFeeBps ?? platformConfig?.baseBuilderFeeBps ?? 5} bps fee
                </div>
              </div>
            </div>

            {/* Asset Allocation Donut + Open Positions Snapshot */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7">
                <PortfolioAllocationCard
                  summary={summary}
                  hideBalances={hideBalances}
                  isLight={isLight}
                  onDeposit={() =>
                    wallet.isConnected ? openDepositModal('deposit') : setIsConnectModalOpen(true)
                  }
                  onOpenSpot={() => openSpotMarket('NVDAx')}
                />
              </div>

              <div className="lg:col-span-5 bitmae-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs tabular-nums flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-zinc-400" />
                      <span className="text-sm font-bold text-white">Open Positions</span>
                      <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-bold text-zinc-300">
                        {livePositions.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveView('trade')}
                      className="text-emerald-400 hover:text-emerald-300 font-bold cursor-pointer"
                    >
                      Terminal →
                    </button>
                  </div>

                  {livePositions.length === 0 ? (
                    <div className="bitmae-surface rounded-xl p-5 text-center space-y-2">
                      <div className="font-bold text-zinc-200">No open perpetual positions</div>
                      <p className="text-[11px] text-zinc-500">
                        Trade 80+ crypto, tokenized stock, and FX perpetual markets with up to 50x cross-margin.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveView('trade')}
                        className="mt-1 px-4 py-1.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-[11px] cursor-pointer"
                      >
                        Open Perps Terminal →
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto thin-scrollbar">
                      {livePositions.map((pos, idx) => (
                        <button
                          key={pos.positionId || `${pos.marketId}-${idx}`}
                          type="button"
                          onClick={() => {
                            if (pos.marketId) setActiveMarketId(pos.marketId);
                            setActiveView('trade');
                          }}
                          className="w-full bitmae-surface rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-white flex items-center gap-1.5">
                              <span>{pos.pair || pos.marketId}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold leading-none ${
                                  pos.isLong
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-rose-500/15 text-rose-300'
                                }`}
                              >
                                {pos.isLong ? 'LONG' : 'SHORT'} {pos.leverage ? `${pos.leverage}x` : ''}
                              </span>
                            </div>
                            <div className="text-[10px] text-zinc-500 mt-0.5">
                              Size {maskUsd(pos.notionalUsd)} · Mark ${formatPrice(pos.markPrice || pos.entryPrice)}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div
                              className={`font-extrabold ${
                                pos.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {maskUsd(pos.unrealizedPnl, true)}
                            </div>
                            <div
                              className={`text-[10px] font-semibold ${
                                pos.roePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {hideBalances
                                ? '••••%'
                                : `${pos.roePct >= 0 ? '+' : ''}${Number(pos.roePct || 0).toFixed(2)}%`}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Compact Fee & Tier Footer */}
                <div className="bitmae-surface rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="text-zinc-300 truncate">
                      <strong className="text-white">{vipTierName}</strong> · 30d Vol{' '}
                      {formatCompactUsd(platformConfig?.userFeeProfile?.volume30d || 0)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('analytics')}
                    className="text-zinc-200 hover:text-white font-bold shrink-0 cursor-pointer"
                  >
                    PnL &amp; VIP →
                  </button>
                </div>
              </div>
            </div>

            {/* Compact Token Holdings Preview */}
            <PortfolioAssetsSection
              summary={summary}
              isConnected={wallet.isConnected}
              isMainnetJupiter={isMainnetJupiter}
              isMainnetDrift={isMainnetDrift}
              hideBalances={hideBalances}
              loading={refreshing || spotBalances?.loading}
              compact
              onRefresh={handleRefreshAll}
              onOpenSpot={openSpotMarket}
              onOpenTrade={() => setActiveView('trade')}
              onDeposit={() =>
                wallet.isConnected ? openDepositModal('deposit') : setIsConnectModalOpen(true)
              }
              onViewAll={() => setActiveTab('assets')}
            />
          </div>
        )}

        {/* ASSETS TAB */}
        {activeTab === 'assets' && (
          <div className="space-y-4">
            <PortfolioAssetsSection
              summary={summary}
              isConnected={wallet.isConnected}
              isMainnetJupiter={isMainnetJupiter}
              isMainnetDrift={isMainnetDrift}
              hideBalances={hideBalances}
              loading={refreshing || spotBalances?.loading}
              onRefresh={handleRefreshAll}
              onOpenSpot={openSpotMarket}
              onOpenTrade={() => setActiveView('trade')}
              onDeposit={() =>
                wallet.isConnected ? openDepositModal('deposit') : setIsConnectModalOpen(true)
              }
            />

            {!isMainnetJupiter && (
              <div className="bitmae-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white flex items-center gap-2">
                    <Layers className="w-4 h-4 text-zinc-400" />
                    <span>Weighted Multi-Collateral Margin Power</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => openDepositModal('deposit')}
                    className="text-emerald-400 hover:text-emerald-300 font-bold cursor-pointer"
                  >
                    Manage →
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {summary.perpHoldings.map((row) => (
                    <div key={row.id} className="bitmae-surface rounded-xl p-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CoinIcon symbol={row.symbol} size="w-6 h-6" />
                        <div>
                          <div className="font-bold text-white">{row.symbol}</div>
                          <div className="text-[10px] text-zinc-500">Risk Weight {row.riskWeight}</div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-white">
                          {hideBalances
                            ? `•••• ${row.symbol}`
                            : `${row.amount.toFixed(isMainnetDrift ? 4 : 2)} ${row.symbol}`}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {maskUsd(row.marginPowerUsd)} power
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ANALYTICS & VIP TIER TAB */}
        {activeTab === 'analytics' && (
          <div className="space-y-4">
            <PortfolioAnalyticsCard
              tradeHistory={tradeHistory}
              fundingHistory={isMainnetDrift || isMainnetJupiter ? mainnetFundingHistory : fundingHistory}
              spotSwaps={spotSwaps}
              theme={theme}
              onTradeClick={() => setActiveView('trade')}
              onExportNotice={(label) => pushToast('CSV Exported', label, 'success')}
            />

            <div
              onPointerMove={handleHoloPointerMove}
              className="bitmae-card bitmae-dither-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs tabular-nums"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-400" />
                  <span>VIP Fee Tier</span>
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">
                  {vipTierName} · {platformConfig?.userFeeProfile?.pointsMultiplier || 1}x Pts
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="bitmae-surface rounded-xl p-3">
                  <div className="text-[10px] text-zinc-500">Perp Builder Fee</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {platformConfig?.userFeeProfile?.effectiveBuilderFeeBps ?? platformConfig?.baseBuilderFeeBps ?? 5} bps
                  </div>
                </div>
                <div className="bitmae-surface rounded-xl p-3">
                  <div className="text-[10px] text-zinc-500">Spot Swap Fee</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {platformConfig?.userFeeProfile?.effectiveSwapFeeBps ?? platformConfig?.swapFeeBps ?? 20} bps
                  </div>
                </div>
                <div className="bitmae-surface rounded-xl p-3">
                  <div className="text-[10px] text-zinc-500">30d Volume</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {formatCompactUsd(platformConfig?.userFeeProfile?.volume30d || 0)}
                  </div>
                </div>
              </div>

              {platformConfig?.userFeeProfile?.nextTier && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>Next Tier: <strong className="text-zinc-200">{platformConfig.userFeeProfile.nextTier.name}</strong></span>
                    <span>Target {formatCompactUsd(platformConfig.userFeeProfile.nextTier.minVolumeUsd)}</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((platformConfig.userFeeProfile.volume30d || 0) /
                              Math.max(1, platformConfig.userFeeProfile.nextTier.minVolumeUsd)) *
                              100
                          )
                        )}%`
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => syncTraderLeaderboardStats()}
                  className="flex-1 py-2.5 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold cursor-pointer"
                >
                  Sync Tier &amp; Points
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('leaderboard')}
                  className="px-4 py-2.5 rounded-xl bitmae-surface text-zinc-300 hover:text-white font-semibold cursor-pointer"
                >
                  Ranks →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* REFERRALS TAB */}
        {activeTab === 'referrals' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs tabular-nums">
            <div
              onPointerMove={handleHoloPointerMove}
              className="lg:col-span-7 bitmae-card bitmae-dither-card rounded-2xl p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-zinc-400" />
                  <span>Referral Program</span>
                </span>
                {referralStats?.referrerWallet ? (
                  <span className="text-emerald-400 font-semibold">
                    {platformConfig?.referralInviteeDiscountPct ?? 10}% Off Active
                  </span>
                ) : pendingRef ? (
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-zinc-200 font-semibold">
                    Pending Bind
                  </span>
                ) : (
                  <span className="text-zinc-400 font-semibold">
                    {platformConfig?.referralKickbackPct ?? 20}% Kickback
                  </span>
                )}
              </div>

              <p className="text-zinc-400 leading-relaxed">
                Invite traders to earn <strong className="text-zinc-200">{platformConfig?.referralKickbackPct ?? 20}% fee kickback</strong> and Season XP, while invited friends receive an automatic{' '}
                <strong className="text-zinc-200">{platformConfig?.referralInviteeDiscountPct ?? 10}% fee discount</strong>.
              </p>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="bitmae-surface rounded-xl p-3">
                  <div className="text-[10px] text-zinc-500">Invited Traders</div>
                  <div className="text-base font-extrabold text-white mt-0.5">{referralStats?.invitedCount || 0}</div>
                </div>
                <div className="bitmae-surface rounded-xl p-3">
                  <div className="text-[10px] text-zinc-500">Ref Volume</div>
                  <div className="text-base font-extrabold text-white mt-0.5">
                    {formatCompactUsd(referralStats?.referredVolumeUsd || 0)}
                  </div>
                </div>
                <div className="bitmae-surface rounded-xl p-3">
                  <div className="text-[10px] text-zinc-500">Kickback Earned</div>
                  <div className="text-base font-extrabold text-emerald-400 mt-0.5">
                    {maskUsd(referralStats?.kickbackEarnedUsd || 0)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex-1 bitmae-surface rounded-xl px-3 py-2.5 text-[11px] text-zinc-300 truncate">
                  {referralLink || 'Connect wallet to generate personal ?ref= link'}
                </div>
                <button
                  type="button"
                  onClick={copyReferralLink}
                  className="px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer shrink-0"
                >
                  Copy Link
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 bitmae-card rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="text-sm font-bold text-white">Referrer Discount Binding</div>
              <p className="text-zinc-400 leading-relaxed">
                Enter a referrer Solana address or invite code (<code className="text-zinc-300">BM-XXXXXX</code>) to permanently unlock the{' '}
                {platformConfig?.referralInviteeDiscountPct ?? 10}% taker fee rebate on your account.
              </p>

              {wallet.isConnected ? (
                referralStats?.referrerWallet ? (
                  <div className="bitmae-surface rounded-xl p-3.5 space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                      Bound Referrer Wallet
                    </div>
                    <div className="text-sm font-extrabold text-emerald-400">
                      {truncatePubkey(referralStats.referrerWallet, 8, 8)}
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Fee rebate automatically applied to eligible perp and spot trades.
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 pt-1">
                    <input
                      type="text"
                      value={refInput}
                      onChange={(e) => setRefInput(e.target.value)}
                      placeholder="Referrer Solana wallet or BM-XXXXXX code..."
                      className="w-full bitmae-input px-3 py-2.5 rounded-xl text-[11px] text-white placeholder-zinc-500"
                    />
                    <button
                      type="button"
                      disabled={bindingRef || !refInput.trim()}
                      onClick={async () => {
                        setBindingRef(true);
                        try {
                          await bindReferrerWallet(refInput);
                        } finally {
                          setBindingRef(false);
                        }
                      }}
                      className={`w-full py-2.5 rounded-xl font-bold cursor-pointer disabled:opacity-50 ${
                        pendingRef && refInput.trim() === pendingRef
                          ? 'bg-zinc-100 hover:bg-white text-zinc-950'
                          : 'bitmae-surface text-zinc-100 hover:text-white'
                      }`}
                    >
                      {bindingRef
                        ? 'Binding...'
                        : pendingRef && refInput.trim() === pendingRef
                          ? 'Bind & Activate'
                          : 'Bind Referral Code'}
                    </button>
                  </div>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => setIsConnectModalOpen(true)}
                  className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer"
                >
                  Connect Wallet to Bind
                </button>
              )}
            </div>
          </div>
        )}

        {/* SECURITY, AGENT & UNIFIED IDENTITY TAB */}
        {activeTab === 'security' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            {/* Left Column: 1-Click Trading Agent + ER (Devnet) + CeDeFi Compliance */}
            <div className="space-y-4">
              <div className="bitmae-card rounded-2xl p-4 sm:p-5 space-y-3 tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white flex items-center gap-2">
                    <Shield className="w-4 h-4 text-zinc-400" />
                    <span>
                      {isMainnetDrift
                        ? '1-Click Trading Agent'
                        : isMainnetJupiter
                          ? 'Wallet Settlement'
                          : 'On-Chain Trade-Only SessionKey PDA'}
                    </span>
                  </span>
                  <span
                    className={`font-semibold ${
                      isDelegatedActive ? 'text-emerald-400' : 'text-zinc-500'
                    }`}
                  >
                    {isMainnetDrift
                      ? mainnetDelegate.active
                        ? 'Active'
                        : 'Inactive'
                      : isMainnetJupiter
                        ? 'Direct Wallet'
                        : sessionKey.active
                          ? 'Authorized'
                          : 'Inactive'}
                  </span>
                </div>

                {isMainnetJupiter || isMainnetDrift ? (
                  <div className="space-y-2.5">
                    <p className="text-zinc-400">
                      {isMainnetDrift
                        ? 'Cross-Margin orders settle via zero-gas signed messages or atomic on-chain settlement. Enable 1-Click Trading for zero wallet popups without granting withdrawal rights.'
                        : 'Orders settle atomically from your connected Solana wallet with zero intermediary custody.'}
                    </p>
                    {isMainnetDrift && mainnetDelegate.active && (
                      <div className="bitmae-surface rounded-xl p-3 space-y-1 text-[11px]">
                        <div className="flex justify-between">
                          <span className="text-zinc-500">1-Click Agent Key</span>
                          <span className="text-emerald-400 font-bold">
                            {truncatePubkey(mainnetDelegate.delegatePubkey, 6, 6)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-zinc-500">Network Fee</span>
                          <span className="text-emerald-400 font-semibold">0.000 SOL (0-Gas Binding)</span>
                        </div>
                      </div>
                    )}
                    {isMainnetDrift && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setIsSessionModalOpen(true)}
                          className="flex-1 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer"
                        >
                          {mainnetDelegate.active ? 'Manage 1-Click Agent' : 'Enable 1-Click Trading'}
                        </button>
                        {mainnetDelegate.active && (
                          <button
                            type="button"
                            onClick={revokeMainnetDelegate}
                            className="px-3.5 py-2.5 rounded-xl bitmae-surface text-rose-400 hover:text-rose-300 font-bold cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    )}
                    {isMainnetDrift && driftAccount.userExists && driftAccount.builderStatus?.configured && (
                      driftAccount.builderStatus?.builderApproved ? (
                        <div className="w-full px-3 py-2 rounded-xl bitmae-surface flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-emerald-400 font-semibold">
                            Platform Routing Active · Cap{' '}
                            {(
                              Number(
                                driftAccount.builderStatus.approvedMaxFeeRate ||
                                  driftAccount.builderStatus.maxFeeRate ||
                                  0
                              ) * 10000
                            ).toFixed(1)}{' '}
                            bps
                          </span>
                          <button
                            type="button"
                            onClick={revokeMainnetBuilder}
                            className="text-rose-400 hover:text-rose-300 font-bold cursor-pointer shrink-0"
                          >
                            Revoke
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={approveMainnetBuilder}
                          className="w-full py-2.5 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold cursor-pointer"
                        >
                          {driftAccount.builderStatus.needsFeeUpgrade
                            ? 'Update Platform Routing Cap'
                            : 'Approve Platform Routing Fee'}
                        </button>
                      )
                    )}
                  </div>
                ) : sessionKey.active ? (
                  <div className="space-y-2">
                    <div className="bitmae-surface rounded-xl p-3 space-y-1 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Delegate Pubkey</span>
                        <span className="text-zinc-200 font-semibold">
                          {truncatePubkey(sessionKey.delegatePubkey, 6, 6)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Auth Curve</span>
                        <span className="text-zinc-200">
                          {sessionKey.authMode === 'secp256r1' ? 'Secp256r1 Passkey' : 'Ed25519 Root'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-500">On-Chain Caps</span>
                        <span className="text-zinc-200">
                          {formatUsd(sessionKey.maxNotionalUsd, 0)} · {sessionKey.maxLeverage}x
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Withdraw Permission</span>
                        <span className="text-emerald-400 font-bold">can_withdraw = false (0)</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={revokeSessionKey}
                      className="w-full py-2 rounded-xl bitmae-surface text-rose-400 hover:text-rose-300 font-bold cursor-pointer"
                    >
                      Revoke SessionKey Immediately
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-zinc-400">
                      Authorize an ephemeral trade-only delegate (Ed25519 or Secp256r1 Passkey) enforced inside Pinocchio Rust with zero withdrawal capability.
                    </p>
                    <button
                      type="button"
                      onClick={() => setIsSessionModalOpen(true)}
                      className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer"
                    >
                      Authorize 1-Click SessionKey
                    </button>
                  </div>
                )}
              </div>

              {!isMainnetLive && (
                <div className="bitmae-card rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-white flex items-center gap-2">
                      <Zap className="w-4 h-4 text-zinc-400" />
                      <span>MagicBlock Ephemeral Rollup</span>
                    </span>
                    <span className={`font-semibold ${isDelegatedEr ? 'text-emerald-400' : 'text-zinc-500'}`}>
                      {isDelegatedEr ? 'Delegated (~14ms)' : 'Solana L1'}
                    </span>
                  </div>
                  <p className="text-zinc-400">
                    Delegate MarginAccount PDA to MagicBlock ER (<code className="text-zinc-300">DELeGGv...SaeSh</code>) for gasless sub-50ms matching, then commit atomically back to Solana L1.
                  </p>
                  <button
                    type="button"
                    onClick={toggleEphemeralDelegation}
                    className="w-full py-2 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold cursor-pointer"
                  >
                    {isDelegatedEr ? 'Commit & Undelegate to L1' : 'Delegate Account to MagicBlock ER'}
                  </button>
                </div>
              )}

              {/* DeFi & CeDeFi Compliance Readiness */}
              <div className="bitmae-card rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-sky-400" />
                    <span className="text-sm font-bold text-white">DeFi &amp; CeDeFi Compliance Readiness</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      acct?.kycStatus === 'approved' && acct?.kycTier >= 1
                        ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                        : 'bg-sky-500/15 border border-sky-500/30 text-sky-300'
                    }`}
                  >
                    {acct?.kycStatus === 'approved' && acct?.kycTier >= 1
                      ? `Tier ${acct.kycTier} Verified · CeDeFi Ready`
                      : acct?.kycStatus === 'pending'
                        ? 'Pending Review'
                        : 'Tier 0 · Permissionless DeFi'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {Object.entries(activePolicy?.products || {}).map(([key, prod]) => {
                    const userTier = acct?.kycStatus === 'approved' ? Number(acct.kycTier || 0) : 0;
                    const unlocked = userTier >= Number(prod.minKycTier || 0);
                    return (
                      <div key={key} className="bitmae-surface rounded-xl p-2.5 flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-semibold text-zinc-200 truncate">{prod.label}</span>
                        {unlocked ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <span className="text-[10px] font-bold text-amber-300 shrink-0">T{prod.minKycTier}</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {wallet.isConnected && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowKycForm((v) => !v)}
                      className="px-3 py-2 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                      <span>{showKycForm ? 'Hide Verification Form' : 'Submit SAS / KYC Attestation'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAudit((v) => !v)}
                      className="text-[11px] text-zinc-400 hover:text-white font-semibold cursor-pointer"
                    >
                      {showAudit ? 'Hide Audit Log' : `Audit Log (${auditRows.length})`}
                    </button>
                  </div>
                )}

                {showKycForm && (
                  <form onSubmit={handleSubmitKyc} className="bitmae-surface rounded-xl p-3 space-y-2.5 text-[11px]">
                    <p className="text-zinc-400">
                      Zero PII is ever stored on-chain or in D1. Link a privacy-preserving Solana Attestation Service (SAS), Civic Pass, or off-chain Sumsub/Persona verification when CeDeFi compliance checks are enabled.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        value={kycProvider}
                        onChange={(e) => setKycProvider(e.target.value)}
                        className="bitmae-input px-2.5 py-1.5 rounded-lg text-white"
                      >
                        <option value="sas" className={isLight ? 'bg-white text-zinc-900' : 'bg-[#0b0d12]'}>Solana Attestation Service (SAS)</option>
                        <option value="civic" className={isLight ? 'bg-white text-zinc-900' : 'bg-[#0b0d12]'}>Civic Pass Gateway</option>
                        <option value="sumsub" className={isLight ? 'bg-white text-zinc-900' : 'bg-[#0b0d12]'}>Sumsub Identity</option>
                        <option value="persona" className={isLight ? 'bg-white text-zinc-900' : 'bg-[#0b0d12]'}>Persona KYC</option>
                      </select>
                      <select
                        value={kycTierTarget}
                        onChange={(e) => setKycTierTarget(e.target.value)}
                        className="bitmae-input px-2.5 py-1.5 rounded-lg text-white"
                      >
                        <option value="1" className={isLight ? 'bg-white text-zinc-900' : 'bg-[#0b0d12]'}>Tier 1 — Verified Individual</option>
                        <option value="2" className={isLight ? 'bg-white text-zinc-900' : 'bg-[#0b0d12]'}>Tier 2 — Accredited / Pro</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      value={kycPda}
                      onChange={(e) => setKycPda(e.target.value)}
                      placeholder="Optional On-Chain SAS / Civic Attestation PDA..."
                      className="w-full bitmae-input px-2.5 py-1.5 rounded-lg text-white"
                    />
                    <button
                      type="submit"
                      disabled={submittingKyc}
                      className="w-full py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer disabled:opacity-50"
                    >
                      {submittingKyc ? 'Signing Request...' : 'Submit Verification Request'}
                    </button>
                  </form>
                )}

                {showAudit && (
                  <div className="max-h-40 overflow-y-auto thin-scrollbar space-y-1 pt-1">
                    {auditRows.map((ev) => (
                      <div key={ev.id} className="bitmae-surface rounded-lg px-2.5 py-1.5 flex items-center justify-between text-[10px]">
                        <span className="font-bold text-zinc-200">{ev.eventType}</span>
                        <span className="text-zinc-500 tabular-nums">
                          {new Date(ev.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                    {auditRows.length === 0 && (
                      <div className="text-zinc-500 text-center py-2">No audit events recorded yet.</div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Canonical Identity, SIWS Session & Multi-Wallet Linking */}
            <div
              onPointerMove={handleHoloPointerMove}
              className="bitmae-card bitmae-dither-card rounded-2xl p-4 sm:p-5 space-y-3.5 h-fit"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-400" />
                  <span className="text-sm font-bold text-white">Unified Account &amp; SIWS Session</span>
                </div>
                {acct && (
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-bold text-zinc-300 tabular-nums">
                    {acct.accountId}
                  </span>
                )}
              </div>

              {wallet.isConnected ? (
                <>
                  <div className="bitmae-surface rounded-xl p-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                        <span>1-Click Sign-In Session (SIWS)</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                            siwsSession.active ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.06] text-zinc-400'
                          }`}
                        >
                          {siwsSession.active ? 'Active' : 'Per-Action Sig'}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        Sign once per week for gasless Feed posts, Likes, Profile &amp; Referral actions with zero popups.
                      </div>
                    </div>
                    {siwsSession.active ? (
                      <button
                        type="button"
                        onClick={() => signOutSiws(false)}
                        className="px-3 py-1.5 rounded-lg bitmae-surface text-rose-300 hover:text-rose-200 font-bold shrink-0 cursor-pointer"
                      >
                        Sign Out
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={signInWithSolana}
                        className="px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold shrink-0 cursor-pointer"
                      >
                        Enable Session
                      </button>
                    )}
                  </div>

                  <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={handleInput}
                      onChange={(e) => setHandleInput(e.target.value)}
                      placeholder="Trader handle..."
                      maxLength={28}
                      className="sm:col-span-2 bitmae-input px-3 py-2 rounded-xl text-white"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={countryInput}
                        onChange={(e) => setCountryInput(e.target.value.toUpperCase().slice(0, 2))}
                        placeholder="ISO (SG)"
                        maxLength={2}
                        className="w-20 bitmae-input px-2.5 py-2 rounded-xl text-white uppercase text-center"
                      />
                      <button
                        type="submit"
                        disabled={savingProfile}
                        className="flex-1 py-2 rounded-xl bitmae-surface text-white font-bold cursor-pointer disabled:opacity-50"
                      >
                        {savingProfile ? '...' : 'Save'}
                      </button>
                    </div>
                  </form>

                  {/* Linked Wallets */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-zinc-200 flex items-center gap-1.5">
                        <Link2 className="w-3.5 h-3.5 text-zinc-400" />
                        <span>Linked Wallets ({linkedWallets.length || 1})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowLinkForm((v) => !v)}
                        className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        {showLinkForm ? 'Close' : '+ Link Wallet'}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {linkedWallets.map((w) => (
                        <div key={w.wallet} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2 tabular-nums">
                          <div className="min-w-0">
                            <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                              <span>{truncatePubkey(w.wallet, 6, 6)}</span>
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/[0.06] text-zinc-400">
                                {w.isPrimary ? 'Primary' : w.label}
                              </span>
                              <span className="text-[10px] text-zinc-500">
                                {w.custodyType === 'mpc_passkey' ? 'MPC/Passkey' : 'Self-Custody'}
                              </span>
                            </div>
                          </div>
                          {!w.isPrimary && (
                            <button
                              type="button"
                              onClick={() => handleUnlinkWallet(w.wallet)}
                              className="text-[11px] text-rose-400 hover:text-rose-300 font-semibold cursor-pointer shrink-0"
                            >
                              Unlink
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    {showLinkForm && (
                      <div className="bitmae-surface rounded-xl p-3 space-y-2.5 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white flex items-center gap-1.5">
                            <Wallet className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Guided Secondary Wallet Connect</span>
                          </span>
                          <span className="text-[10px] text-zinc-500">Zero SOL gas</span>
                        </div>

                        <input
                          type="text"
                          value={secLabel}
                          onChange={(e) => setSecLabel(e.target.value)}
                          placeholder="Label for secondary wallet (e.g. Hardware, Vault)"
                          maxLength={32}
                          className="w-full bitmae-input px-2.5 py-1.5 rounded-lg text-white"
                        />

                        {pendingProof ? (
                          <div className="rounded-xl p-3 bg-emerald-500/10 border border-emerald-500/25 space-y-2">
                            <div className="font-bold text-emerald-300">
                              Proof Signed for {truncatePubkey(pendingProof.secondaryWallet, 6, 6)}
                            </div>
                            <p className="text-zinc-300 leading-relaxed">
                              Step 2: Switch back to your primary account ({truncatePubkey(wallet.address, 5, 5)}) inside{' '}
                              <strong>{pendingProof.extensionName}</strong>, then click <strong>Complete Link</strong>.
                            </p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={linkingWallet}
                                onClick={handleFinalizePendingLink}
                                className="flex-1 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer disabled:opacity-50"
                              >
                                {linkingWallet ? 'Verifying Primary...' : 'Complete Link'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingProof(null)}
                                className="px-3 py-2 rounded-lg bitmae-surface text-zinc-300 hover:text-white font-semibold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            {installedWallets.length > 0 ? (
                              <div className="space-y-1.5">
                                <div className="text-[10px] text-zinc-400">
                                  Pick an extension with your second wallet active (or switch accounts in your current extension and tap below):
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  {installedWallets.map((w) => {
                                    const isBusy = guidedBusyId === w.id;
                                    const isCurrentExt = w.id === wallet.id;
                                    return (
                                      <button
                                        key={w.id}
                                        type="button"
                                        disabled={Boolean(guidedBusyId)}
                                        onClick={() => handleGuidedWalletPick(w)}
                                        className="px-2.5 py-2 rounded-lg bitmae-card-interactive flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50"
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          {w.icon ? (
                                            <img src={w.icon} alt={w.name} className="w-5 h-5 rounded object-contain shrink-0" />
                                          ) : (
                                            <Wallet className="w-4 h-4 text-zinc-400 shrink-0" />
                                          )}
                                          <div className="min-w-0">
                                            <div className="font-bold text-white truncate">{w.name}</div>
                                            <div className="text-[9px] text-zinc-500 truncate">
                                              {isCurrentExt ? 'Switch acct & sign' : 'Connect & sign'}
                                            </div>
                                          </div>
                                        </div>
                                        <span className="text-[10px] font-bold text-emerald-400 shrink-0">
                                          {isBusy ? '...' : 'Sign →'}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                                {!siwsSession.active && wallet.type === 'extension' && (
                                  <div className="text-[10px] text-zinc-500">
                                    Tip: Enable <strong>1-Click SIWS Session</strong> above to link another account from the same wallet without switching back.
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="text-zinc-400">
                                No browser wallet extensions detected — use offline signing below or install Solflare/Phantom/Backpack.
                              </div>
                            )}

                            {sameAccountHint && (
                              <div className="rounded-lg p-2.5 bg-amber-500/10 border border-amber-500/25 text-amber-200 flex items-start justify-between gap-2">
                                <span className="leading-relaxed">{sameAccountHint}</span>
                                {installedWallets.find((w) => w.id === wallet.id) && (
                                  <button
                                    type="button"
                                    onClick={() => handleGuidedWalletPick(installedWallets.find((w) => w.id === wallet.id))}
                                    className="px-2 py-1 rounded bg-amber-400 text-zinc-950 font-bold shrink-0 cursor-pointer"
                                  >
                                    Retry
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}

                        <div className="pt-1 border-t border-white/[0.06]">
                          <button
                            type="button"
                            onClick={() => setShowManualLink((v) => !v)}
                            className="w-full flex items-center justify-between py-1 text-[10px] font-semibold text-zinc-400 hover:text-zinc-200 cursor-pointer"
                          >
                            <span>Advanced: Paste Offline / CLI Signature</span>
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showManualLink ? 'rotate-180' : ''}`} />
                          </button>

                          {showManualLink && (
                            <form onSubmit={handleLinkWallet} className="pt-2 space-y-2">
                              <div className="flex items-start justify-between gap-2 text-zinc-400">
                                <code className="text-zinc-300 break-all text-[10px]">
                                  BITMAE_AUTH_V1|link_wallet|{secWallet.trim() || '<secWallet>'}|{secTimestamp}|{`{"primaryWallet":"${wallet.address}"}`}
                                </code>
                                <button
                                  type="button"
                                  onClick={handleCopyManualLinkPayload}
                                  className="px-2 py-1 rounded bitmae-surface text-zinc-200 hover:text-white font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </button>
                              </div>
                              <input
                                type="text"
                                required
                                value={secWallet}
                                onChange={(e) => setSecWallet(e.target.value)}
                                placeholder="Secondary Solana pubkey..."
                                className="w-full bitmae-input px-2.5 py-1.5 rounded-lg text-white"
                              />
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <input
                                  type="text"
                                  required
                                  value={secTimestamp}
                                  onChange={(e) => setSecTimestamp(e.target.value)}
                                  placeholder="Timestamp ms"
                                  className="bitmae-input px-2.5 py-1.5 rounded-lg text-white tabular-nums"
                                />
                                <input
                                  type="text"
                                  required
                                  value={secSig}
                                  onChange={(e) => setSecSig(e.target.value)}
                                  placeholder="Base58 Ed25519 Signature"
                                  className="sm:col-span-2 bitmae-input px-2.5 py-1.5 rounded-lg text-white tabular-nums"
                                />
                              </div>
                              <button
                                type="submit"
                                disabled={linkingWallet}
                                className="w-full py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer disabled:opacity-50"
                              >
                                {linkingWallet ? 'Verifying Signatures...' : 'Verify & Link Secondary Wallet'}
                              </button>
                            </form>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-zinc-500 py-4">
                  Connect any Solana wallet to auto-provision a non-custodial canonical DeFi account with optional CeDeFi upgradeability.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
