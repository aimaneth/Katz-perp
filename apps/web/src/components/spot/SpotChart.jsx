import React, { useEffect, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart
} from 'lightweight-charts';
import { useKatz } from '../../context/KatzContext';
import { fetchSpotCandlesData } from '../../lib/platformApi';
import { calcBollingerBands, calcEMA, calcVWAP } from '../../lib/chartIndicators';
import { formatPrice } from '../../lib/format';
import ChartDrawingOverlay from '../chart/ChartDrawingOverlay';
import {
  Activity,
  CandlestickChart,
  LineChart as LineChartIcon,
  Maximize2,
  Minimize2,
  Pencil
} from 'lucide-react';

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1D'];

function getPriceFormat(price) {
  const abs = Math.abs(Number(price || 0));
  if (abs === 0) return { type: 'price', precision: 2, minMove: 0.01 };
  if (abs < 0.001) return { type: 'price', precision: 6, minMove: 0.000001 };
  if (abs < 0.01) return { type: 'price', precision: 5, minMove: 0.00001 };
  if (abs < 2) return { type: 'price', precision: 4, minMove: 0.0001 };
  if (abs < 100) return { type: 'price', precision: 3, minMove: 0.001 };
  return { type: 'price', precision: 2, minMove: 0.01 };
}

export const SpotChart = ({ selectedToken, quoteToken, edgeToEdge = false, compactLandscape = false }) => {
  const { theme } = useKatz();
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const mainSeriesRef = useRef(null);
  const volSeriesRef = useRef(null);
  const indicatorSeriesRef = useRef([]);
  const candlesRef = useRef([]);
  const selectedPriceRef = useRef(100);

  selectedPriceRef.current = Number(selectedToken?.usdPrice || 0);

  const [interval, setIntervalState] = useState('1h');
  const [chartType, setChartType] = useState('candles');
  const [showIndicatorsMenu, setShowIndicatorsMenu] = useState(false);
  const [candlesLoading, setCandlesLoading] = useState(false);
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

  const isLight = theme === 'light';
  const livePx = Number(selectedToken?.usdPrice || 0);

  // Mount chart instance
  useEffect(() => {
    const el = containerRef.current;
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

    chartRef.current = chart;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) chart.applyOptions({ width, height });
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

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volSeriesRef.current = null;
      indicatorSeriesRef.current = [];
    };
  }, [isLight]);

  // Load Spot candles cleanly (never tied to live catalog price polling so zoom never resets)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !selectedToken?.mint) return undefined;
    let cancelled = false;

    const clearOldSeries = () => {
      if (mainSeriesRef.current) {
        try { chart.removeSeries(mainSeriesRef.current); } catch {}
        mainSeriesRef.current = null;
      }
      if (volSeriesRef.current) {
        try { chart.removeSeries(volSeriesRef.current); } catch {}
        volSeriesRef.current = null;
      }
      for (const s of indicatorSeriesRef.current) {
        try { chart.removeSeries(s); } catch {}
      }
      indicatorSeriesRef.current = [];
    };

    setCandlesLoading(true);
    fetchSpotCandlesData(selectedToken.mint, interval, 180)
      .then((res) => {
        if (cancelled || !chartRef.current) return;
        const rows = Array.isArray(res?.candles) ? res.candles : [];
        candlesRef.current = rows;
        clearOldSeries();

        const pf = getPriceFormat(rows[rows.length - 1]?.close || selectedPriceRef.current || 100);
        const mainSeries =
          chartType === 'area'
            ? chart.addSeries(AreaSeries, {
                lineColor: '#34d399',
                topColor: 'rgba(52, 211, 153, 0.22)',
                bottomColor: 'rgba(52, 211, 153, 0.01)',
                lineWidth: 2,
                priceFormat: pf
              })
            : chart.addSeries(CandlestickSeries, {
                upColor: '#10b981',
                downColor: '#f43f5e',
                borderUpColor: '#10b981',
                borderDownColor: '#f43f5e',
                wickUpColor: '#10b981',
                wickDownColor: '#f43f5e',
                priceFormat: pf
              });

        mainSeriesRef.current = mainSeries;
        if (rows.length > 0) {
          if (chartType === 'area') {
            mainSeries.setData(rows.map((c) => ({ time: c.time, value: c.close })));
          } else {
            mainSeries.setData(rows);
          }
        }
        setSeriesVersion((v) => v + 1);

        const volSeries = chart.addSeries(HistogramSeries, {
          priceFormat: { type: 'volume' },
          priceScaleId: ''
        });
        volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
        if (rows.length > 0) {
          volSeries.setData(
            rows.map((c) => ({
              time: c.time,
              value: c.volume || 0,
              color: c.close >= c.open ? 'rgba(16,185,129,0.22)' : 'rgba(244,63,94,0.22)'
            }))
          );
        }
        volSeriesRef.current = volSeries;

        if (rows.length > 0) {
          const addLine = (data, color, lineWidth = 1) => {
            const ls = chart.addSeries(LineSeries, { color, lineWidth, priceLineVisible: false, lastValueVisible: false });
            ls.setData(data);
            indicatorSeriesRef.current.push(ls);
          };
          if (indicators.ema9) addLine(calcEMA(rows, 9), isLight ? '#18181b' : '#f4f4f5', 1);
          if (indicators.ema21) addLine(calcEMA(rows, 21), isLight ? '#52525b' : '#a1a1aa', 1);
          if (indicators.ema50) addLine(calcEMA(rows, 50), '#71717a', 1);
          if (indicators.vwap) addLine(calcVWAP(rows), isLight ? '#0369a1' : '#d4d4d8', 1);
          if (indicators.bb) {
            const bb = calcBollingerBands(rows, 20, 2);
            addLine(bb.upper, isLight ? 'rgba(24,24,27,0.35)' : 'rgba(244,244,245,0.4)', 1);
            addLine(bb.lower, isLight ? 'rgba(24,24,27,0.35)' : 'rgba(244,244,245,0.4)', 1);
          }

          if (rows.length > 120) {
            chart.timeScale().setVisibleLogicalRange({ from: rows.length - 120, to: rows.length + 4 });
          } else {
            chart.timeScale().fitContent();
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCandlesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedToken?.mint, interval, chartType, indicators, isLight]);

  const lastBar = hoverCandle || candlesRef.current[candlesRef.current.length - 1];

  return (
    <div
      className={`${
        isFullscreen ? 'fixed inset-2 z-[90] katz-panel rounded-2xl' : 'flex-1 min-w-0 h-full'
      } ${edgeToEdge ? 'bg-[#07090d]' : 'katz-card rounded-xl'} flex flex-col overflow-hidden select-none relative`}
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

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowIndicatorsMenu((v) => !v)}
              className="px-2 py-1 rounded-md text-[11px] font-semibold text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Indicators</span>
            </button>
            {showIndicatorsMenu && (
              <div className="absolute top-8 left-0 w-44 katz-panel rounded-xl p-2 z-50 space-y-1 shadow-2xl">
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
            onClick={() => setMobileDrawOpen((v) => !v)}
            className={`md:hidden px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
              mobileDrawOpen ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            <Pencil className="w-3 h-3" />
            <span>Draw</span>
          </button>

          {candlesLoading && <span className="text-[10px] text-zinc-500 ml-1">Loading...</span>}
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
          <span className="font-bold text-zinc-200">
            {selectedToken?.symbol}/{quoteToken?.symbol || 'USDC'} SPOT
          </span>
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
        marketId={selectedToken?.mint || 'SPOT'}
        chartRef={chartRef}
        mainSeriesRef={mainSeriesRef}
        candlesRef={candlesRef}
        seriesVersion={seriesVersion}
        mobileOpen={mobileDrawOpen}
        onCloseMobile={() => setMobileDrawOpen(false)}
      >
        <div ref={containerRef} className="w-full h-full relative" />
      </ChartDrawingOverlay>
    </div>
  );
};
