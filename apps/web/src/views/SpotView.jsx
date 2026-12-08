import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  LineStyle,
  createChart
} from 'lightweight-charts';
import { useKatz } from '../context/KatzContext';
import { CoinIcon } from '../components/ui/KatzMark';
import { formatCompactUsd, formatPercent, formatPrice, formatUsd, truncatePubkey } from '../lib/format';
import { formatUserError } from '../lib/errors';
import {
  cancelSpotDcaTx,
  cancelSpotLimitOrderTx,
  createSpotDcaTx,
  createSpotLimitOrderTx,
  fetchSpotCandlesData,
  fetchSpotCatalogData,
  fetchSpotDcaOrdersData,
  fetchSpotLimitOrdersData
} from '../lib/platformApi';
import {
  ArrowRight,
  CandlestickChart,
  Clock,
  LineChart as LineChartIcon,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Wallet
} from 'lucide-react';

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_MINT = 'So11111111111111111111111111111111111111112';

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1D'];

const DCA_INTERVALS = [
  { label: 'Hourly', sec: 3600 },
  { label: 'Every 4h', sec: 14_400 },
  { label: 'Daily', sec: 86_400 },
  { label: 'Weekly', sec: 604_800 }
];

const LIMIT_EXPIRIES = [
  { label: '24 Hours', sec: 86_400 },
  { label: '7 Days', sec: 7 * 86_400 },
  { label: '30 Days', sec: 30 * 86_400 },
  { label: 'No Expiry', sec: 0 }
];

function toBaseUnitsStr(uiAmount, decimals = 6) {
  const raw = String(uiAmount ?? '').trim();
  if (!raw || !/^\d+(\.\d+)?$/.test(raw)) return '0';
  const [whole, frac = ''] = raw.split('.');
  const dec = Math.max(0, Math.min(18, Number(decimals || 0)));
  const padded = (frac + '0'.repeat(dec)).slice(0, dec);
  try {
    const val = BigInt(whole || '0') * (10n ** BigInt(dec)) + BigInt(padded || '0');
    return val.toString();
  } catch {
    return '0';
  }
}

function fromBaseUnits(rawStr, decimals = 6) {
  try {
    const n = Number(rawStr || 0);
    if (!Number.isFinite(n)) return 0;
    return n / Math.pow(10, decimals);
  } catch {
    return 0;
  }
}

function getPriceFormat(price) {
  const abs = Math.abs(Number(price || 0));
  if (abs === 0) return { type: 'price', precision: 2, minMove: 0.01 };
  if (abs < 0.001) return { type: 'price', precision: 6, minMove: 0.000001 };
  if (abs < 0.01) return { type: 'price', precision: 5, minMove: 0.00001 };
  if (abs < 2) return { type: 'price', precision: 4, minMove: 0.0001 };
  if (abs < 100) return { type: 'price', precision: 3, minMove: 0.001 };
  return { type: 'price', precision: 2, minMove: 0.01 };
}

