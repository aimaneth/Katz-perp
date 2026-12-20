import React, { useState } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { useViewportLayout } from '../../hooks/useMediaQuery';
import { formatUsd, truncatePubkey } from '../../lib/format';
import { prefetchView } from '../../lib/viewLoaders';
import { BitmaeMark } from '../ui/BitmaeMark';
import { Bell, Search, Settings, Sun, Moon, Menu, X, Bot, Wallet } from 'lucide-react';

export const TopBar = ({ onOpenSearch, onOpenMcp, onOpenSettings }) => {
  const {
    activeView,
    setActiveView,
    navigateRoute,
    wallet,
    portfolioStats,
    theme,
    toggleTheme,
    setIsConnectModalOpen,
    openDepositModal,
    cluster,
    switchClusterMode,
    isMainnetLive,
    clusterConfig,
    platformConfig,
    canInstallPwa,
    triggerPwaInstall,
    priceAlerts,
    unreadNotificationsCount,
    openAlertsModal
  } = useBitmae();
  const activeAlertsCount = (priceAlerts || []).filter((a) => a.active).length;
  const { isCompactLandscape, isTabletOrUp } = useViewportLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const navItems = [
    { id: 'trade', label: 'Perps' },
    { id: 'spot', label: 'Spot' },
    { id: 'markets', label: 'Markets' },
    { id: 'leaderboard', label: 'Ranks' },
    { id: 'feed', label: 'Feed' },
    { id: 'portfolio', label: 'Portfolio' },
    ...(!isMainnetLive ? [{ id: 'slab', label: 'Slab' }] : []),
    ...(platformConfig?.isAdmin ? [{ id: 'admin', label: 'Admin' }] : [])
  ];

  return (
    <>
      <header className="bg-[#0b0d12]/95 backdrop-blur-xl shadow-[0_4px_24px_-4px_rgba(0,0,0,0.65)] shrink-0 select-none z-40 text-sm relative safe-pt max-w-full">
        <div
          className={`${
            isCompactLandscape ? 'h-[42px]' : 'h-[50px]'
          } w-full px-3 sm:px-4 safe-px flex items-center justify-between gap-2`}
        >
          {/* Left: Mobile Menu + Brand + Nav */}
          <div className="flex items-center gap-3 lg:gap-6 min-w-0">
            {!isTabletOrUp && (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                aria-label="Open navigation"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => navigateRoute?.('landing')}
              className="flex items-center gap-2 cursor-pointer group shrink-0"
              title="Back to Bitmae Overview"
            >
              <BitmaeMark className="w-6 h-6 text-zinc-100 group-hover:text-white transition-colors shrink-0" />
              <span className="font-extrabold text-[15px] tracking-tight text-white">Bitmae</span>
            </button>

            <div
              className="hidden sm:flex items-center p-0.5 rounded-lg bg-[#0e1017] text-[11px] shrink-0"
              role="group"
              aria-label="Execution network mode"
            >
              {[
                { id: 'mainnet-beta', label: 'Mainnet' },
                { id: 'devnet', label: 'Devnet' }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => switchClusterMode(m.id)}
                  className={`px-2 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    cluster === m.id
                      ? 'bg-white/[0.11] text-white font-semibold'
                      : 'text-zinc-500 hover:text-zinc-200 font-medium'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {isTabletOrUp && (
              <nav className="flex items-center gap-1" aria-label="Primary navigation">
                {navItems.map((item) => {
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => prefetchView(item.id)}
                      onTouchStart={() => prefetchView(item.id)}
                      onClick={() => setActiveView(item.id)}
                      className={`relative px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        active ? 'text-white bg-white/[0.06]' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            )}
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenSearch}
              className="h-8 px-2.5 rounded-lg bitmae-surface text-xs text-zinc-400 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              title="Search markets (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Markets</span>
              <span className="hidden lg:inline text-[10px] text-zinc-500">⌘K</span>
            </button>

            <button
              type="button"
              onClick={onOpenMcp}
              className="h-8 px-2.5 rounded-lg bitmae-surface text-xs font-semibold text-zinc-300 hover:text-white flex items-center gap-1.5 cursor-pointer transition-colors"
              title="AI Agent MCP & Solana Blinks"
            >
              <Bot className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">MCP</span>
            </button>

            <button
              type="button"
              onClick={() => openAlertsModal?.()}
              className="relative h-8 w-8 rounded-lg bitmae-surface text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
              title="Notifications & Price Alerts"
              aria-label="Notifications"
            >
              <Bell className="w-3.5 h-3.5" />
              {unreadNotificationsCount > 0 ? (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-emerald-500 text-zinc-950 text-[9px] font-extrabold leading-[15px] text-center tabular-nums">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              ) : activeAlertsCount > 0 ? (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400" />
              ) : null}
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="h-8 w-8 rounded-lg bitmae-surface text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
              title="RPC & Cluster Settings"
              aria-label="Settings"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="hidden sm:flex h-8 w-8 rounded-lg bitmae-surface text-zinc-400 hover:text-white items-center justify-center cursor-pointer transition-colors"
              title="Toggle theme"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            {wallet.isConnected && (
              <button
                type="button"
                onClick={() => openDepositModal('deposit')}
                className="hidden sm:flex h-8 px-3 rounded-lg bitmae-surface text-xs font-semibold text-zinc-200 hover:text-white items-center gap-1.5 cursor-pointer transition-colors tabular-nums"
              >
                <span>{isMainnetLive ? 'Wallet' : 'Collateral'}</span>
                <span className="text-zinc-400">
                  {formatUsd(isMainnetLive ? portfolioStats.rawCollateralUsd : portfolioStats.equity, isMainnetLive ? 2 : 0)}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => (wallet.isConnected ? setActiveView('portfolio') : setIsConnectModalOpen(true))}
              className={`h-8 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors flex items-center gap-1.5 ${
                wallet.isConnected
                  ? 'bitmae-surface text-zinc-100 hover:text-white'
                  : 'bg-zinc-100 text-zinc-950 hover:bg-white'
              }`}
            >
              {wallet.isConnected && wallet.icon ? (
                <img
                  src={wallet.icon}
                  alt={wallet.name || 'Wallet'}
                  className="w-4 h-4 rounded-sm object-contain shrink-0"
                />
              ) : (
                <Wallet className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="tabular-nums">
                {wallet.isConnected ? truncatePubkey(wallet.address) : 'Connect'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Drawer */}
      {drawerOpen && !isTabletOrUp && (
        <div className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex" onClick={() => setDrawerOpen(false)}>
          <div
            className="w-72 h-full bitmae-panel p-4 flex flex-col justify-between"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BitmaeMark className="w-6 h-6 text-white shrink-0" />
                  <span className="font-extrabold text-white">Bitmae</span>
                </div>
                <button type="button" onClick={() => setDrawerOpen(false)} className="text-zinc-400 hover:text-white p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-col gap-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => prefetchView(item.id)}
                    onTouchStart={() => prefetchView(item.id)}
                    onClick={() => {
                      setActiveView(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold ${
                      activeView === item.id ? 'bg-white/[0.08] text-white' : 'text-zinc-400'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2 text-xs text-zinc-400">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0e1017] text-[11px]">
                {[
                  { id: 'mainnet-beta', label: 'Mainnet' },
                  { id: 'devnet', label: 'Devnet' }
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => switchClusterMode(m.id)}
                    className={`py-1.5 rounded-md cursor-pointer transition-colors ${
                      cluster === m.id ? 'bg-white/[0.11] text-white font-semibold' : 'text-zinc-500'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="w-full py-2 px-3 rounded-lg bitmae-surface text-left text-zinc-200 flex items-center justify-between cursor-pointer"
              >
                <span>Appearance</span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-400">
                  {theme === 'dark' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                  <span>{theme === 'dark' ? 'Dark' : 'Light'}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenSettings();
                }}
                className="w-full py-2 px-3 rounded-lg bitmae-surface text-left text-zinc-200"
              >
                RPC & Cluster Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  openDepositModal('deposit');
                }}
                className="w-full py-2 px-3 rounded-lg bitmae-surface text-left text-zinc-200"
              >
                {isMainnetLive ? 'Deposit / Withdraw / Swap' : 'Manage Multi-Collateral'}
              </button>
              {canInstallPwa && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    triggerPwaInstall();
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-zinc-100 text-zinc-950 font-bold text-left cursor-pointer"
                >
                  Install Bitmae App
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
