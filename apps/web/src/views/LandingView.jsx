import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Wallet,
  Zap
} from 'lucide-react';
import { useKatz } from '../context/KatzContext';
import { fetchWaitlistStatsData, joinWaitlistApi } from '../lib/platformApi';
import { formatCompactUsd, formatPairText, formatPrice, truncatePubkey } from '../lib/format';
import { formatUserError } from '../lib/errors';
import { KatzMark } from '../components/ui/KatzMark';
import {
  HoloDepthMatrix,
  HoloEfficiencyMatrix,
  HoloPortfolioDiagram,
  HoloSkylineCanvas,
  HoloWaveFooterCanvas,
  handleHoloPointerMove
} from '../components/landing/HoloVisuals';

const PASS_CARDS = [
  {
    id: 'obsidian',
    tier: 'Market Makers',
    badge: 'PASS // 01',
    title: 'Obsidian MM',
    subtitle: 'Priority Queue & Zero-Friction Rebates',
    perk: 'Direct vault margin allocation with sub-second settlement.',
    presetRole: 'Market Maker',
    presetVol: '$100M',
    cardClass: 'katz-holo-pass-obsidian',
    rotateClass: 'md:-rotate-3 md:translate-y-4'
  },
  {
    id: 'titanium',
    tier: 'Genesis Traders',
    badge: 'PASS // 02',
    title: 'Titanium Prime',
    subtitle: 'Unified Perps, Spot & Equity Collateral',
    perk: 'Guaranteed early access wave with referral priority multiplier.',
    presetRole: 'Trader',
    presetVol: '$10M',
    cardClass: 'katz-holo-pass-titanium',
    rotateClass: 'md:z-10 md:-translate-y-2'
  },
  {
    id: 'platinum',
    tier: 'Institutions',
    badge: 'PASS // 03',
    title: 'Platinum Vault',
    subtitle: 'Dedicated Risk Engine & Multi-Wallet Routing',
    perk: 'Concierge onboarding, custom rate limits, and multi-sig custody.',
    presetRole: 'Institutional',
    presetVol: '$500M',
    cardClass: 'katz-holo-pass-platinum',
    rotateClass: 'md:rotate-3 md:translate-y-4'
  }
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
  'On-Chain CLOB',
  'Solana DEX',
  'Other'
];

const ARCH_STEPS = [
  {
    num: '01',
    title: 'Deposit Once',
    desc: 'Fund a single Solana cross-margin vault with USDC, SOL, JitoSOL, or supported tokenized stocks.'
  },
  {
    num: '02',
    title: 'Route Everywhere',
    desc: 'Allocate margin instantaneously across perpetual orderbooks, instant spot swaps, and synthetic indices.'
  },
  {
    num: '03',
    title: 'Settle On-Chain',
    desc: 'Every balance change, funding update, and solvency check resolves transparently on Solana.'
  }
];

