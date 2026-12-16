import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { MarketStatsBar } from '../components/market/MarketStatsBar';
import { WatchlistBar } from '../components/market/WatchlistBar';
import { PerpChart } from '../components/chart/PerpChart';
import { DepthLadder } from '../components/book/DepthLadder';
import { OrderEntry } from '../components/order/OrderEntry';
import { BottomTabs } from '../components/tabs/BottomTabs';
import { useBitmae } from '../context/BitmaeContext';
import { useViewportLayout } from '../hooks/useMediaQuery';
import { formatPairText, formatPrice, formatPercent, formatUsd } from '../lib/format';

export const TradeView = () => {
  const { activeMarket, prices, portfolioStats, livePositions, wallet, setIsConnectModalOpen } = useBitmae();
  const { isCompactLandscape, isTabletPortrait, isDesktopWorkstation, isWideWorkstation } = useViewportLayout();

  const [mobileTab, setMobileTab] = useState('chart');
  const [tabletRightTab, setTabletRightTab] = useState('order');
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileSheetSide, setMobileSheetSide] = useState(true);

  useEffect(() => {
    if (isDesktopWorkstation && mobileSheetOpen) setMobileSheetOpen(false);
  }, [isDesktopWorkstation, mobileSheetOpen]);

  const openMobileOrderSheet = useCallback(
    (isLongSide) => {
      if (!wallet.isConnected) {
        setIsConnectModalOpen(true);
        return;
      }
      setMobileSheetSide(isLongSide);
      setMobileSheetOpen(true);
    },
    [wallet.isConnected, setIsConnectModalOpen]
  );

  const pData = prices[activeMarket?.id] || {};
  const livePx = Number(pData.price || (activeMarket?.marketKind === 1 ? activeMarket.initialPrice : 0));
  const chg = Number(pData.change24h || 0);

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full max-w-full overflow-hidden bg-[#07080b]">
      {isWideWorkstation ? (
        /* WIDE DESKTOP 3-COLUMN WORKSTATION (>= 1280px) */
        <div className="flex flex-1 min-h-0 w-full overflow-hidden p-1.5 gap-1.5">
          <div className="flex-1 flex flex-col min-h-0 min-w-0 gap-1.5">
            <WatchlistBar mode="perp" />
            <MarketStatsBar />
            <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden gap-1.5">
              <PerpChart />
              <DepthLadder />
            </div>
            <BottomTabs />
          </div>
          <OrderEntry />
        </div>
      ) : isDesktopWorkstation ? (
        /* DESKTOP / IPAD LANDSCAPE WORKSTATION (1024px–1279px) */
        <div className="flex flex-1 min-h-0 w-full overflow-hidden p-1.5 gap-1.5">
          <div className="flex-1 flex flex-col min-h-0 min-w-0 gap-1.5">
            <WatchlistBar mode="perp" />
            <MarketStatsBar />
            <div className="flex-1 flex min-h-0 w-full overflow-hidden gap-1.5">
              <div className="flex-1 flex flex-col min-h-0 min-w-0 gap-1.5">
                <PerpChart />
                <BottomTabs />
              </div>
              <div className="w-[300px] shrink-0 h-full bitmae-card rounded-xl overflow-hidden flex flex-col">
                <div className="h-9 grid grid-cols-3 bg-white/[0.015] shrink-0 select-none">
                  {[
                    { id: 'order', label: 'Trade' },
                    { id: 'book', label: 'Book' },
                    { id: 'trades', label: 'Trades' }
                  ].map((rt) => (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => setTabletRightTab(rt.id)}
                      className={`h-full text-xs font-bold cursor-pointer ${
                        tabletRightTab === rt.id ? 'text-white bg-white/[0.06]' : 'text-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      {rt.label}
                    </button>
                  ))}
                </div>
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  {tabletRightTab === 'order' && <OrderEntry embedded />}
                  {tabletRightTab === 'book' && (
                    <DepthLadder fullWidth forcedTab="book" onPricePick={() => setTabletRightTab('order')} />
                  )}
                  {tabletRightTab === 'trades' && (
                    <DepthLadder fullWidth forcedTab="trades" onPricePick={() => setTabletRightTab('order')} />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : isCompactLandscape ? (
        /* COMPACT LANDSCAPE WORKSTATION */
        <div className="flex flex-1 flex-col min-h-0 w-full overflow-hidden bg-[#07090d]">
          <MarketStatsBar edgeToEdge compactLandscape />
          <div className="flex-1 flex flex-row min-h-0 w-full overflow-hidden safe-pl safe-pr">
            <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
              <div className="grid grid-cols-4 h-[32px] bg-[#07090d] shrink-0 select-none">
                {[
                  { id: 'chart', label: 'Chart' },
                  { id: 'book', label: 'Book' },
                  { id: 'trades', label: 'Trades' },
                  { id: 'positions', label: `Positions (${livePositions.length})` }
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMobileTab(t.id)}
                    className={`h-full text-[11px] font-bold ${
                      mobileTab === t.id ? 'text-white bg-white/[0.06]' : 'text-zinc-500'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className={mobileTab === 'chart' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
                  <PerpChart edgeToEdge compactLandscape />
                </div>
                {mobileTab === 'book' && <DepthLadder fullWidth edgeToEdge forcedTab="book" onPricePick={() => openMobileOrderSheet(true)} />}
                {mobileTab === 'trades' && <DepthLadder fullWidth edgeToEdge forcedTab="trades" />}
                {mobileTab === 'positions' && <BottomTabs edgeToEdge fullHeight />}
              </div>
            </div>
            <aside className="w-[126px] shrink-0 bg-[#0b0d12]/95 p-2 flex flex-col justify-between gap-2">
              <div className="p-2 rounded-xl bitmae-surface space-y-0.5 tabular-nums">
                <div className="text-[10px] text-zinc-400 truncate">{formatPairText(activeMarket)}</div>
                <div className="text-xs font-extrabold text-white">${formatPrice(livePx)}</div>
                <div className={`text-[10px] font-bold ${chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {formatPercent(chg)}
                </div>
                <div className="text-[10px] text-zinc-400 pt-1">{formatUsd(portfolioStats.availableBalance, 0)}</div>
              </div>
              <div className="grid gap-1.5">
                <button
                  type="button"
                  onClick={() => openMobileOrderSheet(true)}
                  className="h-10 rounded-xl bg-emerald-500 text-zinc-950 font-extrabold text-xs uppercase cursor-pointer"
                >
                  Long
                </button>
                <button
                  type="button"
                  onClick={() => openMobileOrderSheet(false)}
                  className="h-10 rounded-xl bg-rose-500 text-white font-extrabold text-xs uppercase cursor-pointer"
                >
                  Short
                </button>
              </div>
            </aside>
          </div>
        </div>
      ) : (
        /* PORTRAIT PHONE & TABLET WORKSTATION */
        <div className="flex flex-1 flex-col min-h-0 w-full overflow-hidden bg-[#07090d]">
          <WatchlistBar mode="perp" edgeToEdge />
          <MarketStatsBar edgeToEdge />
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col">
            {isTabletPortrait ? (
              <div className="h-[48dvh] min-h-[380px] w-full shrink-0 flex flex-row overflow-hidden">
                <div className="flex-1 flex flex-col min-h-0 min-w-0">
                  <PerpChart edgeToEdge />
                </div>
                <div className="w-[244px] shrink-0 flex flex-col min-h-0 overflow-hidden">
                  <DepthLadder fullWidth edgeToEdge onPricePick={() => openMobileOrderSheet(true)} />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 h-[38px] bg-[#07090d] shrink-0 select-none">
                  {[
                    { id: 'chart', label: 'Chart' },
                    { id: 'book', label: 'Order Book' },
                    { id: 'trades', label: 'Trades' }
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setMobileTab(t.id)}
                      className={`h-full text-xs font-bold ${
                        mobileTab === t.id ? 'text-white bg-white/[0.06]' : 'text-zinc-500'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="h-[50dvh] min-h-[340px] w-full shrink-0 flex flex-col overflow-hidden">
                  <div className={mobileTab === 'chart' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
                    <PerpChart edgeToEdge />
                  </div>
                  {mobileTab === 'book' && (
                    <DepthLadder fullWidth edgeToEdge forcedTab="book" onPricePick={() => openMobileOrderSheet(true)} />
                  )}
                  {mobileTab === 'trades' && <DepthLadder fullWidth edgeToEdge forcedTab="trades" />}
                </div>
              </>
            )}

            <div className="flex-1 flex flex-col min-h-[240px] w-full">
              <BottomTabs edgeToEdge />
            </div>
          </div>

          <div className="shrink-0 px-3 py-2.5 bg-[#0b0d12]/95 backdrop-blur-xl">
            <div className="grid grid-cols-2 gap-2.5 max-w-lg mx-auto">
              <button
                type="button"
                onClick={() => openMobileOrderSheet(true)}
                className="h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-extrabold text-sm uppercase tracking-wider cursor-pointer"
              >
                Long
              </button>
              <button
                type="button"
                onClick={() => openMobileOrderSheet(false)}
                className="h-11 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-sm uppercase tracking-wider cursor-pointer"
              >
                Short
              </button>
            </div>
          </div>
        </div>
      )}

      {mobileSheetOpen &&
        !isDesktopWorkstation &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex flex-col justify-end items-center bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileSheetOpen(false)}
          >
            <div
              className="w-full max-w-[500px] mx-auto max-h-[90dvh] bitmae-panel rounded-t-3xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex justify-center pt-2.5 pb-1">
                <div className="w-10 h-1 rounded-full bg-white/15" />
              </div>
              <div className="flex-1 overflow-y-auto thin-scrollbar safe-pb-sheet">
                <OrderEntry isSheet initialSide={mobileSheetSide} onClose={() => setMobileSheetOpen(false)} />
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