export const SpotView = () => {
  const {
    wallet,
    setIsConnectModalOpen,
    cluster,
    switchClusterMode,
    theme,
    platformConfig,
    accountProfile,
    spotBalances,
    refreshSpotBalances,
    activeSpotMint,
    setActiveSpotMint,
    setActiveMarketId,
    setActiveView,
    signAndSendRawBase64Tx,
    pushToast
  } = useKatz();

  const [catalog, setCatalog] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [catalogLoading, setCatalogLoading] = useState(true);

  const [mobileSection, setMobileSection] = useState('trade'); // 'assets' | 'chart' | 'trade' | 'orders'
  const [bottomTab, setBottomTab] = useState('holdings'); // 'holdings' | 'limit' | 'dca'

  // Execution state
  const [orderTab, setOrderTab] = useState('market'); // 'market' | 'limit' | 'dca'
  const [side, setSide] = useState('BUY'); // 'BUY' | 'SELL'
  const [quoteSym, setQuoteSym] = useState('USDC');
  const [amountInput, setAmountInput] = useState('50');
  const [slippageBps, setSlippageBps] = useState(50);
  const [quoteData, setQuoteData] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Limit & DCA params
  const [limitPriceInput, setLimitPriceInput] = useState('');
  const [limitExpirySec, setLimitExpirySec] = useState(7 * 86_400);
  const [dcaCount, setDcaCount] = useState('5');
  const [dcaIntervalSec, setDcaIntervalSec] = useState(86_400);
  const [dcaMinPrice, setDcaMinPrice] = useState('');
  const [dcaMaxPrice, setDcaMaxPrice] = useState('');

  // Orders
  const [limitOrders, setLimitOrders] = useState([]);
  const [dcaOrders, setDcaOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [cancelingKey, setCancelingKey] = useState('');

  // Chart state
  const chartContainerRef = useRef(null);
  const chartInstanceRef = useRef(null);
  const mainSeriesRef = useRef(null);
  const volSeriesRef = useRef(null);
  const selectedPriceRef = useRef(100);
  const [chartInterval, setChartInterval] = useState('1h');
  const [chartType, setChartType] = useState('candles');
  const [chartSource, setChartSource] = useState('Solana DEX Pools');
  const [candlesLoading, setCandlesLoading] = useState(false);

  const isLight = theme === 'light';
  const isMainnet = cluster === 'mainnet-beta';

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetchSpotCatalogData('');
      if (Array.isArray(res.tokens) && res.tokens.length > 0) {
        setCatalog(res.tokens);
      }
    } catch {
      // keep existing catalog cleanly
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
    const timer = setInterval(loadCatalog, 15_000);
    return () => clearInterval(timer);
  }, [loadCatalog]);

  // Debounced live token search when user types query
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return undefined;
    }
    const localHits = catalog.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q.toLowerCase()) ||
        t.name.toLowerCase().includes(q.toLowerCase()) ||
        t.mint.toLowerCase() === q.toLowerCase()
    );
    setSearchResults(localHits);

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetchSpotCatalogData(q);
        if (Array.isArray(res.tokens)) {
          const seen = new Set(localHits.map((x) => x.mint));
          const merged = [...localHits];
          for (const row of res.tokens) {
            if (!seen.has(row.mint)) {
              seen.add(row.mint);
              merged.push(row);
            }
          }
          setSearchResults(merged);
        }
      } catch {
        // retain local hits cleanly
      } finally {
        setSearching(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [searchQuery, catalog]);

  const displayedTokens = useMemo(() => {
    const base = searchResults !== null ? searchResults : catalog;
    return base.filter((t) => {
      if (categoryFilter === 'ALL') return true;
      return String(t.category || '').toUpperCase() === categoryFilter;
    });
  }, [searchResults, catalog, categoryFilter]);

  const selectedToken = useMemo(() => {
    const all = [...(searchResults || []), ...catalog];
    return (
      all.find((t) => t.mint === activeSpotMint || t.symbol.toUpperCase() === String(activeSpotMint || '').toUpperCase()) ||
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
  }, [activeSpotMint, catalog, searchResults]);
  selectedPriceRef.current = Number(selectedToken.usdPrice || 0);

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

  // Prevent paying with identical asset
  const quoteToken = useMemo(() => {
    if (selectedToken.mint === USDC_MINT) return solToken;
    if (selectedToken.mint === SOL_MINT) return usdcToken;
    return quoteSym === 'SOL' ? solToken : usdcToken;
  }, [selectedToken.mint, quoteSym, solToken, usdcToken]);

  const inputToken = side === 'BUY' ? quoteToken : selectedToken;
  const outputToken = side === 'BUY' ? selectedToken : quoteToken;

  const getBalanceUi = useCallback(
    (mint) => {
      if (mint === SOL_MINT) return Number(spotBalances?.sol || 0);
      const hit = (spotBalances?.tokens || []).find((t) => t.mint === mint);
      return Number(hit?.amountUi || 0);
    },
    [spotBalances]
  );

  const inputBalanceUi = getBalanceUi(inputToken.mint);
  const selectedBalanceUi = getBalanceUi(selectedToken.mint);

  // Seed Limit price cleanly whenever selected token changes
  useEffect(() => {
    const px = Number(selectedToken.usdPrice || 0);
    if (px > 0) {
      setLimitPriceInput(px < 1 ? px.toFixed(6) : px < 10 ? px.toFixed(4) : px.toFixed(2));
    }
  }, [selectedToken.mint]);

  // Compliance gating inspection
  const complianceBlockReason = useMemo(() => {
    const policy = platformConfig?.compliancePolicy;
    if (!policy) return '';
    const productKey = selectedToken.assetClass === 'stock' ? 'stock_spot' : 'crypto_spot';
    const requiredTier = Number(policy.products?.[productKey]?.minKycTier || 0);
    const currentTier =
      accountProfile?.account?.kycStatus === 'approved' ? Number(accountProfile.account.kycTier || 0) : 0;
    if (requiredTier > 0 && currentTier < requiredTier) {
      return `${selectedToken.symbol} requires Verification Tier ${requiredTier}. Complete onboarding in Account before trading.`;
    }
    return '';
  }, [platformConfig?.compliancePolicy, accountProfile, selectedToken.assetClass, selectedToken.symbol]);

  // Load Spot Limit & DCA orders when wallet connected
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

  // Debounced live swap quote for Market tab
  useEffect(() => {
    setQuoteData(null);
    setQuoteError('');
    if (orderTab !== 'market') return undefined;
    const rawAmt = toBaseUnitsStr(amountInput, inputToken.decimals);
    if (rawAmt === '0' || BigInt(rawAmt) <= 0n || inputToken.mint === outputToken.mint) {
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setQuoteLoading(true);
      setQuoteError('');
      try {
        const qs = new URLSearchParams({
          inputMint: inputToken.mint,
          outputMint: outputToken.mint,
          amount: rawAmt,
          slippageBps: String(slippageBps)
        });
        if (wallet.address) qs.set('taker', wallet.address);
        const res = await fetch(`/api/mainnet/swap-quote?${qs.toString()}`);
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || json?.ok === false) {
          throw new Error(json?.error || 'No liquid Mainnet route found');
        }
        setQuoteData(json);
      } catch (err) {
        if (!cancelled) {
          setQuoteData(null);
          setQuoteError(formatUserError(err));
        }
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [orderTab, amountInput, inputToken.mint, inputToken.decimals, outputToken.mint, slippageBps, wallet.address]);

  // Chart mount + candle rendering
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return undefined;

    const chart = createChart(el, {
      layout: {
        background: { color: 'transparent' },
        textColor: isLight ? '#52525b' : '#71717a',
        fontFamily: 'Plus Jakarta Sans, sans-serif',
        fontSize: 11
      },
      grid: {
        vertLines: { color: isLight ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.03)' },
        horzLines: { color: isLight ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.03)' }
      },
      crosshair: {
        vertLine: { color: 'rgba(161,161,170,0.35)', width: 1, style: LineStyle.Dashed },
        horzLine: { color: 'rgba(161,161,170,0.35)', width: 1, style: LineStyle.Dashed }
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.1, bottom: 0.22 }
      },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false
      }
    });

    chartInstanceRef.current = chart;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) chart.applyOptions({ width, height });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartInstanceRef.current = null;
      mainSeriesRef.current = null;
      volSeriesRef.current = null;
    };
  }, [isLight]);

  useEffect(() => {
    const chart = chartInstanceRef.current;
    if (!chart || !selectedToken.mint) return undefined;
    let active = true;

    const pf = getPriceFormat(selectedPriceRef.current || 100);
    if (mainSeriesRef.current) {
      try {
        chart.removeSeries(mainSeriesRef.current);
      } catch {}
    }
    if (volSeriesRef.current) {
      try {
        chart.removeSeries(volSeriesRef.current);
      } catch {}
    }

    const mainSeries =
      chartType === 'area'
        ? chart.addSeries(AreaSeries, {
            lineColor: '#34d399',
            topColor: 'rgba(52, 211, 153, 0.24)',
            bottomColor: 'rgba(52, 211, 153, 0.01)',
            lineWidth: 2,
            priceFormat: pf
          })
        : chart.addSeries(CandlestickSeries, {
            upColor: '#10b981',
            downColor: '#f43f5e',
            borderVisible: false,
            wickUpColor: '#10b981',
            wickDownColor: '#f43f5e',
            priceFormat: pf
          });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: ''
    });
    volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    mainSeriesRef.current = mainSeries;
    volSeriesRef.current = volSeries;

    setCandlesLoading(true);
    fetchSpotCandlesData(selectedToken.mint, chartInterval, 140)
      .then((res) => {
        if (!active || !mainSeriesRef.current) return;
        const rows = Array.isArray(res.candles) ? res.candles : [];
        setChartSource(res.source || 'Solana DEX Pools');
        if (rows.length > 0) {
          mainSeries.applyOptions({
            priceFormat: getPriceFormat(rows[rows.length - 1].close || selectedPriceRef.current || 100)
          });
          if (chartType === 'area') {
            mainSeries.setData(rows.map((c) => ({ time: c.time, value: c.close })));
          } else {
            mainSeries.setData(rows);
          }
          volSeries.setData(
            rows.map((c) => ({
              time: c.time,
              value: c.volume || 0,
              color: c.close >= c.open ? 'rgba(16,185,129,0.22)' : 'rgba(244,63,94,0.22)'
            }))
          );
          chart.timeScale().fitContent();
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCandlesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedToken.mint, chartInterval, chartType, isLight]);

  // Execute Spot Action
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!wallet.isConnected || !wallet.address) {
      setIsConnectModalOpen(true);
      return;
    }
    if (!isMainnet) {
      switchClusterMode('mainnet-beta');
      pushToast('Switched to Mainnet · Live', 'Spot swaps, xStocks & limit orders execute on Mainnet.', 'info');
      return;
    }
    if (complianceBlockReason) {
      pushToast('Verification Required', complianceBlockReason, 'error');
      setActiveView('portfolio');
      return;
    }

    setSubmitting(true);
    try {
      if (orderTab === 'market') {
        const rawAmt = toBaseUnitsStr(amountInput, inputToken.decimals);
        if (rawAmt === '0' || BigInt(rawAmt) <= 0n) {
          throw new Error('Enter a valid amount greater than 0.');
        }
        const matchingQuote =
          quoteData?.rawQuote &&
          quoteData.rawQuote.inputMint === inputToken.mint &&
          quoteData.rawQuote.outputMint === outputToken.mint &&
          String(quoteData.rawQuote.inAmount || '') === rawAmt
            ? quoteData.rawQuote
            : null;
        const txRes = await fetch('/api/mainnet/swap-tx', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            quoteResponse: matchingQuote,
            userPublicKey: wallet.address,
            inputMint: inputToken.mint,
            outputMint: outputToken.mint,
            amountRaw: rawAmt,
            slippageBps
          })
        });
        const txJson = await txRes.json();
        if (!txRes.ok || txJson?.ok === false || !txJson?.swapTransaction) {
          throw new Error(txJson?.error || 'Failed to construct swap transaction');
        }
        const sent = await signAndSendRawBase64Tx(txJson.swapTransaction);
        pushToast(
          `Spot ${side === 'BUY' ? 'Buy' : 'Sell'} Filled`,
          `${side === 'BUY' ? outputToken.symbol : inputToken.symbol} · Tx ${sent.signature?.slice(0, 8)}...`,
          'success'
        );
        await refreshSpotBalances();
      } else if (orderTab === 'limit') {
        const tgtPx = Number(limitPriceInput || 0);
        const uiAmt = Number(amountInput || 0);
        if (!Number.isFinite(uiAmt) || uiAmt <= 0 || !Number.isFinite(tgtPx) || tgtPx <= 0) {
          throw new Error('Enter a valid limit price and amount.');
        }
        const quoteUsd = quoteToken.symbol === 'USDC' ? 1 : Number(solToken.usdPrice || 60);
        const makingAmount = toBaseUnitsStr(amountInput, inputToken.decimals);
        const expectedOutUi =
          side === 'BUY' ? (uiAmt * quoteUsd) / tgtPx : (uiAmt * tgtPx) / Math.max(0.0001, quoteUsd);
        const takingAmount = toBaseUnitsStr(expectedOutUi.toFixed(outputToken.decimals), outputToken.decimals);
        if (makingAmount === '0' || takingAmount === '0') {
          throw new Error('Order size too small for token precision.');
        }
        const expiredAt = limitExpirySec > 0 ? Math.floor(Date.now() / 1000) + limitExpirySec : null;
        const created = await createSpotLimitOrderTx({
          maker: wallet.address,
          inputMint: inputToken.mint,
          outputMint: outputToken.mint,
          makingAmount,
          takingAmount,
          expiredAt
        });
        const sent = await signAndSendRawBase64Tx(created.transaction);
        pushToast(
          'Spot Limit Order Placed',
          `${side} ${selectedToken.symbol} @ $${formatPrice(tgtPx)} · Tx ${sent.signature?.slice(0, 8)}...`,
          'success'
        );
        await Promise.all([loadSpotOrders(), refreshSpotBalances()]);
        setBottomTab('limit');
      } else {
        const uiAmt = Number(amountInput || 0);
        const ordersNum = Math.round(Number(dcaCount || 0));
        if (!Number.isFinite(uiAmt) || uiAmt <= 0 || ordersNum < 2) {
          throw new Error('Recurring DCA requires a positive total amount and >= 2 orders.');
        }
        const inAmount = Number(toBaseUnitsStr(amountInput, inputToken.decimals));
        const created = await createSpotDcaTx({
          user: wallet.address,
          inputMint: inputToken.mint,
          outputMint: outputToken.mint,
          inAmount,
          numberOfOrders: ordersNum,
          intervalSec: dcaIntervalSec,
          minPrice: dcaMinPrice ? Number(dcaMinPrice) : null,
          maxPrice: dcaMaxPrice ? Number(dcaMaxPrice) : null
        });
        const sent = await signAndSendRawBase64Tx(created.transaction);
        pushToast(
          'Recurring DCA Started',
          `${ordersNum} orders into ${outputToken.symbol} · Tx ${sent.signature?.slice(0, 8)}...`,
          'success'
        );
        await Promise.all([loadSpotOrders(), refreshSpotBalances()]);
        setBottomTab('dca');
      }
    } catch (err) {
      pushToast('Spot Execution Failed', formatUserError(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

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

  const estMarketOutUi = quoteData ? fromBaseUnits(quoteData.outAmount, outputToken.decimals) : 0;
  const estLimitOutUi = useMemo(() => {
    const uiAmt = Number(amountInput || 0);
    const tgtPx = Number(limitPriceInput || 0);
    if (!uiAmt || !tgtPx) return 0;
    const quoteUsd = quoteToken.symbol === 'USDC' ? 1 : Number(solToken.usdPrice || 60);
    return side === 'BUY' ? (uiAmt * quoteUsd) / tgtPx : (uiAmt * tgtPx) / Math.max(0.0001, quoteUsd);
  }, [amountInput, limitPriceInput, side, quoteToken.symbol, solToken.usdPrice]);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#07080b] select-none overflow-hidden">
      {/* Mobile Section Tabs */}
      <div className="lg:hidden grid grid-cols-4 gap-1 px-3 py-2 border-b border-white/[0.06] bg-[#0a0c11] shrink-0 text-xs">
        {[
          { id: 'assets', label: 'Assets' },
          { id: 'chart', label: 'Chart' },
          { id: 'trade', label: 'Trade' },
          { id: 'orders', label: `Orders (${limitOrders.length + dcaOrders.length})` }
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setMobileSection(t.id)}
            className={`py-1.5 rounded-lg font-bold cursor-pointer ${
              mobileSection === t.id ? 'bg-white/[0.1] text-white' : 'text-zinc-500'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Main 3-Pane Spot Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden">
        {/* LEFT PANE: Curated Crypto & Tokenized Stocks Selector */}
        <aside
          className={`${
            mobileSection === 'assets' ? 'flex' : 'hidden lg:flex'
          } lg:col-span-3 flex-col min-h-0 border-r border-white/[0.05] bg-[#090b10]`}
        >
          <div className="p-3 space-y-2.5 border-b border-white/[0.05] shrink-0">
            <div className="flex items-center justify-between">
              <div className="text-xs font-extrabold text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                <span>Spot &amp; Tokenized Stocks</span>
              </div>
              <button
                type="button"
                onClick={() => loadCatalog()}
                className="text-zinc-500 hover:text-white cursor-pointer"
                title="Refresh Spot Prices"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="katz-input px-2.5 py-1.5 rounded-xl flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search NVDAx, TSLAx, SOL or mint..."
                className="bg-transparent text-xs text-white placeholder-zinc-500 w-full focus:outline-none"
              />
              {searching && <span className="text-[10px] text-zinc-500">...</span>}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto thin-scrollbar pb-0.5">
              {[
                { id: 'ALL', label: 'All' },
                { id: 'STOCKS', label: 'Stocks' },
                { id: 'SOLANA', label: 'Solana' },
                { id: 'CRYPTO', label: 'Crypto' },
                { id: 'MEMES', label: 'Memes' },
                { id: 'STABLES', label: 'Stables' }
              ].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategoryFilter(c.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    categoryFilter === c.id ? 'bg-white/[0.11] text-white' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto thin-scrollbar p-1.5 space-y-0.5">
            {displayedTokens.map((t) => {
              const active = t.mint === selectedToken.mint;
              const px = Number(t.usdPrice || t.initialPrice || 0);
              const hasChg = t.priceChange24h !== null && t.priceChange24h !== undefined;
              const chg = Number(t.priceChange24h || 0);
              return (
                <button
                  key={t.mint}
                  type="button"
                  onClick={() => {
                    setActiveSpotMint(t.mint);
                    if (mobileSection === 'assets') setMobileSection('trade');
                  }}
                  className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                    active ? 'bg-white/[0.08]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CoinIcon symbol={t.symbol} size="w-6 h-6" logoUrl={t.logoUrl} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-white truncate">{t.symbol}</span>
                        {t.assetClass === 'stock' && (
                          <span className="px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-300 text-[9px] font-bold">
                            Stock
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 truncate">{t.name}</div>
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    <div className="text-xs font-bold text-zinc-100">{px > 0 ? `$${formatPrice(px)}` : '—'}</div>
                    <div
                      className={`text-[10px] font-semibold ${
                        hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'
                      }`}
                    >
                      {hasChg ? formatPercent(chg) : t.standard || 'SPL'}
                    </div>
                  </div>
                </button>
              );
            })}
            {displayedTokens.length === 0 && (
              <div className="py-8 text-center text-xs text-zinc-500">
                No matching Solana Spot or Stock tokens found.
              </div>
            )}
          </div>
        </aside>

        {/* CENTER PANE: Chart & Holdings / Open Orders */}
        <section
          className={`${
            mobileSection === 'chart' || mobileSection === 'orders' ? 'flex' : 'hidden lg:flex'
          } lg:col-span-6 flex-col min-h-0 border-r border-white/[0.05] overflow-hidden`}
        >
          {/* Active Token Header */}
          <div className="px-4 py-2.5 border-b border-white/[0.05] bg-[#0a0c11] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <CoinIcon symbol={selectedToken.symbol} size="w-7 h-7" logoUrl={selectedToken.logoUrl} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold text-white">
                    {selectedToken.symbol}/{quoteToken.symbol}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[10px] font-bold text-zinc-300">
                    SPOT
                  </span>
                  {selectedToken.assetClass === 'stock' && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-bold text-sky-300">
                      Tokenized Stock · Token-2022
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-zinc-500 truncate">
                  {selectedToken.name} · {truncatePubkey(selectedToken.mint, 5, 5)}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4 tabular-nums">
              <div>
                <div className="text-sm font-extrabold text-white">
                  {selectedToken.usdPrice ? `$${formatPrice(selectedToken.usdPrice)}` : '—'}
                </div>
                <div className="text-[10px] text-zinc-500">
                  {selectedToken.liquidity ? `Liq ${formatCompactUsd(selectedToken.liquidity)}` : chartSource}
                </div>
              </div>
              {selectedToken.perpMarketId && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveMarketId(selectedToken.perpMarketId);
                    setActiveView('trade');
                  }}
                  className="px-2.5 py-1.5 rounded-lg katz-surface text-[11px] font-bold text-emerald-300 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <span>Trade Perp</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Chart */}
          <div className={`${mobileSection === 'orders' ? 'hidden lg:flex' : 'flex'} flex-col flex-1 min-h-[240px]`}>
            <div className="px-3 py-1.5 border-b border-white/[0.04] flex items-center justify-between text-[11px] shrink-0">
              <div className="flex items-center gap-1">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setChartInterval(tf)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      chartInterval === tf ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                {candlesLoading && <span className="text-zinc-500">Loading chart...</span>}
                <button
                  type="button"
                  onClick={() => setChartType((t) => (t === 'candles' ? 'area' : 'candles'))}
                  className="p-1 rounded hover:bg-white/[0.06] text-zinc-400 hover:text-white cursor-pointer"
                  title="Toggle Chart Type"
                >
                  {chartType === 'candles' ? <LineChartIcon className="w-3.5 h-3.5" /> : <CandlestickChart className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
            <div ref={chartContainerRef} className="flex-1 w-full min-h-[200px]" />
          </div>

          {/* Bottom Tabs: Holdings / Limit Orders / DCA Plans */}
          <div className={`${mobileSection === 'chart' ? 'hidden lg:flex' : 'flex'} flex-col h-56 lg:h-60 border-t border-white/[0.06] bg-[#090b10] shrink-0`}>
            <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.05] text-xs shrink-0">
              <div className="flex items-center gap-2">
                {[
                  { id: 'holdings', label: `Wallet Holdings (${(spotBalances?.tokens?.length || 0) + (spotBalances?.sol > 0 ? 1 : 0)})` },
                  { id: 'limit', label: `Limit Orders (${limitOrders.length})` },
                  { id: 'dca', label: `DCA Plans (${dcaOrders.length})` }
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setBottomTab(tab.id)}
                    className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                      bottomTab === tab.id ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  refreshSpotBalances();
                  loadSpotOrders();
                }}
                className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${spotBalances.loading || ordersLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto thin-scrollbar p-2.5 text-xs tabular-nums">
              {bottomTab === 'holdings' && (
                <div className="space-y-1.5">
                  {!wallet.isConnected ? (
                    <div className="py-8 text-center text-zinc-500">Connect your Solana wallet to view SPL &amp; Token-2022 stock balances.</div>
                  ) : (
                    <>
                      <div className="katz-surface rounded-xl px-3 py-2 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <CoinIcon symbol="SOL" size="w-5 h-5" />
                          <div>
                            <span className="font-bold text-white">SOL</span>
                            <span className="ml-2 text-[10px] text-zinc-500">Native Solana</span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-bold text-white">{Number(spotBalances.sol || 0).toFixed(4)} SOL</div>
                          <div className="text-[10px] text-zinc-400">
                            {formatUsd(Number(spotBalances.sol || 0) * Number(solToken.usdPrice || 60))}
                          </div>
                        </div>
                      </div>
                      {(spotBalances.tokens || []).map((tok) => {
                        const match = catalog.find((c) => c.mint === tok.mint);
                        const px = Number(match?.usdPrice || 0);
                        return (
                          <div key={tok.mint} className="katz-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <CoinIcon symbol={tok.symbol} size="w-5 h-5" />
                              <div className="min-w-0">
                                <div className="font-bold text-white flex items-center gap-1.5">
                                  <span>{tok.symbol}</span>
                                  <span className="text-[9px] px-1 py-0.2 rounded bg-white/[0.06] text-zinc-400">
                                    {tok.standard}
                                  </span>
                                </div>
                                <div className="text-[10px] text-zinc-500 truncate">{tok.name}</div>
                              </div>
                            </div>
                            <div className="flex items-center gap-3">
                              <div className="text-right">
                                <div className="font-bold text-white">
                                  {tok.amountUi.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                                </div>
                                {px > 0 && <div className="text-[10px] text-zinc-400">{formatUsd(tok.amountUi * px)}</div>}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveSpotMint(tok.mint);
                                  setSide(tok.mint === USDC_MINT ? 'BUY' : 'SELL');
                                  setMobileSection('trade');
                                }}
                                className="px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[10px] font-bold text-white cursor-pointer"
                              >
                                Trade
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {(spotBalances.tokens || []).length === 0 && (
                        <div className="text-center py-4 text-zinc-500 text-[11px]">
                          No SPL or Token-2022 balances found on {wallet.address.slice(0, 6)}...
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {bottomTab === 'limit' && (
                <div className="space-y-1.5">
                  {limitOrders.map((o) => (
                    <div key={o.orderKey} className="katz-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">
                          {o.makingAmountUi} {o.inputSymbol} → {o.takingAmountUi} {o.outputSymbol}
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          Status: {o.status} · {truncatePubkey(o.orderKey, 5, 5)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={cancelingKey === o.orderKey}
                        onClick={() => handleCancelLimit(o.orderKey)}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        {cancelingKey === o.orderKey ? '...' : 'Cancel'}
                      </button>
                    </div>
                  ))}
                  {limitOrders.length === 0 && (
                    <div className="py-8 text-center text-zinc-500">No active on-chain Spot Limit Orders.</div>
                  )}
                </div>
              )}

              {bottomTab === 'dca' && (
                <div className="space-y-1.5">
                  {dcaOrders.map((o) => (
                    <div key={o.orderKey} className="katz-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">
                          {o.inputSymbol} → {o.outputSymbol} (Every {Math.round((o.cycleFrequency || 3600) / 3600)}h)
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          Order {truncatePubkey(o.orderKey, 5, 5)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={cancelingKey === o.orderKey}
                        onClick={() => handleCancelDca(o.orderKey)}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        {cancelingKey === o.orderKey ? '...' : 'Cancel'}
                      </button>
                    </div>
                  ))}
                  {dcaOrders.length === 0 && (
                    <div className="py-8 text-center text-zinc-500">No active Recurring DCA schedules.</div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT PANE: Spot Order Ticket */}
        <aside
          className={`${
            mobileSection === 'trade' ? 'flex' : 'hidden lg:flex'
          } lg:col-span-3 flex-col min-h-0 overflow-y-auto thin-scrollbar p-3.5 bg-[#0a0c11]`}
        >
          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            {!isMainnet && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-200 flex items-center justify-between gap-2 text-[11px]">
                <span>Switch to Mainnet · Live for Spot &amp; Stocks.</span>
                <button
                  type="button"
                  onClick={() => switchClusterMode('mainnet-beta')}
                  className="px-2 py-1 rounded-lg bg-amber-400 text-zinc-950 font-bold shrink-0 cursor-pointer"
                >
                  Go Mainnet
                </button>
              </div>
            )}

            {complianceBlockReason && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-200 space-y-1.5 text-[11px]">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Verification Gate Active</span>
                </div>
                <p>{complianceBlockReason}</p>
                <button
                  type="button"
                  onClick={() => setActiveView('portfolio')}
                  className="px-2.5 py-1 rounded-lg bg-rose-400 text-zinc-950 font-bold cursor-pointer"
                >
                  Open Account Verification →
                </button>
              </div>
            )}

            {/* Mode Switcher */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0e1017]">
              {[
                { id: 'market', label: 'Market' },
                { id: 'limit', label: 'Limit' },
                { id: 'dca', label: 'DCA' }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setOrderTab(m.id)}
                  className={`py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
                    orderTab === m.id ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Buy / Sell Toggle */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setSide('BUY')}
                className={`py-2 rounded-xl font-extrabold cursor-pointer transition-colors ${
                  side === 'BUY' ? 'bg-emerald-500 text-zinc-950' : 'katz-surface text-zinc-400 hover:text-white'
                }`}
              >
                Buy {selectedToken.symbol}
              </button>
              <button
                type="button"
                onClick={() => setSide('SELL')}
                className={`py-2 rounded-xl font-extrabold cursor-pointer transition-colors ${
                  side === 'SELL' ? 'bg-rose-500 text-white' : 'katz-surface text-zinc-400 hover:text-white'
                }`}
              >
                Sell {selectedToken.symbol}
              </button>
            </div>

            {/* Quote Currency */}
            {selectedToken.mint !== USDC_MINT && selectedToken.mint !== SOL_MINT && (
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{side === 'BUY' ? 'Pay With' : 'Receive In'}</span>
                <div className="flex items-center gap-1">
                  {['USDC', 'SOL'].map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setQuoteSym(sym)}
                      className={`px-2 py-0.5 rounded-md font-bold cursor-pointer ${
                        quoteSym === sym ? 'bg-white/[0.12] text-white' : 'katz-surface text-zinc-500'
                      }`}
                    >
                      {sym}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Amount Box */}
            <div className="katz-surface rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{orderTab === 'dca' ? `Total Deposit (${inputToken.symbol})` : `You Pay (${inputToken.symbol})`}</span>
                <span className="tabular-nums">
                  Bal: {inputBalanceUi.toFixed(inputToken.decimals >= 8 ? 4 : 2)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="flex-1 bg-transparent text-lg font-extrabold text-white focus:outline-none tabular-nums min-w-0"
                  placeholder="0.00"
                />
                <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.06] shrink-0">
                  <CoinIcon symbol={inputToken.symbol} size="w-4 h-4" />
                  <span className="font-bold text-white">{inputToken.symbol}</span>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {[0.25, 0.5, 0.75, 1].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      if (inputBalanceUi > 0) {
                        const raw = inputBalanceUi * pct;
                        const safe = inputToken.mint === SOL_MINT && pct === 1 ? Math.max(0, raw - 0.01) : raw;
                        setAmountInput(safe > 0 ? safe.toFixed(inputToken.decimals >= 8 ? 4 : 2) : '0');
                      } else if (inputToken.symbol === 'USDC') {
                        setAmountInput(String(Math.round(pct * 100)));
                      }
                    }}
                    className="py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-[10px] font-bold text-zinc-300 cursor-pointer"
                  >
                    {pct === 1 ? 'MAX' : `${pct * 100}%`}
                  </button>
                ))}
              </div>
            </div>

            {/* Limit Price Controls */}
            {orderTab === 'limit' && (
              <div className="katz-surface rounded-2xl p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Target Price (USD per {selectedToken.symbol})</span>
                  <button
                    type="button"
                    onClick={() => {
                      const px = Number(selectedToken.usdPrice || 0);
                      if (px > 0) setLimitPriceInput(px.toFixed(px < 1 ? 6 : 2));
                    }}
                    className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
                  >
                    Use Market
                  </button>
                </div>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={limitPriceInput}
                  onChange={(e) => setLimitPriceInput(e.target.value)}
                  className="w-full katz-input px-3 py-2 rounded-xl text-white font-bold tabular-nums"
                />
                <div className="grid grid-cols-5 gap-1">
                  {[-5, -2, 2, 5, 10].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => {
                        const base = Number(selectedToken.usdPrice || limitPriceInput || 1);
                        const next = base * (1 + pct / 100);
                        setLimitPriceInput(next < 1 ? next.toFixed(6) : next.toFixed(2));
                      }}
                      className="py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-[10px] font-semibold text-zinc-300 cursor-pointer"
                    >
                      {pct > 0 ? `+${pct}%` : `${pct}%`}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-zinc-400">Order Expiry</span>
                  <select
                    value={limitExpirySec}
                    onChange={(e) => setLimitExpirySec(Number(e.target.value))}
                    className="katz-input px-2.5 py-1 rounded-lg text-[11px] text-white"
                  >
                    {LIMIT_EXPIRIES.map((ex) => (
                      <option key={ex.label} value={ex.sec} className="bg-[#0b0d12]">
                        {ex.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Recurring DCA Controls */}
            {orderTab === 'dca' && (
              <div className="katz-surface rounded-2xl p-3 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">Total Orders (≥ 2)</label>
                    <input
                      type="number"
                      min="2"
                      max="100"
                      value={dcaCount}
                      onChange={(e) => setDcaCount(e.target.value)}
                      className="w-full katz-input px-2.5 py-1.5 rounded-xl text-white font-bold tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Frequency</span>
                    </label>
                    <select
                      value={dcaIntervalSec}
                      onChange={(e) => setDcaIntervalSec(Number(e.target.value))}
                      className="w-full katz-input px-2.5 py-1.5 rounded-xl text-white text-xs"
                    >
                      {DCA_INTERVALS.map((iv) => (
                        <option key={iv.sec} value={iv.sec} className="bg-[#0b0d12]">
                          {iv.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-500">Min Price (opt)</label>
                    <input
                      type="number"
                      step="any"
                      value={dcaMinPrice}
                      onChange={(e) => setDcaMinPrice(e.target.value)}
                      placeholder="Any"
                      className="w-full katz-input px-2.5 py-1.5 rounded-xl text-white tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-500">Max Price (opt)</label>
                    <input
                      type="number"
                      step="any"
                      value={dcaMaxPrice}
                      onChange={(e) => setDcaMaxPrice(e.target.value)}
                      placeholder="Any"
                      className="w-full katz-input px-2.5 py-1.5 rounded-xl text-white tabular-nums"
                    />
                  </div>
                </div>

                <div className="text-[10px] text-zinc-500">
                  Each cycle executes ~{(Number(amountInput || 0) / Math.max(2, Number(dcaCount || 2))).toFixed(4)} {inputToken.symbol} automatically (~$50 total minimum).
                </div>
              </div>
            )}

            {/* Receive Summary */}
            <div className="katz-surface rounded-2xl p-3 space-y-2 tabular-nums">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Estimated Receive ({outputToken.symbol})</span>
                <span className="font-bold text-white">
                  {orderTab === 'market'
                    ? quoteLoading
                      ? 'Quoting...'
                      : estMarketOutUi > 0
                        ? `${estMarketOutUi.toFixed(outputToken.decimals >= 8 ? 5 : 4)} ${outputToken.symbol}`
                        : '—'
                    : orderTab === 'limit'
                      ? `${estLimitOutUi > 0 ? estLimitOutUi.toFixed(outputToken.decimals >= 8 ? 5 : 4) : '—'} ${outputToken.symbol}`
                      : `Avg over ${dcaCount} fills`}
                </span>
              </div>

              {orderTab === 'market' && (
                <>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span>Slippage</span>
                    <div className="flex items-center gap-1">
                      {[30, 50, 100].map((bps) => (
                        <button
                          key={bps}
                          type="button"
                          onClick={() => setSlippageBps(bps)}
                          className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                            slippageBps === bps ? 'bg-white/[0.1] text-white' : 'text-zinc-500'
                          }`}
                        >
                          {(bps / 100).toFixed(1)}%
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span>Platform Fee ({platformConfig?.userFeeProfile?.tier || 'Bronze'})</span>
                    <span className="text-zinc-300 font-semibold">
                      {quoteData?.feeBps ?? platformConfig?.userFeeProfile?.effectiveSwapFeeBps ?? platformConfig?.swapFeeBps ?? 0} bps
                    </span>
                  </div>
                  {quoteData?.priceImpactPct !== undefined && (
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span>Price Impact</span>
                      <span className={Number(quoteData.priceImpactPct) > 0.01 ? 'text-amber-300' : 'text-emerald-400'}>
                        {(Number(quoteData.priceImpactPct) * 100).toFixed(2)}%
                      </span>
                    </div>
                  )}
                </>
              )}

              {quoteError && orderTab === 'market' && (
                <div className="text-[11px] text-rose-400">{quoteError}</div>
              )}
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={submitting || (orderTab === 'market' && (!quoteData || quoteLoading) && isMainnet && wallet.isConnected)}
              className={`w-full py-3 rounded-xl font-extrabold text-xs cursor-pointer transition-colors disabled:opacity-50 flex items-center justify-center gap-2 ${
                !wallet.isConnected
                  ? 'bg-zinc-100 hover:bg-white text-zinc-950'
                  : side === 'BUY'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
                    : 'bg-rose-500 hover:bg-rose-400 text-white'
              }`}
            >
              {!wallet.isConnected ? (
                <>
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Connect Wallet to Trade Spot</span>
                </>
              ) : submitting ? (
                <span>Confirm in Wallet...</span>
              ) : (
                <span>
                  {orderTab === 'market'
                    ? `${side === 'BUY' ? 'Buy' : 'Sell'} ${selectedToken.symbol} Instantly`
                    : orderTab === 'limit'
                      ? `Place ${side === 'BUY' ? 'Buy' : 'Sell'} Limit Order`
                      : `Start ${dcaCount}x Recurring DCA`}
                </span>
              )}
            </button>

            <div className="text-[10px] text-zinc-500 text-center">
              Your wallet holds <strong className="text-zinc-300">{selectedBalanceUi.toFixed(selectedToken.decimals >= 8 ? 4 : 2)} {selectedToken.symbol}</strong> · Non-custodial Solana atomic settlement.
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
};
