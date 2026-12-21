import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, KeyRound, Moon, ShieldCheck, Sun, Wallet, X } from 'lucide-react';
import { useBitmae } from '../context/BitmaeContext';
import { fetchWaitlistStatsData } from '../lib/platformApi';
import { formatUserError } from '../lib/errors';
import { truncatePubkey } from '../lib/format';
import { BitmaeMark } from '../components/ui/BitmaeMark';
import { HoloDitherCanvas, HoloEmblemCanvas } from '../components/landing/HoloVisuals';

const FAQ_ITEMS = [
  {
    q: 'Why does Bitmae use invite codes?',
    a: 'Genesis cohorts open terminal access in staged waves while fee tiers, referral tracking, and delegated Mainnet execution scale cleanly.'
  },
  {
    q: 'How is waitlist queue rank calculated?',
    a: 'Queue priority scores your declared monthly volume band, whether you link a Solana wallet (+15 pts), and verified peer referrals (+50 pts each).'
  },
  {
    q: 'What can I trade once inside Bitmae?',
    a: 'Trade 80+ USDC cross-margin perpetual markets (crypto, stocks, indices, commodities, FX) plus 100+ curated Spot & Tokenized Stocks, wallet-native swaps, limit orders, and recurring DCA.'
  },
  {
    q: 'How do Admins unlock without a code?',
    a: 'Authorized platform administrator wallets automatically unlock direct terminal access immediately after wallet connection.'
  }
];

