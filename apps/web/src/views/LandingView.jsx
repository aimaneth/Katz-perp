import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Globe,
  KeyRound,
  Lock,
  Moon,
  Sparkles,
  Sun,
  Terminal,
  Wallet
} from 'lucide-react';
import { useBitmae } from '../context/BitmaeContext';
import { fetchWaitlistStatsData, joinWaitlistApi } from '../lib/platformApi';
import { formatCompactUsd, formatPairText, formatPrice, truncatePubkey } from '../lib/format';
import { formatUserError } from '../lib/errors';
import { BitmaeMark } from '../components/ui/BitmaeMark';
import {
  HoloDitherCanvas,
  HoloSkylineCanvas,
  HoloWaveFooterCanvas,
  handleHoloPointerMove
} from '../components/landing/HoloVisuals';

const PASS_CARDS = [
  {
    id: 'obsidian',
    tier: 'Tier 01 · Entry Cohort',
    badge: 'BRONZE // $0+ VOL',
    title: 'Obsidian · Bronze',
    subtitle: '5 bps Perp · 20 bps Swap · 1.0x Points',
    perk: 'Immediate genesis queue onboarding across 80+ perps and 100+ spot markets.',
    presetRole: 'Trader',
    presetVol: '$100K',
    cardClass: 'bitmae-holo-pass-obsidian',
    rotateClass: 'md:-rotate-2 md:translate-y-3'
  },
  {
    id: 'titanium',
    tier: 'Tier 03 · Active Desk',
    badge: 'GOLD // $250K+ VOL',
    title: 'Titanium · Gold',
    subtitle: '3 bps Perp · 10 bps Swap · 1.5x Points',
    perk: 'Compressed builder fees plus 20% referral kickbacks & priority wave.',
    presetRole: 'Market Maker',
    presetVol: '$10M',
    cardClass: 'bitmae-holo-pass-titanium',
    rotateClass: 'md:z-10 md:-translate-y-1.5'
  },
  {
    id: 'platinum',
    tier: 'Tier 05 · Institutional Size',
    badge: 'DIAMOND // $5M+ VOL',
    title: 'Platinum · Diamond',
    subtitle: '0 bps Perp · 0 bps Swap · 3.0x Points',
    perk: 'Zero platform builder/swap fees, multi wallet sync & priority pass.',
    presetRole: 'Institutional',
    presetVol: '$100M',
    cardClass: 'bitmae-holo-pass-platinum',
    rotateClass: 'md:rotate-2 md:translate-y-3'
  }
];

const FALLBACK_FEE_TIERS = [
  { name: 'Bronze', minVolumeUsd: 0, builderFeeBps: 5, swapFeeBps: 20, pointsMultiplier: 1.0 },
  { name: 'Silver', minVolumeUsd: 50_000, builderFeeBps: 4, swapFeeBps: 15, pointsMultiplier: 1.25 },
  { name: 'Gold', minVolumeUsd: 250_000, builderFeeBps: 3, swapFeeBps: 10, pointsMultiplier: 1.5 },
  { name: 'Platinum', minVolumeUsd: 1_000_000, builderFeeBps: 2, swapFeeBps: 5, pointsMultiplier: 2.0 },
  { name: 'Diamond', minVolumeUsd: 5_000_000, builderFeeBps: 0, swapFeeBps: 0, pointsMultiplier: 3.0 }
];

const ROLES = ['Trader', 'Market Maker', 'Builder', 'Institutional'];

const VOLUME_BANDS = [
  { band: '< $50K', short: '<50K', heightPct: 18 },
  { band: '$100K', short: '100K', heightPct: 30 },
  { band: '$1M', short: '1M', heightPct: 44 },
  { band: '$10M', short: '10M', heightPct: 58 },
  { band: '$100M', short: '100M', heightPct: 74 },
  { band: '$500M', short: '500M', heightPct: 88 },
  { band: '$1B+', short: '1B+', heightPct: 100 }
];

const PRIMARY_VENUES = [
  'Binance',
  'Bybit',
  'OKX',
  'Coinbase',
  'dYdX',
  'Hyperliquid',
  'Onchain CLOB',
  'Solana DEX',
  'Other'
];

