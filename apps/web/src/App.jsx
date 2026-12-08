import React, { useState, useEffect, Suspense, lazy } from 'react';
import { KatzProvider, useKatz } from './context/KatzContext';
import { TopBar } from './components/layout/TopBar';
import { GlobalBottomBar } from './components/layout/GlobalBottomBar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { TradeView } from './views/TradeView';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastContainer } from './components/ui/ToastContainer';

const MarketsView = lazy(() => import('./views/MarketsView').then((m) => ({ default: m.MarketsView })));
const SpotView = lazy(() => import('./views/SpotView').then((m) => ({ default: m.SpotView })));
const LeaderboardView = lazy(() => import('./views/LeaderboardView').then((m) => ({ default: m.LeaderboardView })));
const FeedView = lazy(() => import('./views/FeedView').then((m) => ({ default: m.FeedView })));
const AdminView = lazy(() => import('./views/AdminView').then((m) => ({ default: m.AdminView })));
const SlabRiskView = lazy(() => import('./views/SlabRiskView').then((m) => ({ default: m.SlabRiskView })));
const PortfolioView = lazy(() => import('./views/PortfolioView').then((m) => ({ default: m.PortfolioView })));
const MarketSelectorModal = lazy(() =>
  import('./components/market/MarketSelectorModal').then((m) => ({ default: m.MarketSelectorModal }))
);
const ConnectModal = lazy(() => import('./components/modals/ConnectModal').then((m) => ({ default: m.ConnectModal })));
const DepositWithdrawModal = lazy(() =>
  import('./components/modals/DepositWithdrawModal').then((m) => ({ default: m.DepositWithdrawModal }))
);
const SessionKeyModal = lazy(() =>
  import('./components/modals/SessionKeyModal').then((m) => ({ default: m.SessionKeyModal }))
);
const McpModal = lazy(() => import('./components/modals/McpModal').then((m) => ({ default: m.McpModal })));
const SettingsModal = lazy(() =>
  import('./components/modals/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

function MainShell() {
  const {
    activeView,
    setActiveView,
    isMainnetLive,
    isConnectModalOpen,
    setIsConnectModalOpen,
    isDepositModalOpen,
    setIsDepositModalOpen,
    depositModalTab,
    isSessionModalOpen,
    setIsSessionModalOpen,
    isOffline,
    platformConfig
  } = useKatz();

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMcpOpen, setIsMcpOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState('');

  useEffect(() => {
    if (isMainnetLive && activeView === 'slab') {
      setActiveView('trade');
    }
  }, [isMainnetLive, activeView, setActiveView]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="h-screen h-[100dvh] w-full flex flex-col bg-[#07080b] text-zinc-200 overflow-hidden">
      {isOffline && (
        <div className="w-full px-3 py-1 bg-amber-500/15 border-b border-amber-500/25 text-amber-200 text-[11px] font-semibold text-center shrink-0">
          Network connection offline — live prices &amp; order execution will resume once reconnected.
        </div>
      )}
      {!isOffline && platformConfig?.announcement && bannerDismissed !== platformConfig.announcement && (
        <div className="w-full px-4 py-1.5 bg-white/[0.04] border-b border-white/[0.06] text-zinc-200 text-[11px] font-medium flex items-center justify-center gap-3 shrink-0">
          <span className="truncate">{platformConfig.announcement}</span>
          <button
            type="button"
            onClick={() => setBannerDismissed(platformConfig.announcement)}
            className="text-zinc-500 hover:text-white text-[10px] font-bold cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
      <TopBar
        onOpenSearch={() => setIsSearchOpen(true)}
        onOpenMcp={() => setIsMcpOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      <main className="flex-1 flex flex-col min-h-0 w-full overflow-hidden">
        <ErrorBoundary onReset={() => setActiveView('trade')}>
          {activeView === 'trade' && <TradeView />}
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                Loading view...
              </div>
            }
          >
            {activeView === 'spot' && <SpotView />}
            {activeView === 'markets' && <MarketsView />}
            {activeView === 'leaderboard' && <LeaderboardView />}
            {activeView === 'feed' && <FeedView />}
            {activeView === 'admin' && <AdminView />}
            {activeView === 'slab' && !isMainnetLive && <SlabRiskView />}
            {activeView === 'portfolio' && <PortfolioView />}
          </Suspense>
        </ErrorBoundary>
      </main>

      <GlobalBottomBar />
      <MobileBottomNav />

      <ErrorBoundary>
        <Suspense fallback={null}>
          {isSearchOpen && <MarketSelectorModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />}
          {isConnectModalOpen && <ConnectModal isOpen={isConnectModalOpen} onClose={() => setIsConnectModalOpen(false)} />}
          {isDepositModalOpen && (
            <DepositWithdrawModal
              isOpen={isDepositModalOpen}
              onClose={() => setIsDepositModalOpen(false)}
              initialTab={depositModalTab}
            />
          )}
          {isSessionModalOpen && <SessionKeyModal isOpen={isSessionModalOpen} onClose={() => setIsSessionModalOpen(false)} />}
          {isMcpOpen && <McpModal isOpen={isMcpOpen} onClose={() => setIsMcpOpen(false)} />}
          {isSettingsOpen && <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />}
        </Suspense>
      </ErrorBoundary>

      <ToastContainer />
    </div>
  );
}

export default function App() {
  return (
    <KatzProvider>
      <MainShell />
    </KatzProvider>
  );
}
