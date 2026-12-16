import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  AreaSeries,
  HistogramSeries,
  LineSeries,
  LineStyle
} from 'lightweight-charts';
import { fetchMarketCandles } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { calcBollingerBands, calcEMA, calcVWAP } from '../../lib/chartIndicators';
import { formatPairText, formatPrice } from '../../lib/format';
import { CandlestickChart, LineChart as LineChartIcon, Activity, Maximize2, Minimize2, Pencil, RefreshCw } from 'lucide-react';
import ChartDrawingOverlay from './ChartDrawingOverlay';
import { ChartWatermark } from './ChartWatermark';

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1D'];
const perpCandlesCache = new Map();
const PERP_CANDLES_TTL_MS = 30_000;

function getCachedPerpCandles(marketId, interval) {
  const key = `${marketId}:${interval}`;
  const hit = perpCandlesCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > PERP_CANDLES_TTL_MS) {
    perpCandlesCache.delete(key);
    return null;
  }
  return hit.candles;
}

function setCachedPerpCandles(marketId, interval, candles) {
  if (!Array.isArray(candles) || candles.length === 0) return;
  const key = `${marketId}:${interval}`;
  if (perpCandlesCache.size >= 60) {
    const oldest = perpCandlesCache.keys().next().value;
    if (oldest) perpCandlesCache.delete(oldest);
  }
  perpCandlesCache.set(key, { ts: Date.now(), candles });
}

function getPriceFormat(price) {
  const abs = Math.abs(Number(price || 0));
  if (abs === 0) return { type: 'price', precision: 2, minMove: 0.01 };
  if (abs < 0.00001) return { type: 'price', precision: 8, minMove: 0.00000001 };
  if (abs < 0.0001) return { type: 'price', precision: 7, minMove: 0.0000001 };
  if (abs < 0.001) return { type: 'price', precision: 6, minMove: 0.000001 };
  if (abs < 0.01) return { type: 'price', precision: 5, minMove: 0.00001 };
  if (abs < 2) return { type: 'price', precision: 4, minMove: 0.0001 };
  if (abs < 100) return { type: 'price', precision: 3, minMove: 0.001 };
  return { type: 'price', precision: 2, minMove: 0.01 };
}

function mergeOlderCandles(olderRows, existingRows) {
  const byTime = new Map();
  for (const row of existingRows || []) {
    if (row && Number.isFinite(row.time)) byTime.set(row.time, row);
  }
  const earliest = existingRows?.[0]?.time ?? Infinity;
  let addedCount = 0;
  for (const row of olderRows || []) {
    if (row && Number.isFinite(row.time) && row.time < earliest && !byTime.has(row.time)) {
      byTime.set(row.time, row);
      addedCount++;
    }
  }
  const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return { merged, addedCount };
}

