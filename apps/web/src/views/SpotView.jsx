import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBitmae } from '../context/BitmaeContext';
import { useViewportLayout } from '../hooks/useMediaQuery';
import { formatUserError } from '../lib/errors';
import { formatPercent, formatPrice, formatUsd } from '../lib/format';
import {
  cancelSpotDcaTx,
  cancelSpotLimitOrderTx,
  fetchSpotCatalogData,
  fetchSpotDcaOrdersData,
  fetchSpotLimitOrdersData,
  fetchSpotSwapsApi,
  fetchSpotTokensByMints,
  getCachedSpotCatalog
} from '../lib/platformApi';
import { computeSpotCostBasis, loadLocalSpotSwaps, mergeSpotSwaps } from '../lib/spotHistory';
import { SpotStatsBar } from '../components/spot/SpotStatsBar';
import { WatchlistBar } from '../components/market/WatchlistBar';
import { SpotChart } from '../components/spot/SpotChart';
import { SpotFeedPanel } from '../components/spot/SpotFeedPanel';
import { SpotBottomTabs } from '../components/spot/SpotBottomTabs';
import { SpotOrderEntry } from '../components/spot/SpotOrderEntry';

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_MINT = 'So11111111111111111111111111111111111111112';

export const SpotView = () => {
  const {
    wallet,
    spotBalances,
    refreshSpotBalances,
    activeSpotMint,
    setActiveSpotMint,
    customSpotTokens,
    rememberSpotToken,
    setActiveMarketId,
    setActiveView,
    signAndSendRawBase64Tx,
    evaluateSpotAlerts,
    pushToast
  } = useBitmae();
  const { isCompactLandscape, isTabletPortrait, isDesktopWorkstation, isWideWorkstation } = useViewportLayout();

  const [catalog, setCatalog] = useState(() => getCachedSpotCatalog());
  const [quoteSym, setQuoteSym] = useState('USDC');
  const [bottomTab, setBottomTab] = useState('holdings'); // 'holdings' | 'limit' | 'dca'

  // Orders state
  const [limitOrders, setLimitOrders] = useState([]);
  const [dcaOrders, setDcaOrders] = useState([]);
  const [spotSwaps, setSpotSwaps] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [cancelingKey, setCancelingKey] = useState('');

  // Responsive layout parity with TradeView
  const [mobileTab, setMobileTab] = useState('chart'); // 'chart' | 'feed' | 'orders' (compact)
  const [tabletRightTab, setTabletRightTab] = useState('order'); // 'order' | 'feed'
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileSheetSide, setMobileSheetSide] = useState('BUY'); // 'BUY' | 'SELL'

  useEffect(() => {
    if (isDesktopWorkstation && mobileSheetOpen) setMobileSheetOpen(false);
  }, [isDesktopWorkstation, mobileSheetOpen]);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetchSpotCatalogData('');
      if (Array.isArray(res.tokens) && res.tokens.length > 0) {
        setCatalog((prev) => {
          const incomingMints = new Set(res.tokens.map((t) => t.mint));
          const customExtras = prev.filter((t) => t?.mint && !incomingMints.has(t.mint));
          return customExtras.length > 0 ? [...customExtras, ...res.tokens] : res.tokens;
        });
      }
    } catch {
      // retain existing catalog snapshot
    }
  }, []);

  useEffect(() => {
    loadCatalog();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadCatalog();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadCatalog]);

  useEffect(() => {
    evaluateSpotAlerts(catalog);
  }, [catalog, evaluateSpotAlerts]);

  useEffect(() => {
    const clean = String(activeSpotMint || '').trim();
    if (!clean || catalog.length === 0) return undefined;
    const upper = clean.toUpperCase();
    const inCatalog = catalog.some((t) => t.mint === clean || t.symbol.toUpperCase() === upper);
    const inCustom = Boolean(customSpotTokens?.[clean]);
    if (inCatalog || inCustom) return undefined;

    let cancelled = false;
    fetchSpotCatalogData(clean)
      .then((res) => {
        if (cancelled || !Array.isArray(res?.tokens)) return;
        const hit =
          res.tokens.find((t) => t.mint === clean || t.symbol.toUpperCase() === upper) || res.tokens[0];
        if (hit?.mint) {
          rememberSpotToken(hit);
          setCatalog((prev) => (prev.some((x) => x.mint === hit.mint) ? prev : [hit, ...prev]));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeSpotMint, catalog, customSpotTokens, rememberSpotToken]);

  const selectedToken = useMemo(() => {
    const clean = String(activeSpotMint || '').trim();
    const upper = clean.toUpperCase();
    return (
      catalog.find((t) => t.mint === clean || t.symbol.toUpperCase() === upper) ||
      customSpotTokens?.[clean] ||
      catalog[0] || {
        symbol: 'NVDAx',
        name: 'NVIDIA xStock',
        mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
        decimals: 8,
        category: 'STOCKS',
        assetClass: 'stock',
        complianceCategory: 'stock_spot',
        standard: 'Token-2022',
        perpMarketId: 'NVDA-PERP',
        usdPrice: 130.0
      }
    );
  }, [activeSpotMint, catalog, customSpotTokens]);

  // Periodically refresh live stats & price for custom searched/discovered Spot tokens
  useEffect(() => {
    const mint = String(selectedToken?.mint || '').trim();
    if (!mint || !selectedToken?.dynamicDiscovered) return undefined;
    let cancelled = false;
    const refreshCustom = async () => {
      try {
        const res = await fetchSpotTokensByMints([mint]);
        const fresh = res?.byMint?.[mint] || res?.tokens?.[0];
        if (!cancelled && fresh?.mint === mint) {
          rememberSpotToken(fresh);
          setCatalog((prev) =>
            prev.some((x) => x.mint === mint)
              ? prev.map((x) => (x.mint === mint ? { ...x, ...fresh } : x))
              : [fresh, ...prev]
          );
        }
      } catch {
        // retain last known quote/stats
      }
    };
    refreshCustom();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refreshCustom();
    }, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedToken?.mint, selectedToken?.dynamicDiscovered, rememberSpotToken]);

  const usdcToken = useMemo(
    () =>
      catalog.find((t) => t.mint === USDC_MINT) || {
        symbol: 'USDC',
        name: 'USD Coin',
        mint: USDC_MINT,
        decimals: 6,
        usdPrice: 1
      },
    [catalog]
  );

  const solToken = useMemo(
    () =>
      catalog.find((t) => t.mint === SOL_MINT) || {
        symbol: 'SOL',
        name: 'Solana',
        mint: SOL_MINT,
        decimals: 9,
        usdPrice: 60
      },
    [catalog]
  );

  const quoteToken = useMemo(() => {
    if (selectedToken.mint === USDC_MINT) return solToken;
    if (selectedToken.mint === SOL_MINT) return usdcToken;
    return quoteSym === 'SOL' ? solToken : usdcToken;
  }, [selectedToken.mint, quoteSym, solToken, usdcToken]);

  const getBalanceUi = useCallback(
    (mint) => {
      if (mint === SOL_MINT) return Number(spotBalances?.sol || 0);
      const hit = (spotBalances?.tokens || []).find((t) => t.mint === mint);
      return Number(hit?.amountUi || 0);
    },
    [spotBalances]
  );

  const selectedBalanceUi = getBalanceUi(selectedToken.mint);

  const loadSpotOrders = useCallback(async () => {
    if (!wallet.isConnected || !wallet.address) {
      setLimitOrders([]);
      setDcaOrders([]);
      return;
    }
    setOrdersLoading(true);
    try {
      const [limRes, dcaRes] = await Promise.allSettled([
        fetchSpotLimitOrdersData(wallet.address, 'active'),
        fetchSpotDcaOrdersData(wallet.address, 'active')
      ]);
      if (limRes.status === 'fulfilled') setLimitOrders(limRes.value.orders || []);
      if (dcaRes.status === 'fulfilled') setDcaOrders(dcaRes.value.orders || []);
    } finally {
      setOrdersLoading(false);
    }
  }, [wallet.isConnected, wallet.address]);

  useEffect(() => {
    loadSpotOrders();
  }, [loadSpotOrders]);

  const loadSpotSwaps = useCallback(async () => {
    if (!wallet.isConnected || !wallet.address) {
      setSpotSwaps([]);
      return;
    }
    const localRows = loadLocalSpotSwaps(wallet.address);
    setSpotSwaps((prev) => mergeSpotSwaps(prev.filter((r) => r.verified), localRows, catalog));
    try {
      const res = await fetchSpotSwapsApi(wallet.address, 100);
      setSpotSwaps(mergeSpotSwaps(res?.swaps || [], localRows, catalog));
    } catch {
      setSpotSwaps(mergeSpotSwaps([], localRows, catalog));
    }
  }, [wallet.isConnected, wallet.address, catalog]);

  useEffect(() => {
    loadSpotSwaps();
  }, [loadSpotSwaps]);

  const costBasisByMint = useMemo(() => computeSpotCostBasis(spotSwaps), [spotSwaps]);

  const handleCancelLimit = async (orderKey) => {
    if (!wallet.isConnected || !orderKey) return;
    setCancelingKey(orderKey);
    try {
      const res = await cancelSpotLimitOrderTx({ maker: wallet.address, order: orderKey });
      await signAndSendRawBase64Tx(res.transaction);
      pushToast('Limit Order Canceled', 'Escrow funds returned to your wallet.', 'success');
      await Promise.all([loadSpotOrders(), refreshSpotBalances()]);
    } catch (err) {
      pushToast('Cancel Failed', formatUserError(err), 'error');
    } finally {
      setCancelingKey('');
    }
  };

  const handleCancelDca = async (orderKey) => {
    if (!wallet.isConnected || !orderKey) return;
    setCancelingKey(orderKey);
    try {
      const res = await cancelSpotDcaTx({ user: wallet.address, order: orderKey });
      await signAndSendRawBase64Tx(res.transaction);
      pushToast('DCA Plan Canceled', 'Remaining funds refunded to your wallet.', 'success');
      await Promise.all([loadSpotOrders(), refreshSpotBalances()]);
    } catch (err) {
      pushToast('Cancel Failed', formatUserError(err), 'error');
    } finally {
      setCancelingKey('');
    }
  };

  const handleSelectToken = useCallback(
    (tok) => {
      if (!tok?.mint) return;
      rememberSpotToken(tok);
      setCatalog((prev) => (prev.some((x) => x.mint === tok.mint) ? prev : [tok, ...prev]));
      setActiveSpotMint(tok.mint);
    },
    [rememberSpotToken, setActiveSpotMint]
  );

  const handleTradePerp = useCallback(
    (perpMarketId) => {
      if (!perpMarketId) return;
      setActiveMarketId(perpMarketId);
      setActiveView('trade');
    },
    [setActiveMarketId, setActiveView]
  );

  const openMobileOrderSheet = useCallback((sideStr) => {
    setMobileSheetSide(sideStr === 'SELL' ? 'SELL' : 'BUY');
    setMobileSheetOpen(true);
  }, []);

  const refreshAll = useCallback(() => {
    refreshSpotBalances();
    loadSpotOrders();
    loadSpotSwaps();
  }, [refreshSpotBalances, loadSpotOrders, loadSpotSwaps]);

  const statsProps = {
    selectedToken,
    quoteToken,
    catalog,
    onSelectToken: handleSelectToken,
    spotBalances,
    selectedBalanceUi,
    onTradePerp: handleTradePerp
  };

  const orderEntryProps = {
    selectedToken,
    quoteToken,
    quoteSym,
    setQuoteSym,
    solToken,
    getBalanceUi,
    selectedBalanceUi,
    onOrderSuccess: loadSpotOrders,
    onSwapRecorded: loadSpotSwaps,
    onSwitchBottomTab: setBottomTab
  };

  const bottomTabsProps = {
    catalog,
    solToken,
    limitOrders,
    dcaOrders,
    spotSwaps,
    costBasisByMint,
    ordersLoading,
    cancelingKey,
    onCancelLimit: handleCancelLimit,
    onCancelDca: handleCancelDca,
    onRefresh: refreshAll,
    onSelectHolding: (tokOrMint) =>
      tokOrMint && typeof tokOrMint === 'object' ? handleSelectToken(tokOrMint) : setActiveSpotMint(tokOrMint),
    activeTab: bottomTab,
    onTabChange: setBottomTab
  };

  const livePx = Number(selectedToken.usdPrice || 0);
  const hasChg = selectedToken.priceChange24h !== null && selectedToken.priceChange24h !== undefined;
  const chg = Number(selectedToken.priceChange24h || 0);

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full max-w-full overflow-hidden bg-[#07080b]">
      {isWideWorkstation ? (
        /* WIDE DESKTOP 3-COLUMN WORKSTATION (>= 1280px) — Exact mirror of TradeView */
        <div className="flex flex-1 min-h-0 w-full overflow-hidden p-1.5 gap-1.5">
          <div className="flex-1 flex flex-col min-h-0 min-w-0 gap-1.5">
            <WatchlistBar
              mode="spot"
              spotCatalog={catalog}
              activeSpotMint={selectedToken.mint}
              onSelectSpotToken={handleSelectToken}
            />
            <SpotStatsBar {...statsProps} />
            <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden gap-1.5">
              <SpotChart selectedToken={selectedToken} quoteToken={quoteToken} />
              <SpotFeedPanel selectedToken={selectedToken} />
            </div>
            <SpotBottomTabs {...bottomTabsProps} />
          </div>
          <SpotOrderEntry {...orderEntryProps} />
        </div>
      ) : isDesktopWorkstation ? (
        /* DESKTOP / IPAD LANDSCAPE WORKSTATION (1024px–1279px) */
        <div className="flex flex-1 min-h-0 w-full overflow-hidden p-1.5 gap-1.5">
          <div className="flex-1 flex flex-col min-h-0 min-w-0 gap-1.5">
            <WatchlistBar
              mode="spot"
              spotCatalog={catalog}
              activeSpotMint={selectedToken.mint}
              onSelectSpotToken={handleSelectToken}
            />
            <SpotStatsBar {...statsProps} />
            <div className="flex-1 flex min-h-0 w-full overflow-hidden gap-1.5">
              <div className="flex-1 flex flex-col min-h-0 min-w-0 gap-1.5">
                <SpotChart selectedToken={selectedToken} quoteToken={quoteToken} />
                <SpotBottomTabs {...bottomTabsProps} />
              </div>
              <div className="w-[300px] shrink-0 h-full bitmae-card rounded-xl overflow-hidden flex flex-col">
                <div className="h-9 grid grid-cols-2 bg-white/[0.015] shrink-0 select-none">
                  {[
                    { id: 'order', label: 'Trade' },
                    { id: 'feed', label: 'Feed' }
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
                  {tabletRightTab === 'order' ? (
                    <SpotOrderEntry {...orderEntryProps} embedded />
                  ) : (
                    <SpotFeedPanel selectedToken={selectedToken} fullWidth />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : isCompactLandscape ? (
        /* COMPACT LANDSCAPE WORKSTATION */
        <div className="flex flex-1 flex-col min-h-0 w-full overflow-hidden bg-[#07090d]">
          <SpotStatsBar {...statsProps} edgeToEdge compactLandscape />
          <div className="flex-1 flex flex-row min-h-0 w-full overflow-hidden safe-pl safe-pr">
            <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
              <div className="grid grid-cols-3 h-[32px] bg-[#07090d] shrink-0 select-none">
                {[
                  { id: 'chart', label: 'Chart' },
                  { id: 'feed', label: 'Feed' },
                  { id: 'orders', label: `Orders (${limitOrders.length + dcaOrders.length})` }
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
                  <SpotChart selectedToken={selectedToken} quoteToken={quoteToken} edgeToEdge compactLandscape />
                </div>
                {mobileTab === 'feed' && <SpotFeedPanel selectedToken={selectedToken} fullWidth edgeToEdge />}
                {mobileTab === 'orders' && <SpotBottomTabs {...bottomTabsProps} edgeToEdge fullHeight />}
              </div>
            </div>
            <aside className="w-[126px] shrink-0 bg-[#0b0d12]/95 p-2 flex flex-col justify-between gap-2">
              <div className="p-2 rounded-xl bitmae-surface space-y-0.5 tabular-nums">
                <div className="text-[10px] text-zinc-400 truncate">
                  {selectedToken.symbol}/{quoteToken.symbol}
                </div>
                <div className="text-xs font-extrabold text-white">{livePx > 0 ? `$${formatPrice(livePx)}` : '—'}</div>
                <div className={`text-[10px] font-bold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                  {hasChg ? formatPercent(chg) : '—'}
                </div>
                <div className="text-[10px] text-zinc-400 pt-1">
                  {formatUsd(getBalanceUi(USDC_MINT), 0)}
                </div>
              </div>
              <div className="grid gap-1.5">
                <button
                  type="button"
                  onClick={() => openMobileOrderSheet('BUY')}
                  className="h-10 rounded-xl bg-emerald-500 text-zinc-950 font-extrabold text-xs uppercase cursor-pointer"
                >
                  Buy
                </button>
                <button
                  type="button"
                  onClick={() => openMobileOrderSheet('SELL')}
                  className="h-10 rounded-xl bg-rose-500 text-white font-extrabold text-xs uppercase cursor-pointer"
                >
                  Sell
                </button>
              </div>
            </aside>
          </div>
        </div>
      ) : (
        /* PORTRAIT PHONE & TABLET WORKSTATION */
        <div className="flex flex-1 flex-col min-h-0 w-full overflow-hidden bg-[#07090d]">
          <WatchlistBar
            mode="spot"
            spotCatalog={catalog}
            activeSpotMint={selectedToken.mint}
            onSelectSpotToken={handleSelectToken}
            edgeToEdge
          />
          <SpotStatsBar {...statsProps} edgeToEdge />
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col">
            {isTabletPortrait ? (
              <div className="h-[48dvh] min-h-[380px] w-full shrink-0 flex flex-row overflow-hidden">
                <div className="flex-1 flex flex-col min-h-0 min-w-0">
                  <SpotChart selectedToken={selectedToken} quoteToken={quoteToken} edgeToEdge />
                </div>
                <div className="w-[244px] shrink-0 flex flex-col min-h-0 overflow-hidden">
                  <SpotFeedPanel selectedToken={selectedToken} fullWidth edgeToEdge />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 h-[38px] bg-[#07090d] shrink-0 select-none">
                  {[
                    { id: 'chart', label: 'Chart' },
                    { id: 'feed', label: 'Feed' }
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
                    <SpotChart selectedToken={selectedToken} quoteToken={quoteToken} edgeToEdge />
                  </div>
                  {mobileTab === 'feed' && <SpotFeedPanel selectedToken={selectedToken} fullWidth edgeToEdge />}
                </div>
              </>
            )}

            <div className="flex-1 flex flex-col min-h-[240px] w-full">
              <SpotBottomTabs {...bottomTabsProps} edgeToEdge />
            </div>
          </div>

          {/* Sticky Mobile Buy / Sell Trade Dock matching TradeView */}
          <div className="shrink-0 px-3 py-2.5 bg-[#0b0d12]/95 backdrop-blur-xl">
            <div className="grid grid-cols-2 gap-2.5 max-w-lg mx-auto">
              <button
                type="button"
                onClick={() => openMobileOrderSheet('BUY')}
                className="h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-extrabold text-sm uppercase tracking-wider cursor-pointer"
              >
                Buy {selectedToken.symbol}
              </button>
              <button
                type="button"
                onClick={() => openMobileOrderSheet('SELL')}
                className="h-11 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-sm uppercase tracking-wider cursor-pointer"
              >
                Sell {selectedToken.symbol}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slide-up Mobile Trade Sheet */}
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
                <SpotOrderEntry
                  {...orderEntryProps}
                  isSheet
                  initialSide={mobileSheetSide}
                  onClose={() => setMobileSheetOpen(false)}
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