export const WaitlistGateView = () => {
  const {
    theme,
    toggleTheme,
    wallet,
    setIsConnectModalOpen,
    accessState,
    unlockWithInviteCode,
    navigateRoute
  } = useBitmae();

  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState(null); // null | 'about' | 'faq'
  const [inviteCode, setInviteCode] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [stats, setStats] = useState({ totalApplicants: 0, approvedCount: 0 });
  const deepLinkedCodeRef = useRef(false);

  useEffect(() => {
    fetchWaitlistStatsData()
      .then((res) => {
        if (res) setStats(res);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (deepLinkedCodeRef.current || accessState.granted || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawCode = String(params.get('code') || '').trim().toUpperCase();
    const rawEmail = String(params.get('email') || '').trim().toLowerCase();
    if (/^[A-Z0-9-]{4,32}$/.test(rawCode)) {
      deepLinkedCodeRef.current = true;
      setInviteCode(rawCode);
      if (rawEmail) setInviteEmail(rawEmail);
      setCodeError('');
      setCodeModalOpen(true);
    }
  }, [accessState.granted]);

  const handleGoToWaitlistForm = () => {
    navigateRoute('landing');
    if (typeof window !== 'undefined') {
      window.location.hash = '#waitlist-section';
    }
  };

  const handleVerifySubmit = async (e) => {
    e.preventDefault();
    setCodeError('');
    setVerifying(true);
    try {
      await unlockWithInviteCode(inviteCode, inviteEmail);
      setCodeModalOpen(false);
      navigateRoute('app', { view: 'trade' });
    } catch (err) {
      setCodeError(formatUserError(err));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto bitmae-landing-shell p-2.5 sm:p-4 lg:p-5 flex">
      {/* Main Borderless Chamfered Access Canvas */}
      <div className="bitmae-chamfer-frame w-full min-h-full flex-1 flex flex-col justify-between px-5 py-5 sm:px-8 sm:py-7 lg:px-14 lg:py-9 xl:px-16 xl:py-10 relative overflow-hidden">
        <HoloDitherCanvas theme={theme} variant="gate" />
        {/* Top Micro-Utility Header */}
        <header className="flex flex-wrap items-center justify-between gap-4 z-10">
          <button
            type="button"
            onClick={() => navigateRoute('landing')}
            className="flex items-center gap-2.5 cursor-pointer group"
          >
            <BitmaeMark className="w-6 h-6 text-white group-hover:scale-105 transition-transform shrink-0" />
            <span className="text-xs font-extrabold tracking-[0.16em] uppercase text-white">Bitmae</span>
            <span className="hidden sm:inline text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">
              // Private Access
            </span>
          </button>

          <nav className="flex flex-wrap items-center gap-2 sm:gap-5 text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
            <button
              type="button"
              onClick={() => setDrawerTab('about')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              What&apos;s Bitmae
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('faq')}
              className="hover:text-white transition-colors cursor-pointer"
            >
              FAQ
            </button>
            <button
              type="button"
              onClick={() => setIsConnectModalOpen(true)}
              className="hover:text-white transition-colors cursor-pointer flex items-center gap-1.5 text-zinc-200"
            >
              <Wallet className="w-3 h-3" />
              <span>{wallet.isConnected ? truncatePubkey(wallet.address) : 'Connect Wallet'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCodeError('');
                setCodeModalOpen(true);
              }}
              className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-white cursor-pointer transition-colors"
            >
              Access Code
            </button>
          </nav>
        </header>

        {/* Center Monolithic Hero Stage */}
        <main className="my-auto py-8 flex flex-col items-center text-center space-y-6 z-10">
          <div className="relative flex items-center justify-center">
            <HoloEmblemCanvas theme={theme} size={152} />
          </div>

          <div className="space-y-4 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bitmae-recessed text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-300">
              {accessState.granted ? (
                <>
                  <CheckCircle2 className="w-3 h-3 text-white" />
                  <span>
                    Access Active · {accessState.tierLabel || (accessState.isAdmin ? 'ADMIN' : 'OPEN')}
                  </span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3 h-3 text-zinc-300" />
                  <span>Invite-Only Mainnet Access</span>
                </>
              )}
            </div>

            <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-[-0.035em] leading-[1.04] text-white">
              One Terminal. Perps, Spot &amp; Stocks.
            </h1>
            <p className="text-xs sm:text-sm lg:text-base text-zinc-400 leading-relaxed max-w-xl mx-auto">
              {accessState.granted
                ? 'Your pass is verified on this browser. Enter the Bitmae Solana perpetuals and spot workstation.'
                : '63 USDC cross-margin perpetual markets, wallet-native spot swaps, limit & DCA, and tokenized equities. Request access or enter an invite code.'}
            </p>
          </div>

          <div className="flex flex-col items-center gap-4 pt-1">
            {accessState.granted ? (
              <button
                type="button"
                onClick={() => navigateRoute('app', { view: 'trade' })}
                className="bitmae-chamfer-btn px-8 py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.14em] flex items-center gap-2.5 cursor-pointer"
              >
                <span>Enter Bitmae Terminal</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGoToWaitlistForm}
                className="bitmae-chamfer-btn px-8 py-3.5 text-xs sm:text-sm font-extrabold uppercase tracking-[0.14em] flex items-center gap-2.5 cursor-pointer"
              >
                <span>Join the Waitlist</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] font-mono uppercase tracking-[0.12em] text-zinc-500">
              <button
                type="button"
                onClick={() => {
                  setCodeError('');
                  setCodeModalOpen(true);
                }}
                className="text-zinc-300 hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Have a code? Enter Access Code
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setIsConnectModalOpen(true)}
                className="hover:text-zinc-200 cursor-pointer"
              >
                {wallet.isConnected ? 'Switch Wallet' : 'Admin? Connect Wallet'}
              </button>
            </div>
          </div>
        </main>

        {/* Bottom Status Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-500 z-10">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigateRoute('landing')}
              className="flex items-center gap-1.5 text-zinc-400 hover:text-white cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Overview</span>
            </button>
            <span className="hidden sm:inline text-zinc-700">|</span>
            <span className="hidden sm:inline">Solana Mainnet-Beta</span>
          </div>

          <div className="flex items-center gap-3">
            {stats.totalApplicants > 0 && (
              <span className="tabular-nums text-zinc-400">
                {stats.totalApplicants.toLocaleString()} In Queue
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              className="w-7 h-7 rounded-md bitmae-recessed flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </footer>
      </div>

      {/* Centered Borderless Invite Code Modal */}
      {codeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setCodeModalOpen(false)}
        >
          <div
            className="bitmae-chamfer-frame w-full max-w-md p-6 sm:p-8 space-y-6 relative"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-400">
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Private Access Redemption</span>
                </div>
                <h2 className="text-xl font-extrabold tracking-tight text-white">
                  Enter Invite Code
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCodeModalOpen(false)}
                className="p-1.5 rounded-lg bitmae-recessed text-zinc-400 hover:text-white cursor-pointer"
                aria-label="Close invite modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleVerifySubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                  Access Code *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="BITMAE-XXXX-XXXX"
                  className="w-full bitmae-recessed rounded-xl px-4 py-3.5 text-center font-mono text-base font-bold tracking-[0.2em] uppercase text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/30"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                  Registered Email (Optional)
                </label>
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="Match your waitlist email..."
                  className="w-full bitmae-recessed rounded-xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-zinc-600 outline-none focus:ring-1 focus:ring-white/25"
                />
              </div>

              {codeError && (
                <div className="bitmae-recessed rounded-xl px-3.5 py-2.5 text-xs text-zinc-200">
                  {codeError}
                </div>
              )}

              <button
                type="submit"
                disabled={verifying || !inviteCode.trim()}
                className="w-full bitmae-chamfer-btn py-3.5 text-xs font-extrabold uppercase tracking-[0.14em] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <span>{verifying ? 'Verifying Pass...' : 'Unlock Terminal'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="flex items-center justify-between text-[11px] text-zinc-500 pt-1">
              <span>No code yet?</span>
              <button
                type="button"
                onClick={() => {
                  setCodeModalOpen(false);
                  handleGoToWaitlistForm();
                }}
                className="text-zinc-200 hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Apply for genesis access
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right Slide-Over Borderless Info Drawer */}
      {drawerTab && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex justify-end"
          onClick={() => setDrawerTab(null)}
        >
          <aside
            className="bitmae-holo-card w-full max-w-md sm:max-w-lg h-full p-6 sm:p-8 flex flex-col justify-between overflow-y-auto thin-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 p-1 rounded-xl bitmae-recessed text-[11px] font-mono uppercase">
                  <button
                    type="button"
                    onClick={() => setDrawerTab('about')}
                    className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                      drawerTab === 'about' ? 'bg-zinc-100 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    What&apos;s Bitmae
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('faq')}
                    className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
                      drawerTab === 'faq' ? 'bg-zinc-100 text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    FAQ
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerTab(null)}
                  className="p-2 rounded-lg bitmae-recessed text-zinc-400 hover:text-white cursor-pointer"
                  aria-label="Close drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {drawerTab === 'about' ? (
                <div className="space-y-5 text-sm text-zinc-300 leading-relaxed">
                  <div className="space-y-2">
                    <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                      Terminal Overview
                    </div>
                    <h3 className="text-2xl font-extrabold text-white tracking-tight">
                      Perps, Spot &amp; Tokenized Stocks on Solana.
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-400">
                    Bitmae brings 80+ USDC cross-margin perpetual markets and 100+ curated Spot &amp;
                    Tokenized Stocks into one self-custodial terminal—backed by live 5-tier volume fee
                    discounts, verified trade threads, price alerts, and 7-day SIWS sessions.
                  </p>
                  <div className="space-y-2.5">
                    {[
                      { label: 'Markets', value: '80+ Perps + 100+ Curated Spot & xStocks + Any SPL' },
                      { label: 'Execution', value: 'USDC Cross-Margin Perps · Wallet Spot / Limit / DCA' },
                      { label: 'Fee & Point Tiers', value: 'Bronze (5 bps) -> Diamond (0 bps, 3.0x pts)' },
                      { label: 'Custody & Auth', value: 'Self-Custodial Wallets · 7-Day SIWS · CeDeFi Ready' }
                    ].map((row) => (
                      <div key={row.label} className="bitmae-recessed rounded-xl p-3.5">
                        <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                          {row.label}
                        </div>
                        <div className="text-xs font-semibold text-white mt-0.5">{row.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                    Frequently Asked Questions
                  </div>
                  {FAQ_ITEMS.map((item) => (
                    <div key={item.q} className="bitmae-recessed rounded-2xl p-4 space-y-1.5">
                      <h4 className="text-xs sm:text-sm font-bold text-white">{item.q}</h4>
                      <p className="text-xs text-zinc-400 leading-relaxed">{item.a}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-6 space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  setDrawerTab(null);
                  handleGoToWaitlistForm();
                }}
                className="w-full bitmae-chamfer-btn py-3 text-xs font-extrabold uppercase tracking-[0.14em] cursor-pointer"
              >
                Join Waitlist
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawerTab(null);
                  setCodeModalOpen(true);
                }}
                className="w-full bitmae-chamfer-btn-subtle py-2.5 text-xs font-bold uppercase tracking-[0.12em] cursor-pointer"
              >
                Enter Invite Code
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