function scrollToEl(id) {
  if (typeof document === 'undefined') return;
  const target = document.getElementById(id);
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    waitlistRefCode,
    pushToast
  } = useKatz();

  const [archStep, setArchStep] = useState(0);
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

  return (
    <div className="h-full w-full overflow-y-auto overflow-x-hidden thin-scrollbar katz-landing-shell selection:bg-white selection:text-zinc-950">
      {/* Frosted Borderless Navigation */}
      <header className="sticky top-0 z-40 katz-holo-nav">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-8">
            <button
              type="button"
              onClick={() => scrollToEl('hero-section')}
              className="flex items-center gap-2.5 cursor-pointer group"
            >
              <KatzMark className="w-5 h-5 text-white group-hover:scale-105 transition-transform" />
              <span className="font-extrabold text-[15px] tracking-tight text-white">Katz</span>
              <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-[0.14em] bg-white/[0.07] text-zinc-300">
                Mainnet Beta
              </span>
            </button>

            <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-zinc-400">
              <button
                type="button"
                onClick={() => scrollToEl('passes-section')}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Passes
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('depth-section')}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Liquidity
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('architecture-section')}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Architecture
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
              className="w-8 h-8 rounded-lg katz-recessed flex items-center justify-center text-zinc-400 hover:text-white transition-colors cursor-pointer"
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

      {/* Hero Section with Architectural Dot-Matrix Skyline */}
      <section
        id="hero-section"
        className="relative pt-14 pb-20 sm:pt-20 sm:pb-28 overflow-hidden"
      >
        <div className="absolute inset-x-0 bottom-0 h-[340px] sm:h-[420px] opacity-85 pointer-events-none">
          <HoloSkylineCanvas theme={theme} />
          <div
            className={`absolute inset-0 bg-gradient-to-t ${
              theme === 'light'
                ? 'from-[#eef0f4] via-transparent to-[#f4f5f7]/85'
                : 'from-[#07080b] via-transparent to-[#07080b]/85'
            }`}
          />
        </div>

        <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-8 space-y-14">
          <div className="max-w-3xl mx-auto text-center space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full katz-recessed text-[11px] font-mono uppercase tracking-[0.18em] text-zinc-300">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              <span>
                {waitlistStats.gateEnabled === false
                  ? 'Solana Mainnet Open Access'
                  : 'Private Access Gate · Genesis Cohort'}
              </span>
            </div>

            <h1 className="text-4xl sm:text-6xl md:text-[68px] font-extrabold tracking-[-0.035em] leading-[1.02] text-white">
              Your Capital.
              <br />
              <span className="text-zinc-400">Everywhere.</span>
            </h1>

            <p className="text-sm sm:text-base text-zinc-400 max-w-xl mx-auto leading-relaxed">
              Perpetuals, instant Solana spot swaps, and tokenized equities inside one borderless
              cross-margin execution engine. Zero fragmented pools.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {accessState.granted ? (
                <button
                  type="button"
                  onClick={handleOpenTerminal}
                  className="katz-chamfer-btn px-7 py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] flex items-center gap-2 cursor-pointer"
                >
                  <Terminal className="w-4 h-4" />
                  <span>Enter Trading Terminal</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => scrollToEl('waitlist-section')}
                  className="katz-chamfer-btn px-7 py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] flex items-center gap-2 cursor-pointer"
                >
                  <span>Request Private Access</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateRoute('waitlist')}
                className="katz-chamfer-btn-subtle px-6 py-3.5 text-xs sm:text-sm font-bold uppercase tracking-[0.1em] flex items-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{accessState.granted ? 'View Gate Status' : 'Have an Invite Code'}</span>
              </button>
            </div>
          </div>

          {/* Live Monochrome Execution Matrix */}
          <div className="max-w-5xl mx-auto">
            <div className="flex items-center justify-between px-1 mb-3 text-[11px] font-mono uppercase tracking-[0.16em] text-zinc-500">
              <span>Live Mainnet Matrix</span>
              <span>
                {waitlistStats.totalApplicants > 0
                  ? `${waitlistStats.totalApplicants.toLocaleString()} Queued Applicants`
                  : 'Sub-Second Oracle Feeds'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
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
                    className="katz-holo-card rounded-2xl p-4 text-left cursor-pointer group flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-white tracking-wide flex items-center gap-1.5">
                          <span>{formatPairText(m.id, 'USDC')}</span>
                        </div>
                        <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                          Up to {m.maxLeverage || 20}x · {m.category || 'Perps'}
                        </span>
                      </div>
                      <ArrowUpRight className="w-4 h-4 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold font-mono tabular-nums text-white">
                        {mark > 0 ? `$${formatPrice(mark)}` : '—'}
                      </span>
                      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                        {vol > 0 && <span className="text-zinc-500">{formatCompactUsd(vol)}</span>}
                        <span className="px-2 py-0.5 rounded bg-white/[0.06] text-zinc-200">
                          {chg >= 0 ? `+${chg.toFixed(2)}%` : `${chg.toFixed(2)}%`}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Claim Your Pass — Fanned Anodized Monochrome Keycards */}
      <section id="passes-section" className="py-20 sm:py-28">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 space-y-12">
          <div className="max-w-2xl mx-auto text-center space-y-3">
            <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-500">
              Genesis Onboarding
            </span>
            <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white">
              Claim Your Pass.
            </h2>
            <p className="text-sm text-zinc-400">
              Access rolls out by cohort priority, verified wallet history, and referral score. Select
              a profile below to pre-configure your application.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6 items-center pt-4">
            {PASS_CARDS.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => handleSelectPass(card)}
                onPointerMove={handleHoloPointerMove}
                className={`${card.cardClass} ${card.rotateClass} relative rounded-2xl p-6 text-left cursor-pointer transition-transform duration-300 hover:scale-[1.02] hover:z-20 min-h-[245px] flex flex-col justify-between overflow-hidden`}
              >
                {/* Physical keycard side notches */}
                <span
                  aria-hidden="true"
                  className="absolute -left-1.5 top-1/2 -translate-y-1/2 w-3 h-7 rounded-r-full bg-[#07080b]/80"
                />
                <span
                  aria-hidden="true"
                  className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-7 rounded-l-full bg-[#07080b]/80"
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-[0.2em] opacity-70">
                    {card.badge}
                  </span>
                  <KatzMark className="w-4 h-4 opacity-80" />
                </div>

                <div className="space-y-1.5 py-4">
                  <div className="text-[11px] font-mono uppercase tracking-[0.16em] opacity-75">
                    {card.tier}
                  </div>
                  <div className="text-2xl font-extrabold tracking-tight">{card.title}</div>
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
        </div>
      </section>

      {/* Editorial Comparative Sections */}
      <section id="depth-section" className="py-16 sm:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 space-y-24">
          {/* 01 Unified Liquidity */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-5 space-y-4">
              <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                01 // Execution Liquidity
              </span>
              <h3 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                Deep liquidity. Zero fragmented pools.
              </h3>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Katz consolidates perpetual orderbooks, instant spot routing, and tokenized equity
                liquidity inside one deterministic execution surface. Large tickets clear near oracle
                mark price without chasing fractured AMMs.
              </p>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="katz-recessed rounded-xl p-3.5">
                  <div className="text-lg font-bold font-mono tabular-nums text-white">&lt; 400ms</div>
                  <div className="text-[11px] text-zinc-500">Median Solana Settlement</div>
                </div>
                <div className="katz-recessed rounded-xl p-3.5">
                  <div className="text-lg font-bold font-mono tabular-nums text-white">50+ Markets</div>
                  <div className="text-[11px] text-zinc-500">Crypto, Stocks &amp; Macro</div>
                </div>
              </div>
            </div>
            <div className="lg:col-span-7">
              <HoloDepthMatrix />
            </div>
          </div>

          {/* 02 Capital Efficiency */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1">
              <HoloEfficiencyMatrix />
            </div>
            <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
              <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                02 // Cross-Margin Velocity
              </span>
              <h3 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                One vault. Infinite flexibility.
              </h3>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Stop parking duplicate USDC across four unconnected venues. Katz nets delta exposure,
                cross-collateralizes yield-bearing SOL, and enforces real-time Haircut Ratio solvency
                math on-chain.
              </p>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="katz-recessed rounded-xl p-3.5">
                  <div className="text-lg font-bold font-mono tabular-nums text-white">1 Vault</div>
                  <div className="text-[11px] text-zinc-500">Unified Account Equity</div>
                </div>
                <div className="katz-recessed rounded-xl p-3.5">
                  <div className="text-lg font-bold font-mono tabular-nums text-white">100% DeFi</div>
                  <div className="text-[11px] text-zinc-500">Optional CeDeFi Tiering</div>
                </div>
              </div>
            </div>
          </div>

          {/* 4 Modular Holo Pillars */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                icon: Layers,
                title: 'Unified Vault Margin',
                body: 'Post USDC, SOL, JitoSOL, or spot assets once to back directional and hedged strategies.'
              },
              {
                icon: Zap,
                title: 'Perps + Spot + Stocks',
                body: 'Trade perpetual futures, instant spot swaps, and synthetic stock exposure in one UI.'
              },
              {
                icon: Sparkles,
                title: 'Zero Session Friction',
                body: 'SIWS authentication + delegated trading session keys remove repeated signature popups.'
              },
              {
                icon: ShieldCheck,
                title: 'Verifiable Solvency',
                body: 'Every fill, funding epoch, and compliance attestation anchors transparently on Solana.'
              }
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  onPointerMove={handleHoloPointerMove}
                  className="katz-holo-card rounded-2xl p-5 space-y-3"
                >
                  <div className="w-9 h-9 rounded-lg katz-recessed flex items-center justify-center text-white">
                    <Icon className="w-4 h-4" />
                  </div>
                  <h4 className="text-sm font-bold text-white">{item.title}</h4>
                  <p className="text-xs text-zinc-400 leading-relaxed">{item.body}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 03 Interactive Architecture Section */}
      <section id="architecture-section" className="py-16 sm:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 space-y-10">
          <div className="max-w-xl space-y-3">
            <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-500">
              03 // System Architecture
            </span>
            <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white">
              How Katz works.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-3">
              {ARCH_STEPS.map((st, idx) => {
                const active = idx === archStep;
                return (
                  <button
                    key={st.num}
                    type="button"
                    onClick={() => setArchStep(idx)}
                    onPointerMove={handleHoloPointerMove}
                    className={`w-full text-left rounded-2xl p-5 cursor-pointer transition-all ${
                      active ? 'katz-holo-card' : 'katz-recessed opacity-65 hover:opacity-90'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-mono text-zinc-400">{st.num}</span>
                      {active && (
                        <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-white">
                          Active Stage
                        </span>
                      )}
                    </div>
                    <div className="text-base font-bold text-white mb-1">{st.title}</div>
                    <p className="text-xs text-zinc-400 leading-relaxed">{st.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-7">
              <HoloPortfolioDiagram activeStep={archStep} />
            </div>
          </div>
        </div>
      </section>

      {/* Borderless Qualification Waitlist Form */}
      <section id="waitlist-section" className="py-20 sm:py-28">
        <div className="max-w-4xl mx-auto px-4 sm:px-8">
          <div
            onPointerMove={handleHoloPointerMove}
            className="katz-holo-card rounded-3xl p-6 sm:p-10 space-y-8"
          >
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full katz-recessed text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-300">
                  <Lock className="w-3 h-3" />
                  <span>Early Access Qualification</span>
                </div>
                <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                  Join the Waitlist.
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 max-w-lg">
                  Queue positions rank automatically by trading volume profile, linked Solana
                  address, and referral invites.
                </p>
              </div>

              {waitlistStats.totalApplicants > 0 && (
                <div className="katz-recessed rounded-xl px-4 py-2.5 text-right shrink-0">
                  <div className="text-lg font-bold font-mono tabular-nums text-white">
                    {waitlistStats.totalApplicants.toLocaleString()}
                  </div>
                  <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                    Queued Traders
                  </div>
                </div>
              )}
            </div>

            {manualRefCode && !submission && (
              <div className="katz-recessed rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs">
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

            {submission ? (
              /* Confirmation Metallic Receipt Card */
              <div className="katz-holo-pass-titanium rounded-2xl p-6 sm:p-8 space-y-6 relative overflow-hidden">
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
                {/* Identity Row */}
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
                      className="w-full katz-recessed rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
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
                      className="w-full katz-recessed rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
                    />
                  </div>
                </div>

                {/* Solana Wallet Row (+15 priority boost) */}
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
                        className="flex-1 katz-recessed rounded-xl px-4 py-3 text-xs sm:text-sm font-mono text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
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
                      placeholder="KZ-XXXXXX"
                      className="w-full katz-recessed rounded-xl px-4 py-3 text-xs sm:text-sm font-mono uppercase text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
                    />
                  </div>
                </div>

                {/* Role Selector */}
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
                              : 'katz-recessed text-zinc-400 hover:text-white'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Interactive 7-Bar Monthly Volume Scrubber */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.14em]">
                    <span className="text-zinc-400">Estimated Monthly Volume</span>
                    <span className="text-white font-bold">{volumeBand}</span>
                  </div>
                  <div className="katz-recessed rounded-2xl p-3.5 grid grid-cols-7 gap-2 items-end h-28">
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

                {/* 9-Venue Primary Exchange Grid */}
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
                              : 'katz-recessed text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {venue}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {formError && (
                  <div className="katz-recessed rounded-xl px-4 py-2.5 text-xs text-zinc-200">
                    {formError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full katz-chamfer-btn py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.14em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span>{submitting ? 'Submitting Profile...' : 'Reserve Priority Spot'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>
        </div>
      </section>

      {/* Editorial Footer with Halftone Wave Horizon */}
      <footer className="relative pt-16 pb-12 overflow-hidden">
        <div className="absolute inset-x-0 bottom-0 h-56 opacity-60 pointer-events-none">
          <HoloWaveFooterCanvas theme={theme} />
        </div>
        <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-8 space-y-12">
          <div className="h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 text-xs">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-white font-bold">
                <KatzMark className="w-4 h-4" />
                <span>Katz Protocol</span>
              </div>
              <p className="text-zinc-500 leading-relaxed">
                Modular cross-margin execution for Solana perpetuals, instant spot, and equities.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400">
                Execution
              </div>
              <button
                type="button"
                onClick={() => scrollToEl('passes-section')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Access Passes
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('depth-section')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Unified Depth
              </button>
              <button
                type="button"
                onClick={() => scrollToEl('architecture-section')}
                className="block text-zinc-500 hover:text-white cursor-pointer"
              >
                Vault Topology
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
                Invite Gate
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
                {waitlistStats.gateEnabled === false ? 'Public Gate Open' : 'Invite-Only Gate'}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-4">
            <div className="text-3xl sm:text-5xl font-extrabold tracking-[-0.04em] text-white/90 select-none">
              GM SOLANA.
            </div>
            <div className="text-[11px] font-mono text-zinc-500">
              KATZ // ZERO FRAGMENTATION EXECUTION
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
