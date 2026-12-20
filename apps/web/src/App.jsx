import React, { useState, useEffect, Suspense, lazy } from 'react';
import { BitmaeProvider, useBitmae } from './context/BitmaeContext';
import { TopBar } from './components/layout/TopBar';
import { GlobalBottomBar } from './components/layout/GlobalBottomBar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { TradeView } from './views/TradeView';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastContainer } from './components/ui/ToastContainer';
import { BitmaeMark } from './components/ui/BitmaeMark';
import { SITE_ORIGIN, getRouteSeoMeta } from '../server/seoMeta';

import {
  loadAdminView,
  loadFeedView,
  loadLandingView,
  loadLeaderboardView,
  loadMarketsView,
  loadPortfolioView,
  loadSlabRiskView,
  loadSpotView,
  loadWaitlistGateView,
  prefetchView
} from './lib/viewLoaders';

const LandingView = lazy(loadLandingView);
const WaitlistGateView = lazy(loadWaitlistGateView);
const MarketsView = lazy(loadMarketsView);
const SpotView = lazy(loadSpotView);
const LeaderboardView = lazy(loadLeaderboardView);
const FeedView = lazy(loadFeedView);
const AdminView = lazy(loadAdminView);
const SlabRiskView = lazy(loadSlabRiskView);
const PortfolioView = lazy(loadPortfolioView);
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
const AlertsModal = lazy(() =>
  import('./components/modals/AlertsModal').then((m) => ({ default: m.AlertsModal }))
);

function MainShell() {
  const {
    activeView,
    setActiveView,
    isMainnetLive,
    isDepositModalOpen,
    setIsDepositModalOpen,
    depositModalTab,
    isSessionModalOpen,
    setIsSessionModalOpen,
    isAlertsModalOpen,
    setIsAlertsModalOpen,
    isOffline,
    platformConfig,
    activeNotificationBanner,
    setActiveMarketId
  } = useBitmae();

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
    if (typeof window === 'undefined') return undefined;
    const warmChunks = () => {
      prefetchView('spot');
      prefetchView('markets');
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warmChunks, { timeout: 2000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(warmChunks, 1500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setIsSearchOpen(false);
        setIsAlertsModalOpen?.(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target;
      const tag = el?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      if (e.key === '/') {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setIsAlertsModalOpen]);

  return (
    <div className="h-screen h-[100dvh] w-full flex flex-col bg-[#07080b] text-zinc-200 overflow-hidden">
      {isOffline && (
        <div className="w-full px-3 py-1 bg-amber-500/15 border-b border-amber-500/25 text-amber-200 text-[11px] font-semibold text-center shrink-0">
          Network connection offline — live prices &amp; order execution will resume once reconnected.
        </div>
      )}
      {!isOffline && (() => {
        const bannerText = activeNotificationBanner
          ? `${activeNotificationBanner.title} — ${activeNotificationBanner.body}`
          : platformConfig?.announcement || '';
        const bannerKey = activeNotificationBanner?.id || bannerText;
        if (!bannerText || bannerDismissed === bannerKey) return null;
        return (
          <div className="w-full px-4 py-1.5 bg-white/[0.04] border-b border-white/[0.06] text-zinc-200 text-[11px] font-medium flex items-center justify-center gap-3 shrink-0">
            <span className="truncate">{bannerText}</span>
            {activeNotificationBanner?.marketId && (
              <button
                type="button"
                onClick={() => {
                  setActiveMarketId(activeNotificationBanner.marketId);
                  setActiveView('trade');
                }}
                className="text-emerald-400 hover:text-emerald-300 text-[10px] font-bold cursor-pointer shrink-0"
              >
                View
              </button>
            )}
            <button
              type="button"
              onClick={() => setBannerDismissed(bannerKey)}
              className="text-zinc-500 hover:text-white text-[10px] font-bold cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        );
      })()}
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
          {isAlertsModalOpen && (
            <AlertsModal isOpen={isAlertsModalOpen} onClose={() => setIsAlertsModalOpen(false)} />
          )}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

function SurfaceFallback() {
  return (
    <div className="h-screen h-[100dvh] w-full flex flex-col items-center justify-center bg-[#07080b] text-zinc-400 gap-3">
      <BitmaeMark className="w-9 h-9 text-zinc-200 animate-pulse" />
      <span className="text-[11px] uppercase tracking-[0.22em] font-semibold text-zinc-500">
        Verifying Access
      </span>
    </div>
  );
}

function setHeadMeta(name, content, attr = 'name') {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attr}="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function AppRouter() {
  const {
    surfaceRoute,
    activeView,
    activeMarket,
    activeSpotMint,
    navigateRoute,
    accessState,
    isConnectModalOpen,
    setIsConnectModalOpen
  } = useBitmae();

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const routePath =
      surfaceRoute === 'landing'
        ? '/'
        : surfaceRoute === 'waitlist'
          ? '/waitlist'
          : activeView === 'trade' && activeMarket?.id
            ? `/trade/${activeMarket.id}`
            : activeView === 'spot' && activeSpotMint
              ? `/spot/${activeSpotMint}`
              : `/${activeView || 'app'}`;
    const meta = getRouteSeoMeta(routePath);
    const canonicalUrl = `${SITE_ORIGIN}${meta.canonicalPath}`;
    document.title = meta.title;
    setHeadMeta('description', meta.description);
    setHeadMeta('robots', meta.robots);
    setHeadMeta('og:title', meta.title, 'property');
    setHeadMeta('og:description', meta.description, 'property');
    setHeadMeta('og:url', canonicalUrl, 'property');
    setHeadMeta('twitter:title', meta.title);
    setHeadMeta('twitter:description', meta.description);
    const canon = document.head.querySelector('link[rel="canonical"]');
    if (canon) canon.setAttribute('href', canonicalUrl);
  }, [surfaceRoute, activeView, activeMarket?.id, activeSpotMint]);

  let content = null;
  if (surfaceRoute === 'landing') {
    content = (
      <Suspense fallback={<SurfaceFallback />}>
        <LandingView />
      </Suspense>
    );
  } else if (surfaceRoute === 'waitlist') {
    content = (
      <Suspense fallback={<SurfaceFallback />}>
        <WaitlistGateView />
      </Suspense>
    );
  } else if (!accessState.checked && accessState.loading) {
    content = <SurfaceFallback />;
  } else if (!accessState.granted) {
    content = (
      <Suspense fallback={<SurfaceFallback />}>
        <WaitlistGateView />
      </Suspense>
    );
  } else {
    content = <MainShell />;
  }

  return (
    <div className="h-screen h-[100dvh] w-full bg-[#07080b] overflow-hidden relative">
      <ErrorBoundary onReset={() => navigateRoute('landing')}>{content}</ErrorBoundary>
      <ErrorBoundary>
        <Suspense fallback={null}>
          {isConnectModalOpen && (
            <ConnectModal isOpen={isConnectModalOpen} onClose={() => setIsConnectModalOpen(false)} />
          )}
        </Suspense>
      </ErrorBoundary>
      <ToastContainer />
    </div>
  );
}

export default function App() {
  return (
    <BitmaeProvider>
      <AppRouter />
    </BitmaeProvider>
  );
}