const TERMINAL_PREVIEWS = {
  perps: {
    id: 'perps',
    label: 'Perps Terminal',
    src: '/previews/terminal-perps.png',
    alt: 'Bitmae Solana Mainnet Perpetuals Terminal, SOL/USDC chart, live orderbook, and cross margin controls',
    caption: 'SOL/USDC · Cross Margin Perpetuals, Depth Book & Scaled Orders'
  },
  spot: {
    id: 'spot',
    label: 'Spot & Stocks',
    src: '/previews/terminal-spot.png',
    alt: 'Bitmae Solana Spot and Tokenized Stocks Terminal, NVDAx/USDC live chart, feed, and swap controls',
    caption: 'NVDAx/USDC · Wallet Native Spot Swaps, Limit Orders & Recurring DCA'
  }
};

function scrollToEl(id) {
  if (typeof document === 'undefined') return;
  const target = document.getElementById(id);
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function formatVolFloor(usd) {
  const n = Number(usd || 0);
  if (n <= 0) return '$0+';
  if (n >= 1_000_000) return `$${n / 1_000_000}M+`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K+`;
  return `$${n}`;
}

export const LandingView = () => {
  const {
    theme,
    toggleTheme,
    markets,
    prices,
    wallet,
    setIsConnectModalOpen,
    setActiveMarketId,
    navigateRoute,
    accessState,
    platformConfig,
    waitlistRefCode,
    pushToast
  } = useBitmae();

  const [previewMode, setPreviewMode] = useState('perps');
  const activePreview = TERMINAL_PREVIEWS[previewMode] || TERMINAL_PREVIEWS.perps;
  const [waitlistStats, setWaitlistStats] = useState({
    totalApplicants: 0,
    approvedCount: 0,
    gateEnabled: true
  });

  // Qualification Waitlist Form State
  const [email, setEmail] = useState('');
  const [twitterHandle, setTwitterHandle] = useState('');
  const [applicantWallet, setApplicantWallet] = useState(() => (wallet.isConnected ? wallet.address : ''));
  const [role, setRole] = useState('Trader');
  const [volumeBand, setVolumeBand] = useState('$100K');
  const [primaryVenue, setPrimaryVenue] = useState('Hyperliquid');
  const [manualRefCode, setManualRefCode] = useState(waitlistRefCode || '');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [submission, setSubmission] = useState(null);
  const [copiedRef, setCopiedRef] = useState(false);

  useEffect(() => {
    if (wallet.isConnected && wallet.address && !applicantWallet) {
      setApplicantWallet(wallet.address);
    }
  }, [wallet.isConnected, wallet.address, applicantWallet]);

  useEffect(() => {
    if (waitlistRefCode && !manualRefCode) {
      setManualRefCode(waitlistRefCode);
    }
  }, [waitlistRefCode, manualRefCode]);

  useEffect(() => {
    let mounted = true;
    fetchWaitlistStatsData()
      .then((res) => {
        if (mounted && res) setWaitlistStats(res);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#waitlist-section') {
      const timer = setTimeout(() => scrollToEl('waitlist-section'), 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, []);

  const showcaseMarkets = useMemo(() => {
    const preferred = ['SOL-PERP', 'BTC-PERP', 'ETH-PERP', 'NVDA-PERP', 'XAU-PERP', 'SUI-PERP'];
    const map = new Map(markets.map((m) => [m.id, m]));
    const picked = [];
    for (const id of preferred) {
      if (map.has(id)) picked.push(map.get(id));
    }
    for (const m of markets) {
      if (picked.length >= 6) break;
      if (!picked.some((p) => p.id === m.id)) picked.push(m);
    }
    return picked.slice(0, 6);
  }, [markets]);

  const feeTiers = useMemo(() => {
    const src = platformConfig?.feeTiers;
    return Array.isArray(src) && src.length > 0 ? src.slice(0, 5) : FALLBACK_FEE_TIERS;
  }, [platformConfig?.feeTiers]);

  const handleSelectPass = (pass) => {
    setRole(pass.presetRole);
    setVolumeBand(pass.presetVol);
    setSubmission(null);
    scrollToEl('waitlist-section');
  };

  const handleOpenTerminal = () => {
    navigateRoute('app', { view: 'trade' });
  };

  const handleSelectMarketToTrade = (marketId) => {
    setActiveMarketId(marketId);
    navigateRoute('app', { view: 'trade' });
  };

  const handleSubmitWaitlist = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      const res = await joinWaitlistApi({
        email: email.trim(),
        wallet: applicantWallet.trim(),
        twitterHandle: twitterHandle.trim(),
        role,
        monthlyVolumeBand: volumeBand,
        primaryVenue,
        referredByCode: manualRefCode.trim()
      });
      setSubmission(res);
      setWaitlistStats((prev) => ({
        ...prev,
        totalApplicants: Math.max(prev.totalApplicants || 0, Number(res.totalApplicants || 0))
      }));
      pushToast(
        res.alreadyRegistered ? 'Priority Rank Updated' : 'Waitlist Confirmed',
        `Queue #${res.position} · Code ${res.referralCode}`,
        'success'
      );
    } catch (err) {
      setFormError(formatUserError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const personalReferralLink = useMemo(() => {
    if (!submission?.referralCode || typeof window === 'undefined') return '';
    return `${window.location.origin}/?wref=${submission.referralCode}`;
  }, [submission?.referralCode]);

  const handleCopyRefLink = async () => {
    if (!personalReferralLink) return;
    try {
      await navigator.clipboard.writeText(personalReferralLink);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 1800);
      pushToast('Priority Link Copied', 'Each peer who joins via your link boosts your queue rank (+50 pts).', 'success');
    } catch {
      pushToast('Referral Link', personalReferralLink, 'info');
    }
  };

  const isLight = theme === 'light';
  const notchBg = isLight ? 'bg-[#eef0f4]' : 'bg-[#07080b]/85';

  return (
    <div className="h-full w-full overflow-y-auto overflow-x-hidden thin-scrollbar bitmae-landing-shell selection:bg-white selection:text-zinc-950">
      {/* Navigation */}
      <header className="sticky top-0 z-40 bitmae-holo-nav">
        <div className="w-full max-w-[1920px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 2xl:px-20 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-8">
            <button
              type="button"
              onClick={() => scrollToEl('hero-section')}
              className="flex items-center gap-2.5 cursor-pointer group"
            >
              <BitmaeMark className="w-6 h-6 text-white group-hover:scale-105 transition-transform shrink-0" />
              <span className="font-extrabold text-[15px] tracking-tight text-white">Bitmae</span>
              <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-[0.14em] bg-white/[0.07] text-zinc-300">
                Mainnet
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-zinc-400">
              <button
                type="button"
                onClick={() => scrollToEl('terminal-section')}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Terminal
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('markets-section')}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Markets
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('passes-section')}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Fee Tiers
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('waitlist-section')}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Waitlist
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              className="w-8 h-8 rounded-lg bitmae-recessed flex items-center justify-center text-zinc-400 hover:text-white transition-colors cursor-pointer"
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => navigateRoute('waitlist')}
              className="px-3 py-1.5 rounded-lg bg-white/[0.055] hover:bg-white/[0.1] text-xs font-semibold text-zinc-200 transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5 text-zinc-400" />
              <span className="hidden sm:inline">{accessState.granted ? 'Pass Active' : 'Enter Code'}</span>
            </button>

            <button
              type="button"
              onClick={accessState.granted ? handleOpenTerminal : () => scrollToEl('waitlist-section')}
              className="px-3.5 sm:px-4 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <span>{accessState.granted ? 'Open Terminal' : 'Claim Pass'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Hero + Immediate Product Proof */}
      <section id="hero-section" className="relative pt-12 pb-16 sm:pt-18 sm:pb-24 overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-[520px] sm:h-[620px] opacity-80 pointer-events-none">
          <HoloSkylineCanvas theme={theme} />
          <div
            className={`absolute inset-0 bg-gradient-to-t ${
              isLight
                ? 'from-[#eef0f4] via-transparent to-[#f4f5f7]/85'
                : 'from-[#07080b] via-transparent to-[#07080b]/85'
            }`}
          />
        </div>

        <div className="relative z-10 w-full max-w-[1760px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 2xl:px-20 space-y-12 sm:space-y-16">
          <div className="max-w-4xl mx-auto text-center space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bitmae-recessed text-[11px] font-mono uppercase tracking-[0.18em] text-zinc-300">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              <span>
                {waitlistStats.gateEnabled === false
                  ? 'Solana Mainnet Open Access'
                  : 'Private Access · Genesis Cohort'}
              </span>
            </div>

            <h1 className="text-4xl sm:text-6xl lg:text-7xl xl:text-[78px] font-extrabold tracking-[-0.038em] leading-[1.0] text-white">
              Perps, Spot, and Stocks.
              <br />
              <span className="text-zinc-400">One Solana Terminal.</span>
            </h1>

            <p className="text-sm sm:text-base lg:text-lg text-zinc-400 max-w-2xl mx-auto leading-relaxed">
              Trade 80+ USDC cross margin perpetuals up to 50x alongside 100+ wallet native spot
              markets, tokenized US equities, trigger limits, and recurring DCA.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {accessState.granted ? (
                <button
                  type="button"
                  onClick={handleOpenTerminal}
                  className="bitmae-chamfer-btn px-7 py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] flex items-center gap-2 cursor-pointer"
                >
                  <Terminal className="w-4 h-4" />
                  <span>Enter Trading Terminal</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => scrollToEl('waitlist-section')}
                  className="bitmae-chamfer-btn px-7 py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] flex items-center gap-2 cursor-pointer"
                >
                  <span>Request Private Access</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateRoute('waitlist')}
                className="bitmae-chamfer-btn-subtle px-6 py-3.5 text-xs sm:text-sm font-bold uppercase tracking-[0.1em] flex items-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{accessState.granted ? 'View Access Status' : 'Have an Invite Code'}</span>
              </button>
            </div>
          </div>

          {/* Full-Bleed Live Terminal Preview directly below fold */}
          <div id="terminal-section" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 px-1">
              <div className="bitmae-recessed rounded-xl p-1 inline-flex items-center gap-1">
                {[TERMINAL_PREVIEWS.perps, TERMINAL_PREVIEWS.spot].map((tab) => {
                  const active = previewMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewMode(tab.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-zinc-100 text-zinc-950 font-bold'
                          : 'text-zinc-400 hover:text-white font-medium'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <span className="font-mono uppercase tracking-[0.14em] text-[11px] text-zinc-400">
                {activePreview.caption}
              </span>
            </div>

            <div
              onPointerMove={handleHoloPointerMove}
              className="bitmae-holo-card rounded-2xl sm:rounded-3xl p-2 sm:p-3 xl:p-4 relative overflow-hidden"
            >
              <HoloDitherCanvas theme={theme} variant="subtle" />
              <div
                className="relative z-10 rounded-xl sm:rounded-2xl overflow-hidden shadow-[0_32px_90px_-24px_rgba(0,0,0,0.85)]"
                style={{ backgroundColor: '#0b0d12' }}
              >
                <img
                  src={activePreview.src}
                  alt={activePreview.alt}
                  width={2880}
                  height={1760}
                  decoding="async"
                  className="w-full h-auto block select-none"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Markets Strip + Direct Architecture Specs */}
      <section id="markets-section" className="py-12 sm:py-16">
        <div className="w-full max-w-[1760px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 2xl:px-20 space-y-8">
          <div className="flex items-center justify-between px-1 text-[11px] font-mono uppercase tracking-[0.16em] text-zinc-500">
            <span>Live Mainnet Markets</span>
            <span>
              {waitlistStats.totalApplicants > 0
                ? `${waitlistStats.totalApplicants.toLocaleString()} Queued Applicants`
                : 'Subsecond Oracle Feeds'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4">
            {showcaseMarkets.map((m) => {
              const live = prices[m.id] || {};
              const mark = Number(live.price || 0);
              const chg = Number(live.change24h || 0);
              const vol = Number(live.volume24h || 0);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectMarketToTrade(m.id)}
                  onPointerMove={handleHoloPointerMove}
                  className="bitmae-holo-card rounded-2xl p-4 xl:p-5 text-left cursor-pointer group flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-white tracking-wide truncate">
                        <span>{formatPairText(m.id, 'USDC')}</span>
                      </div>
                      <ArrowUpRight className="w-4 h-4 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                      <span className="truncate">
                        Up to {m.maxLeverage || 20}x · {m.category || 'Perps'}
                      </span>
                      {vol > 0 && (
                        <span className="shrink-0 tabular-nums text-zinc-400">
                          {formatCompactUsd(vol)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-base xl:text-lg font-bold font-mono tabular-nums text-white">
                      {mark > 0 ? `$${formatPrice(mark)}` : '—'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[11px] font-mono tabular-nums text-zinc-200">
                      {chg >= 0 ? `+${chg.toFixed(2)}%` : `${chg.toFixed(2)}%`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Concise Architecture Metrics Bar (replaces decorative dot bars & icon card grid) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[
              {
                kicker: 'Perpetual Book',
                metric: `${markets.length >= 80 ? `${markets.length}+` : '80+'} Pairs`,
                detail: 'Crypto, stocks, commodities & FX · Scaled, Stop & TWAP orders'
              },
              {
                kicker: 'Spot & Tokenized Stocks',
                metric: '100+ Markets',
                detail: 'Self custody wallet swaps, cost basis tracking & recurring DCA'
              },
              {
                kicker: 'Unified Account',
                metric: '7 Day SIWS',
                detail: 'Multi wallet VIP aggregation, live thesis feed, Blinks & MCP'
              },
              {
                kicker: 'Fee Compression',
                metric: `${feeTiers[0]?.builderFeeBps ?? 5} → ${feeTiers[feeTiers.length - 1]?.builderFeeBps ?? 0} bps`,
                detail: `${platformConfig?.referralKickbackPct ?? 20}% referrer kickback · ${platformConfig?.referralInviteeDiscountPct ?? 10}% invitee discount`
              }
            ].map((stat) => (
              <div key={stat.kicker} className="bitmae-recessed rounded-2xl p-4 sm:p-5 space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">
                  {stat.kicker}
                </div>
                <div className="text-xl font-extrabold text-white tracking-tight tabular-nums">
                  {stat.metric}
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">{stat.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Access Passes & Live Volume Fee Schedule */}
      <section id="passes-section" className="relative py-16 sm:py-24 overflow-hidden">
        <HoloDitherCanvas theme={theme} variant="subtle" />
        <div className="relative z-10 w-full max-w-[1760px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 2xl:px-20 space-y-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                Genesis Cohorts &amp; Live Fee Schedule
              </span>
              <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white">
                Genesis Access Passes
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-md">
              Volume compresses perpetual builder and spot fees automatically across five live tiers. Select a pass to prefill your waitlist profile.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8 xl:gap-10 items-stretch pt-2">
            {PASS_CARDS.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => handleSelectPass(card)}
                onPointerMove={handleHoloPointerMove}
                className={`${card.cardClass} ${card.rotateClass} relative rounded-2xl p-6 sm:p-8 xl:p-9 text-left cursor-pointer transition-transform duration-300 hover:scale-[1.02] hover:z-20 min-h-[250px] flex flex-col justify-between overflow-hidden`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute -left-1.5 top-1/2 -translate-y-1/2 w-3 h-7 rounded-r-full ${notchBg}`}
                />
                <span
                  aria-hidden="true"
                  className={`absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-7 rounded-l-full ${notchBg}`}
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-[0.2em] opacity-70">
                    {card.badge}
                  </span>
                  <BitmaeMark className="w-5 h-5 opacity-80 shrink-0" />
                </div>

                <div className="space-y-1.5 py-4">
                  <div className="text-[11px] font-mono uppercase tracking-[0.16em] opacity-75">
                    {card.tier}
                  </div>
                  <div className="text-2xl xl:text-3xl font-extrabold tracking-tight">{card.title}</div>
                  <div className="text-xs font-medium opacity-80">{card.subtitle}</div>
                </div>

                <div className="space-y-3">
                  <div className="h-px bg-current opacity-15" />
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="opacity-75 truncate">{card.perk}</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Single Real 5-Tier Fee Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 pt-2 tabular-nums">
            {feeTiers.map((t) => (
              <div key={t.name} className="bitmae-recessed rounded-xl px-4 py-3 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white">{t.name}</span>
                  <span className="font-mono text-[10px] text-zinc-400">{formatVolFloor(t.minVolumeUsd)}</span>
                </div>
                <div className="text-[11px] font-mono text-zinc-300">
                  {t.builderFeeBps} / {t.swapFeeBps} bps · {t.pointsMultiplier}x pts
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Priority Waitlist Qualification */}
      <section id="waitlist-section" className="py-16 sm:py-24">
        <div className="w-full max-w-[1760px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 2xl:px-20">
          <div
            onPointerMove={handleHoloPointerMove}
            className="bitmae-holo-card rounded-3xl p-6 sm:p-10 xl:p-14 relative overflow-hidden"
          >
            <HoloDitherCanvas theme={theme} variant="waitlist" />
            <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-10 xl:gap-14 items-start">
              {/* Left Priority Scoring Column */}
              <div className="lg:col-span-5 space-y-6">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bitmae-recessed text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-300">
                    <Lock className="w-3 h-3" />
                    <span>Early Access Qualification</span>
                  </div>
                  <h2 className="text-3xl sm:text-4xl xl:text-5xl font-extrabold tracking-tight text-white">
                    Join the Waitlist
                  </h2>
                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-lg">
                    Queue positions rank automatically by trading volume profile, linked Solana
                    address, and referral invites.
                  </p>
                </div>

                {waitlistStats.totalApplicants > 0 && (
                  <div className="bitmae-recessed rounded-2xl px-5 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">
                        Live Cohort Queue
                      </div>
                      <div className="text-xs text-zinc-300 mt-0.5">
                        Genesis waves unlock sequentially by priority rank
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-2xl font-bold font-mono tabular-nums text-white">
                        {waitlistStats.totalApplicants.toLocaleString()}
                      </div>
                      <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                        Queued Traders
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                    Priority Queue Scoring
                  </div>
                  {[
                    {
                      label: 'Monthly Volume Band',
                      value: 'Base Priority Tier',
                      detail: 'Scales from <$50K up to $1B+ monthly volume'
                    },
                    {
                      label: 'Linked Solana Wallet',
                      value: '+15 Priority Pts',
                      detail: 'Paste or connect a Solana wallet address'
                    },
                    {
                      label: 'Peer Referral Invites',
                      value: '+50 Priority Pts / Friend',
                      detail: 'Share your queue code after submitting'
                    }
                  ].map((rule) => (
                    <div key={rule.label} className="bitmae-recessed rounded-xl px-4 py-3 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white">{rule.label}</span>
                        <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                          {rule.value}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-500">{rule.detail}</div>
                    </div>
                  ))}
                </div>

                {manualRefCode && !submission && (
                  <div className="bitmae-recessed rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-zinc-300">
                      <Sparkles className="w-3.5 h-3.5 text-white shrink-0" />
                      <span>
                        Priority Referral Applied:{' '}
                        <strong className="font-mono text-white">{manualRefCode}</strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setManualRefCode('')}
                      className="text-[11px] text-zinc-500 hover:text-white cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {/* Right Interactive Form / Receipt Column */}
              <div className="lg:col-span-7">
                {submission ? (
                  <div className="bitmae-holo-pass-titanium rounded-2xl p-6 sm:p-8 space-y-6 relative overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="space-y-1">
                        <span className="text-[10px] font-mono uppercase tracking-[0.2em] opacity-75">
                          WAITLIST RECEIPT // COHORT QUEUE
                        </span>
                        <h3 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                          Queue Position #{submission.position}
                        </h3>
                        <p className="text-xs opacity-80">
                          Out of {Number(submission.totalApplicants || submission.position).toLocaleString()} total applicants
                          · Score {submission.entry?.priorityScore || 0} pts
                        </p>
                      </div>
                      <div className="px-3 py-1.5 rounded-full bg-white/10 text-[11px] font-mono uppercase tracking-[0.15em]">
                        {submission.entry?.status === 'approved' ? 'APPROVED' : 'QUEUED'}
                      </div>
                    </div>

                    {submission.entry?.assignedInviteCode && (
                      <div className="rounded-xl p-4 bg-black/35 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="text-[10px] font-mono uppercase tracking-[0.16em] opacity-75">
                            Your Issued Invite Code
                          </div>
                          <div className="text-base font-mono font-bold tracking-[0.14em]">
                            {submission.entry.assignedInviteCode}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigateRoute('waitlist')}
                          className="px-4 py-2 rounded-lg bg-white text-zinc-950 text-xs font-extrabold cursor-pointer flex items-center gap-1.5"
                        >
                          <span>Unlock Now</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <div className="rounded-xl p-4 bg-black/30 space-y-2.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono uppercase tracking-[0.14em] opacity-80">
                          Jump the Queue (+50 pts per friend)
                        </span>
                        <span className="font-mono font-bold">{submission.referralCode}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={personalReferralLink}
                          className="flex-1 bg-black/35 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleCopyRefLink}
                          className="px-3.5 py-2 rounded-lg bg-white text-zinc-950 text-xs font-bold cursor-pointer flex items-center gap-1.5 shrink-0"
                        >
                          {copiedRef ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedRef ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setSubmission(null)}
                        className="text-xs opacity-75 hover:opacity-100 underline underline-offset-4 cursor-pointer"
                      >
                        Update application profile
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateRoute('waitlist')}
                        className="px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer flex items-center gap-1.5"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Enter Invite Code</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitWaitlist} className="space-y-6">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                          Email Address *
                        </label>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="desk@institution.xyz"
                          className="w-full bitmae-recessed rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                          X / Telegram Handle
                        </label>
                        <input
                          type="text"
                          value={twitterHandle}
                          onChange={(e) => setTwitterHandle(e.target.value)}
                          placeholder="@handle (optional)"
                          className="w-full bitmae-recessed rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                      <div className="sm:col-span-2 space-y-1.5">
                        <label className="block text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                          Solana Wallet (+15 Priority Pts)
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={applicantWallet}
                            onChange={(e) => setApplicantWallet(e.target.value)}
                            placeholder="Optional Solana address..."
                            className="flex-1 bitmae-recessed rounded-xl px-4 py-3 text-xs sm:text-sm font-mono text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
                          />
                          <button
                            type="button"
                            onClick={() => setIsConnectModalOpen(true)}
                            className="px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-xs font-semibold text-zinc-200 cursor-pointer flex items-center gap-1.5 shrink-0"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            <span>{wallet.isConnected ? truncatePubkey(wallet.address) : 'Connect'}</span>
                          </button>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                          Referral Code
                        </label>
                        <input
                          type="text"
                          value={manualRefCode}
                          onChange={(e) => setManualRefCode(e.target.value.toUpperCase())}
                          placeholder="BM-XXXXXX"
                          className="w-full bitmae-recessed rounded-xl px-4 py-3 text-xs sm:text-sm font-mono uppercase text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                        Trading Profile
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {ROLES.map((item) => {
                          const active = role === item;
                          return (
                            <button
                              key={item}
                              type="button"
                              onClick={() => setRole(item)}
                              className={`py-2.5 px-3 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                                active
                                  ? 'bg-zinc-100 text-zinc-950 font-bold shadow-[0_6px_20px_-6px_rgba(255,255,255,0.3)]'
                                  : 'bitmae-recessed text-zinc-400 hover:text-white'
                              }`}
                            >
                              {item}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.14em]">
                        <span className="text-zinc-400">Estimated Monthly Volume</span>
                        <span className="text-white font-bold">{volumeBand}</span>
                      </div>
                      <div className="bitmae-recessed rounded-2xl p-3.5 grid grid-cols-7 gap-2 items-end h-28">
                        {VOLUME_BANDS.map((v) => {
                          const active = volumeBand === v.band;
                          return (
                            <button
                              key={v.band}
                              type="button"
                              onClick={() => setVolumeBand(v.band)}
                              className="h-full flex flex-col justify-end items-center gap-1.5 cursor-pointer group"
                            >
                              <div className="w-full flex-1 flex items-end justify-center">
                                <div
                                  style={{ height: `${v.heightPct}%` }}
                                  className={`w-full max-w-[34px] rounded-md transition-all ${
                                    active
                                      ? 'bg-white shadow-[0_0_16px_rgba(255,255,255,0.32)]'
                                      : 'bg-white/[0.12] group-hover:bg-white/[0.28]'
                                  }`}
                                />
                              </div>
                              <span
                                className={`text-[10px] font-mono tabular-nums ${
                                  active ? 'text-white font-bold' : 'text-zinc-500 group-hover:text-zinc-300'
                                }`}
                              >
                                {v.short}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                        Primary Venue Today
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {PRIMARY_VENUES.map((venue) => {
                          const active = primaryVenue === venue;
                          return (
                            <button
                              key={venue}
                              type="button"
                              onClick={() => setPrimaryVenue(venue)}
                              className={`py-2.5 px-2 rounded-xl text-[11px] sm:text-xs font-semibold cursor-pointer transition-all truncate ${
                                active
                                  ? 'bg-white/[0.16] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]'
                                  : 'bitmae-recessed text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {venue}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {formError && (
                      <div className="bitmae-recessed rounded-xl px-4 py-2.5 text-xs text-zinc-200">
                        {formError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full bitmae-chamfer-btn py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.14em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <span>{submitting ? 'Submitting Profile...' : 'Reserve Priority Spot'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Protocol & Ecosystem FAQ (matches JSON-LD FAQPage schema) */}
      <section id="faq-section" className="py-12 sm:py-16">
        <div className="w-full max-w-[1760px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 2xl:px-20 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Questions &amp; Architecture
            </h2>
            <span className="text-[11px] font-mono uppercase tracking-[0.16em] text-zinc-500">
              bitmae.xyz
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 xl:gap-6">
            {[
              {
                q: 'What is Bitmae (bitmae.xyz)?',
                a: 'Bitmae is a self custody Solana trading terminal combining 80+ USDC cross margin perpetual markets with 100+ curated Spot & Tokenized Stocks, wallet native swaps, trigger limit orders, recurring DCA, verified trade threads, live leaderboards, price alerts, and AI MCP tools.'
              },
              {
                q: 'Does Bitmae support both perpetual futures and spot?',
                a: 'Yes. Trade 80+ USDC cross margin perpetual contracts up to 50x leverage across crypto, stocks, indices, commodities, and FX alongside 100+ curated spot & tokenized stocks, limit orders, and DCA across any SPL mint.'
              },
              {
                q: 'How do volume fee tiers and referrals work?',
                a: 'Fees scale automatically across five tiers from Bronze ($0+, 5 bps perp / 20 bps swap, 1.0x points) to Diamond ($5M+ 30d volume, 0 bps perp / 0 bps swap, 3.0x points), with 20% referrer kickbacks and 10% invitee discounts.'
              },
              {
                q: 'Is Bitmae self custody and AI agent compatible?',
                a: 'Yes. Spot orders execute directly from your wallet, Perp execution uses your delegated USDC margin account, and our Streamable HTTP MCP server enforces session limits with zero withdrawal capabilities.'
              }
            ].map((item) => (
              <div
                key={item.q}
                onPointerMove={handleHoloPointerMove}
                className="bitmae-holo-card rounded-2xl p-6 space-y-2.5"
              >
                <h3 className="text-sm font-bold text-white">{item.q}</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="relative pt-14 pb-12 overflow-hidden">
        <div className="absolute inset-x-0 bottom-0 h-56 opacity-60 pointer-events-none">
          <HoloWaveFooterCanvas theme={theme} />
        </div>
        <div className="relative z-10 w-full max-w-[1760px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 2xl:px-20 space-y-10">
          <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 text-xs">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-white font-bold">
                <BitmaeMark className="w-5 h-5 shrink-0" />
                <span>Bitmae</span>
              </div>
              <p className="text-zinc-500 leading-relaxed">
                Solana trading terminal for cross margin perpetuals, spot swaps, limit/DCA, and
                tokenized stocks.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400">
                Terminal
              </div>
              <button
                type="button"
                onClick={() => scrollToEl('terminal-section')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Perps &amp; Spot UI
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('markets-section')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Live Markets
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('passes-section')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Fee Schedule
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400">
                Access
              </div>
              <button
                type="button"
                onClick={() => scrollToEl('waitlist-section')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Join Waitlist
              </button>
              <button
                type="button"
                onClick={() => navigateRoute('waitlist')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Invite Access
              </button>
              <button
                type="button"
                onClick={handleOpenTerminal}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Launch App
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400">
                Network
              </div>
              <div className="flex items-center gap-1.5 text-zinc-300 font-mono">
                <Globe className="w-3.5 h-3.5 text-zinc-500" />
                <span>Solana Mainnet</span>
              </div>
              <div className="text-zinc-500">
                {waitlistStats.gateEnabled === false ? 'Public Access Open' : 'Invite Only Access'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 text-[11px] font-mono text-zinc-500">
            <span>BITMAE // SOLANA PERPS, SPOT &amp; STOCKS</span>
            <span>NON CUSTODIAL SELF CUSTODY EXECUTION</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