export const PerpChart = ({ edgeToEdge = false, compactLandscape = false }) => {
  const { activeMarket, prices, livePositions, openOrders, priceAlerts, theme, apiAvailable } = useBitmae();
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const mainSeriesRef = useRef(null);
  const volSeriesRef = useRef(null);
  const indicatorSeriesRef = useRef([]);
  const priceLinesRef = useRef([]);
  const alertLinesRef = useRef([]);
  const candlesRef = useRef([]);
  const indicatorsMenuRef = useRef(null);
  const lastReloadNonceRef = useRef(0);
  const historyLoadingRef = useRef(false);
  const hasMoreHistoryRef = useRef(true);
  const loadOlderHistoryRef = useRef(null);
  const loadVersionRef = useRef(0);

  const [interval, setIntervalState] = useState('1h');
  const [chartType, setChartType] = useState('candles'); // 'candles' | 'area'
  const [showIndicatorsMenu, setShowIndicatorsMenu] = useState(false);
  const [showPosLines, setShowPosLines] = useState(true);
  const [candlesLoading, setCandlesLoading] = useState(false);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [hasEmptyCandles, setHasEmptyCandles] = useState(false);
  const [candlesError, setCandlesError] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [seriesVersion, setSeriesVersion] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileDrawOpen, setMobileDrawOpen] = useState(false);
  const [hoverCandle, setHoverCandle] = useState(null);
  const [indicators, setIndicators] = useState({
    ema9: false,
    ema21: false,
    ema50: false,
    bb: false,
    vwap: false
  });

  const activePriceEntry = prices[activeMarket?.id] || {};
  const livePx = Number(
    activePriceEntry.price || (activeMarket?.marketKind === 1 ? activeMarket.initialPrice : 0)
  );
  const hasLiveTick = Boolean(
    activePriceEntry.publishTime || activePriceEntry.binanceLive || activePriceEntry.priceSource || activeMarket?.marketKind === 1
  );
  const isLight = theme === 'light';

  useEffect(() => {
    if (!showIndicatorsMenu) return undefined;
    const onPointerDown = (e) => {
      if (indicatorsMenuRef.current && !indicatorsMenuRef.current.contains(e.target)) {
        setShowIndicatorsMenu(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setShowIndicatorsMenu(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showIndicatorsMenu]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target;
      const tag = el?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= TIMEFRAMES.length) {
        setIntervalState(TIMEFRAMES[n - 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Mount chart instance
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const chart = createChart(el, {
      layout: {
        background: { color: 'transparent' },
        textColor: isLight ? '#52525b' : '#71717a',
        fontFamily: 'Plus Jakarta Sans, sans-serif',
        fontSize: 11,
        attributionLogo: false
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

    chartRef.current = chart;

    let prevWidth = el.clientWidth || 0;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          if (prevWidth <= 0 && candlesRef.current.length > 0) {
            const total = candlesRef.current.length;
            if (total > 120) {
              chart.timeScale().setVisibleLogicalRange({ from: total - 120, to: total + 4 });
            } else {
              chart.timeScale().fitContent();
            }
          }
        }
        prevWidth = width;
      }
    });
    ro.observe(el);

    chart.subscribeCrosshairMove((param) => {
      if (!param?.time || !mainSeriesRef.current) {
        setHoverCandle(null);
        return;
      }
      const d = param.seriesData.get(mainSeriesRef.current);
      if (d) setHoverCandle(d);
    });

    const onVisibleRange = (range) => {
      if (range && range.from < 20) {
        loadOlderHistoryRef.current?.();
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleRange);

    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleRange);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volSeriesRef.current = null;
      indicatorSeriesRef.current = [];
      priceLinesRef.current = [];
    };
  }, [isLight]);

  // Load candles when market, interval, or chartType changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !activeMarket) return undefined;

    let cancelled = false;
    const version = ++loadVersionRef.current;
    historyLoadingRef.current = false;
    hasMoreHistoryRef.current = activeMarket?.marketKind !== 1;
    setLoadingMoreHistory(false);
    setHoverCandle(null);

    const forceFetch = reloadNonce !== lastReloadNonceRef.current;
    lastReloadNonceRef.current = reloadNonce;

    const clearOldSeries = () => {
      if (mainSeriesRef.current) {
        try { chart.removeSeries(mainSeriesRef.current); } catch {}
        mainSeriesRef.current = null;
      }
      if (volSeriesRef.current) {
        try { chart.removeSeries(volSeriesRef.current); } catch {}
        volSeriesRef.current = null;
      }
      for (const entry of indicatorSeriesRef.current) {
        try { chart.removeSeries(entry?.series || entry); } catch {}
      }
      indicatorSeriesRef.current = [];
      priceLinesRef.current = [];
    };

    const renderPerpSeries = (candles) => {
      candlesRef.current = candles;
      clearOldSeries();

      const priceFormat = getPriceFormat(candles[candles.length - 1]?.close || livePx);
      const mainSeries =
        chartType === 'area'
          ? chart.addSeries(AreaSeries, {
              lineColor: isLight ? '#18181b' : '#e4e4e7',
              topColor: isLight ? 'rgba(24,24,27,0.14)' : 'rgba(244,244,245,0.16)',
              bottomColor: isLight ? 'rgba(24,24,27,0.01)' : 'rgba(244,244,245,0.01)',
              lineWidth: 2,
              priceFormat
            })
          : chart.addSeries(CandlestickSeries, {
              upColor: '#10b981',
              downColor: '#f43f5e',
              borderUpColor: '#10b981',
              borderDownColor: '#f43f5e',
              wickUpColor: '#10b981',
              wickDownColor: '#f43f5e',
              priceFormat
            });

      mainSeriesRef.current = mainSeries;
      if (candles.length > 0) {
        if (chartType === 'area') {
          mainSeries.setData(candles.map((c) => ({ time: c.time, value: c.close })));
        } else {
          mainSeries.setData(candles);
        }
      }
      setSeriesVersion((v) => v + 1);

      const volSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: ''
      });
      volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      if (candles.length > 0) {
        volSeries.setData(
          candles.map((c) => ({
            time: c.time,
            value: c.volume,
            color: c.close >= c.open ? 'rgba(16,185,129,0.22)' : 'rgba(244,63,94,0.22)'
          }))
        );
      }
      volSeriesRef.current = volSeries;

      if (candles.length > 0) {
        const addLine = (computeFn, color, lineWidth = 1) => {
          const ls = chart.addSeries(LineSeries, { color, lineWidth, priceLineVisible: false, lastValueVisible: false });
          ls.setData(computeFn(candles));
          indicatorSeriesRef.current.push({ series: ls, compute: computeFn });
        };
        if (indicators.ema9) addLine((rows) => calcEMA(rows, 9), isLight ? '#18181b' : '#f4f4f5', 1);
        if (indicators.ema21) addLine((rows) => calcEMA(rows, 21), isLight ? '#52525b' : '#a1a1aa', 1);
        if (indicators.ema50) addLine((rows) => calcEMA(rows, 50), isLight ? '#71717a' : '#71717a', 1);
        if (indicators.vwap) addLine((rows) => calcVWAP(rows), isLight ? '#0369a1' : '#d4d4d8', 1);
        if (indicators.bb) {
          addLine((rows) => calcBollingerBands(rows, 20, 2).upper, isLight ? 'rgba(24,24,27,0.35)' : 'rgba(244,244,245,0.4)', 1);
          addLine((rows) => calcBollingerBands(rows, 20, 2).lower, isLight ? 'rgba(24,24,27,0.35)' : 'rgba(244,244,245,0.4)', 1);
        }

        const total = candles.length;
        if (total > 120) {
          chart.timeScale().setVisibleLogicalRange({ from: total - 120, to: total + 4 });
        } else {
          chart.timeScale().fitContent();
        }
        setHasEmptyCandles(false);
        setCandlesError('');
      } else {
        setHasEmptyCandles(true);
      }
    };

    loadOlderHistoryRef.current = async () => {
      if (cancelled || historyLoadingRef.current || !hasMoreHistoryRef.current) return;
      const current = candlesRef.current;
      if (!Array.isArray(current) || current.length === 0 || current.length >= 3000) {
        hasMoreHistoryRef.current = false;
        return;
      }
      const earliest = current[0]?.time;
      if (!earliest) return;

      historyLoadingRef.current = true;
      setLoadingMoreHistory(true);
      try {
        const older = await fetchMarketCandles(activeMarket, interval, 400, {
          ...(apiAvailable ? { apiBase: '' } : {}),
          before: earliest
        });
        if (cancelled || loadVersionRef.current !== version || !mainSeriesRef.current || !chartRef.current) return;
        const { merged, addedCount } = mergeOlderCandles(older, candlesRef.current);
        if (addedCount === 0) {
          hasMoreHistoryRef.current = false;
          return;
        }
        const prevRange = chartRef.current.timeScale().getVisibleLogicalRange();
        candlesRef.current = merged;
        setCachedPerpCandles(activeMarket.id, interval, merged);

        mainSeriesRef.current.setData(
          chartType === 'area' ? merged.map((c) => ({ time: c.time, value: c.close })) : merged
        );
        if (volSeriesRef.current) {
          volSeriesRef.current.setData(
            merged.map((c) => ({
              time: c.time,
              value: c.volume,
              color: c.close >= c.open ? 'rgba(16,185,129,0.22)' : 'rgba(244,63,94,0.22)'
            }))
          );
        }
        for (const item of indicatorSeriesRef.current) {
          try {
            if (item?.series && item?.compute) item.series.setData(item.compute(merged));
          } catch {}
        }
        if (prevRange) {
          chartRef.current.timeScale().setVisibleLogicalRange({
            from: prevRange.from + addedCount,
            to: prevRange.to + addedCount
          });
        }
      } catch {
        // retain current range cleanly on transient error
      } finally {
        if (!cancelled && loadVersionRef.current === version) {
          historyLoadingRef.current = false;
          setLoadingMoreHistory(false);
        }
      }
    };

    const cached = !forceFetch ? getCachedPerpCandles(activeMarket.id, interval) : null;
    if (cached && cached.length > 0) {
      setCandlesLoading(false);
      setCandlesError('');
      renderPerpSeries(cached);
      return () => {
        cancelled = true;
      };
    }

    setCandlesLoading(true);
    setHasEmptyCandles(false);
    setCandlesError('');
    (async () => {
      try {
        const candles = await fetchMarketCandles(activeMarket, interval, 500, {
          ...(apiAvailable ? { apiBase: '' } : {}),
          ...(livePx > 0 ? { livePrice: livePx } : {})
        });
        if (cancelled || !chartRef.current) return;
        const rows = Array.isArray(candles) ? candles : [];
        if (rows.length > 0) setCachedPerpCandles(activeMarket.id, interval, rows);
        renderPerpSeries(rows);
      } catch (err) {
        if (cancelled || !chartRef.current) return;
        candlesRef.current = [];
        clearOldSeries();
        setHasEmptyCandles(true);
        setCandlesError(err?.message || 'Unable to load chart feed');
      } finally {
        if (!cancelled) setCandlesLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeMarket?.id, interval, chartType, indicators, isLight, reloadNonce]);

  // Update last candle live only once a verified live price tick arrives
  useEffect(() => {
    const main = mainSeriesRef.current;
    const list = candlesRef.current;
    if (!main || !list.length || !livePx || !hasLiveTick) return;
    const last = list[list.length - 1];
    if (!last?.close) return;
    if (activeMarket?.marketKind === 0 && Math.abs(livePx - last.close) / last.close > 0.25) return;
    const updated = {
      ...last,
      close: livePx,
      high: Math.max(last.high, livePx),
      low: Math.min(last.low, livePx)
    };
    list[list.length - 1] = updated;
    try {
      if (chartType === 'area') {
        main.update({ time: updated.time, value: livePx });
      } else {
        main.update(updated);
      }
    } catch {}
  }, [livePx, hasLiveTick, activeMarket?.marketKind, chartType]);

  // Draw Position Entry / Liq / TP / SL & Resting Order Price Lines
  useEffect(() => {
    const main = mainSeriesRef.current;
    if (!main) return;
    for (const pl of priceLinesRef.current) {
      try { main.removePriceLine(pl); } catch {}
    }
    priceLinesRef.current = [];
    if (!showPosLines || !activeMarket) return;

    const addOverlayLine = (price, color, title, style = LineStyle.Dashed) => {
      if (!price || price <= 0) return;
      try {
        const line = main.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle: style,
          axisLabelVisible: true,
          title
        });
        priceLinesRef.current.push(line);
      } catch {}
    };

    const pos = livePositions.find((p) => p.marketId === activeMarket.id);
    if (pos) {
      addOverlayLine(pos.entryPrice, pos.isLong ? '#34d399' : '#fb7185', `Entry ${pos.isLong ? 'L' : 'S'}`, LineStyle.Solid);
      addOverlayLine(pos.liqPrice, '#fb7185', 'Liq', LineStyle.Dotted);
      if (pos.tpPrice > 0) addOverlayLine(pos.tpPrice, '#34d399', 'TP');
      if (pos.slPrice > 0) addOverlayLine(pos.slPrice, '#fb7185', 'SL');
    }

    const marketOrders = (openOrders || []).filter((o) => o.marketId === activeMarket.id);
    for (const o of marketOrders) {
      const ordType = String(o.orderType || o.type || '').toUpperCase();
      if (ordType === 'TWAP') continue;
      const px = Number(o.triggerPrice || o.stopPrice || o.price || 0);
      if (px <= 0) continue;
      if (ordType === 'TP') {
        addOverlayLine(px, '#34d399', 'TP', LineStyle.Dashed);
      } else if (ordType === 'SL') {
        addOverlayLine(px, '#fb7185', 'SL', LineStyle.Dashed);
      } else if (ordType === 'STOP' || ordType === 'STOP_LIMIT') {
        addOverlayLine(
          px,
          '#f59e0b',
          `${ordType === 'STOP_LIMIT' ? 'Stop-Limit' : 'Stop'} ${o.isLong ? 'L' : 'S'}`,
          LineStyle.Dashed
        );
      } else {
        addOverlayLine(
          px,
          o.isLong ? '#60a5fa' : '#f59e0b',
          o.isLong ? 'Limit Bid' : 'Limit Ask',
          LineStyle.Dashed
        );
      }
    }
  }, [livePositions, openOrders, activeMarket?.id, showPosLines, seriesVersion]);

  // Draw Active Price Alert Thresholds as dashed neutral chart lines
  useEffect(() => {
    const main = mainSeriesRef.current;
    if (!main) return;
    for (const al of alertLinesRef.current) {
      try { main.removePriceLine(al); } catch {}
    }
    alertLinesRef.current = [];
    if (!activeMarket?.id) return;

    const matching = (priceAlerts || []).filter(
      (a) => a.active && a.kind !== 'spot' && a.assetId === activeMarket.id
    );
    for (const a of matching) {
      try {
        const line = main.createPriceLine({
          price: Number(a.targetPrice),
          color: isLight ? '#52525b' : '#e4e4e7',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `Alert ${a.direction === 'below' ? '≤' : '≥'}`
        });
        alertLinesRef.current.push(line);
      } catch {}
    }
  }, [priceAlerts, activeMarket?.id, isLight, seriesVersion]);

  const lastBar = hoverCandle || candlesRef.current[candlesRef.current.length - 1];

  return (
    <div
      className={`${
        isFullscreen ? 'fixed inset-2 z-[90] bitmae-panel rounded-2xl' : 'flex-1 min-w-0 h-full'
      } ${edgeToEdge ? 'bg-[#07090d]' : 'bitmae-card rounded-xl'} flex flex-col overflow-hidden select-none relative`}
    >
      {/* Chart Toolbar */}
      <div className="h-[38px] px-3 flex items-center justify-between gap-2 bg-white/[0.015] shrink-0 text-xs">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setIntervalState(tf)}
              className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                interval === tf ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {tf}
            </button>
          ))}

          <span className="text-zinc-800 mx-1">|</span>

          <button
            type="button"
            onClick={() => setChartType((t) => (t === 'candles' ? 'area' : 'candles'))}
            className="px-2 py-1 rounded-md text-[11px] font-semibold text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
          >
            {chartType === 'candles' ? <CandlestickChart className="w-3.5 h-3.5" /> : <LineChartIcon className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{chartType === 'candles' ? 'Candles' : 'Area'}</span>
          </button>

          <div ref={indicatorsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setShowIndicatorsMenu((v) => !v)}
              className="px-2 py-1 rounded-md text-[11px] font-semibold text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Indicators</span>
            </button>
            {showIndicatorsMenu && (
              <div className="absolute top-8 left-0 w-44 bitmae-panel rounded-xl p-2 z-50 space-y-1 shadow-2xl">
                {[
                  { id: 'ema9', label: 'EMA 9' },
                  { id: 'ema21', label: 'EMA 21' },
                  { id: 'ema50', label: 'EMA 50' },
                  { id: 'bb', label: 'Bollinger (20,2)' },
                  { id: 'vwap', label: 'VWAP' }
                ].map((ind) => (
                  <label key={ind.id} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-white/[0.04] cursor-pointer text-[11px] text-zinc-200">
                    <input
                      type="checkbox"
                      checked={indicators[ind.id]}
                      onChange={(e) => setIndicators((p) => ({ ...p, [ind.id]: e.target.checked }))}
                      className="accent-zinc-200"
                    />
                    <span>{ind.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowPosLines((v) => !v)}
            className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
              showPosLines ? 'bg-white/[0.08] text-zinc-200' : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            Pos
          </button>

          <button
            type="button"
            onClick={() => setMobileDrawOpen((v) => !v)}
            className={`md:hidden px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
              mobileDrawOpen ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            <Pencil className="w-3 h-3" />
            <span>Draw</span>
          </button>

          {(candlesLoading || loadingMoreHistory) && (
            <span className="text-[10px] text-zinc-500 ml-1">
              {loadingMoreHistory ? 'History...' : 'Loading...'}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsFullscreen((v) => !v)}
          className="text-zinc-500 hover:text-white p-1 cursor-pointer shrink-0"
          aria-label="Toggle fullscreen chart"
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* OHLC Readout */}
      {!compactLandscape && lastBar && (
        <div className="px-3 py-1 flex items-center gap-3 text-[11px] text-zinc-400 tabular-nums shrink-0">
          <span className="font-bold text-zinc-200">{formatPairText(activeMarket)}</span>
          {lastBar.open !== undefined ? (
            <>
              <span>O <strong className="text-zinc-200">{formatPrice(lastBar.open)}</strong></span>
              <span>H <strong className="text-emerald-400">{formatPrice(lastBar.high)}</strong></span>
              <span>L <strong className="text-rose-400">{formatPrice(lastBar.low)}</strong></span>
              <span>C <strong className="text-zinc-100">{formatPrice(lastBar.close)}</strong></span>
            </>
          ) : (
            <span>Price <strong className="text-zinc-100">{formatPrice(lastBar.value ?? livePx)}</strong></span>
          )}
        </div>
      )}

      {/* Chart Canvas + Left TradingView Drawing Toolbar */}
      <ChartDrawingOverlay
        marketId={activeMarket?.id}
        chartRef={chartRef}
        mainSeriesRef={mainSeriesRef}
        candlesRef={candlesRef}
        seriesVersion={seriesVersion}
        mobileOpen={mobileDrawOpen}
        onCloseMobile={() => setMobileDrawOpen(false)}
      >
        <div className="w-full h-full relative">
          <ChartWatermark isLight={isLight} />
          <div ref={containerRef} className="w-full h-full relative z-[1]" />
          {!candlesLoading && (hasEmptyCandles || candlesError) && (
            <div className="absolute inset-0 z-[2] flex items-center justify-center p-4 pointer-events-auto">
              <div className="bitmae-panel rounded-2xl px-5 py-4 text-center space-y-2.5 max-w-xs">
                <div className="text-xs font-extrabold text-white">
                  {formatPairText(activeMarket)} Chart Unavailable
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  {candlesError
                    ? candlesError
                    : livePx > 0
                      ? `Live mark price is $${formatPrice(livePx)}. Waiting for historical feed on this interval.`
                      : `No live historical OHLCV bars returned yet for ${formatPairText(activeMarket)}.`}
                </p>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-bold cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry Chart</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </ChartDrawingOverlay>
    </div>
  );
};
