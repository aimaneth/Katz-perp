import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Crosshair,
  Eye,
  EyeOff,
  Magnet,
  Minus,
  Percent,
  Ruler,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Undo2,
  X
} from 'lucide-react';
import { formatPrice } from '../../lib/format';
import { useBitmae } from '../../context/BitmaeContext';

const STORAGE_PREFIX = 'bitmae_chart_drawings_v1:';
const FIB_LEVELS = [
  { r: 0, color: '#9ca3af' },
  { r: 0.236, color: '#60a5fa' },
  { r: 0.382, color: '#38bdf8' },
  { r: 0.5, color: '#a78bfa' },
  { r: 0.618, color: '#34d399' },
  { r: 0.786, color: '#fbbf24' },
  { r: 1, color: '#9ca3af' }
];

const DRAWING_TOOLS = [
  { id: 'cursor', label: 'Crosshair / Pan (Esc)', Icon: Crosshair },
  { id: 'trendline', label: 'Trend Line', Icon: TrendingUp },
  { id: 'hline', label: 'Horizontal Price Line', Icon: Minus },
  { id: 'ray', label: 'Extended Ray', Icon: ArrowUpRight },
  { id: 'fib', label: 'Fibonacci Retracement', Icon: Percent },
  { id: 'measure', label: 'Price / Range Measure', Icon: Ruler },
  { id: 'rr', label: 'Risk / Reward Tool', Icon: ShieldCheck }
];

function loadSavedDrawings(marketId) {
  if (!marketId || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${marketId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function ChartDrawingOverlay({
  marketId,
  chartRef,
  mainSeriesRef,
  candlesRef,
  seriesVersion = 0,
  mobileOpen = false,
  onCloseMobile,
  children
}) {
  const { theme } = useBitmae();
  const isLight = theme === 'light';
  const overlayRef = useRef(null);
  const [activeTool, setActiveTool] = useState('cursor');
  const [magnetMode, setMagnetMode] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [drawings, setDrawings] = useState(() => loadSavedDrawings(marketId));
  const [draftStart, setDraftStart] = useState(null);
  const [hoverPt, setHoverPt] = useState(null);
  const [dims, setDims] = useState({ w: 0, h: 0 });
  const [, setRenderTick] = useState(0);

  // Sync drawings per active market
  useEffect(() => {
    setDrawings(loadSavedDrawings(marketId));
    setDraftStart(null);
    setHoverPt(null);
  }, [marketId]);

  useEffect(() => {
    if (!marketId || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${marketId}`, JSON.stringify(drawings));
    } catch {}
  }, [drawings, marketId]);

  // Measure SVG overlay viewport
  useEffect(() => {
    const el = overlayRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setDims({ w: Math.round(width), h: Math.round(height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep projected drawings locked to zoom / pan changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    const bump = () => setRenderTick((t) => (t + 1) % 1_000_000);
    ts.subscribeVisibleLogicalRangeChange(bump);
    ts.subscribeVisibleTimeRangeChange(bump);
    return () => {
      try { ts.unsubscribeVisibleLogicalRangeChange(bump); } catch {}
      try { ts.unsubscribeVisibleTimeRangeChange(bump); } catch {}
    };
  }, [chartRef, seriesVersion]);

  const undoLast = useCallback(() => {
    if (draftStart) {
      setDraftStart(null);
      return;
    }
    setDrawings((prev) => prev.slice(0, -1));
  }, [draftStart]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (draftStart) {
          setDraftStart(null);
          setHoverPt(null);
        } else {
          setActiveTool('cursor');
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && activeTool !== 'cursor') {
        e.preventDefault();
        undoLast();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftStart, activeTool, undoLast]);

  const timeToX = useCallback(
    (time) => {
      const chart = chartRef.current;
      if (!chart || time == null) return null;
      const ts = chart.timeScale();
      const candles = candlesRef.current || [];
      if (candles.length >= 2) {
        const step = Math.max(1, candles[1].time - candles[0].time);
        const firstT = candles[0].time;
        const lastIdx = candles.length - 1;
        const lastT = candles[lastIdx].time;
        let logical = null;
        if (time <= firstT) {
          logical = (time - firstT) / step;
        } else if (time >= lastT) {
          logical = lastIdx + (time - lastT) / step;
        } else {
          // Binary search enclosing bar
          let lo = 0;
          let hi = lastIdx;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const mt = candles[mid].time;
            if (mt === time) {
              logical = mid;
              break;
            }
            if (mt < time) lo = mid + 1;
            else hi = mid - 1;
          }
          if (logical === null) {
            const i0 = Math.max(0, Math.min(lastIdx - 1, hi));
            const dt = Math.max(1, candles[i0 + 1].time - candles[i0].time);
            logical = i0 + (time - candles[i0].time) / dt;
          }
        }
        const x = ts.logicalToCoordinate(logical);
        if (Number.isFinite(x)) return x;
      }
      const x = ts.timeToCoordinate(time);
      return Number.isFinite(x) ? x : null;
    },
    [chartRef, candlesRef]
  );

  const priceToY = useCallback(
    (price) => {
      const series = mainSeriesRef.current;
      if (!series || !Number.isFinite(Number(price))) return null;
      const y = series.priceToCoordinate(Number(price));
      return Number.isFinite(y) ? y : null;
    },
    [mainSeriesRef]
  );

  const clientToAnchor = useCallback(
    (clientX, clientY) => {
      const el = overlayRef.current;
      const chart = chartRef.current;
      const series = mainSeriesRef.current;
      if (!el || !chart || !series) return null;

      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, clientY - rect.top));

      let price = series.coordinateToPrice(y);
      if (!Number.isFinite(price) || price <= 0) return null;

      const ts = chart.timeScale();
      const candles = candlesRef.current || [];
      let logical = ts.coordinateToLogical(x);
      let time = ts.coordinateToTime(x);

      if (candles.length >= 2) {
        const step = Math.max(1, candles[1].time - candles[0].time);
        if (logical === null || !Number.isFinite(logical)) {
          logical = candles.length - 1;
        }
        const rIdx = Math.round(logical);
        if (time == null) {
          if (rIdx < 0) time = candles[0].time + rIdx * step;
          else if (rIdx >= candles.length) time = candles[candles.length - 1].time + (rIdx - (candles.length - 1)) * step;
          else time = candles[rIdx].time;
        }

        if (magnetMode && rIdx >= 0 && rIdx < candles.length) {
          const bar = candles[rIdx];
          const candidates = [bar.open, bar.high, bar.low, bar.close].filter((v) => Number.isFinite(v));
          let bestPx = price;
          let bestDist = 26;
          for (const c of candidates) {
            const cy = series.priceToCoordinate(c);
            if (Number.isFinite(cy)) {
              const dist = Math.abs(cy - y);
              if (dist < bestDist) {
                bestDist = dist;
                bestPx = c;
              }
            }
          }
          price = bestPx;
        }
      }

      if (time == null) time = Math.floor(Date.now() / 1000);
      return { time: Number(time), price: Number(price), logical: Number(logical || 0) };
    },
    [chartRef, mainSeriesRef, candlesRef, magnetMode]
  );

  const handleCanvasPointerDown = (e) => {
    if (activeTool === 'cursor') return;
    e.stopPropagation();
    const pt = clientToAnchor(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'hline') {
      setDrawings((prev) => [
        ...prev,
        { id: `d-${Date.now()}`, tool: 'hline', points: [pt], color: '#38bdf8' }
      ]);
      setDraftStart(null);
      setActiveTool('cursor');
      return;
    }

    if (!draftStart) {
      setDraftStart(pt);
      setHoverPt(pt);
    } else {
      const colorMap = {
        trendline: '#e4e4e7',
        ray: '#f59e0b',
        fib: '#a78bfa',
        measure: '#60a5fa',
        rr: '#34d399'
      };
      setDrawings((prev) => [
        ...prev,
        {
          id: `d-${Date.now()}`,
          tool: activeTool,
          points: [draftStart, pt],
          color: colorMap[activeTool] || '#e4e4e7'
        }
      ]);
      setDraftStart(null);
      setHoverPt(null);
      setActiveTool('cursor');
    }
  };

  const handleCanvasPointerMove = (e) => {
    if (activeTool === 'cursor' || !draftStart) return;
    const pt = clientToAnchor(e.clientX, e.clientY);
    if (pt) setHoverPt(pt);
  };

  const defaultStroke = isLight ? '#18181b' : '#e4e4e7';
  const handleFill = isLight ? '#ffffff' : '#090b10';
  const pillFill = isLight ? '#ffffff' : '#090b10';

  const visibleItems = hidden
    ? []
    : [...drawings, ...(draftStart && hoverPt ? [{ id: '__preview', tool: activeTool, points: [draftStart, hoverPt], color: defaultStroke, isPreview: true }] : [])];

  return (
    <div className="flex-1 min-h-0 w-full flex relative overflow-hidden">
      {/* Left TradingView Drawing Toolbar */}
      <aside
        className={`${
          mobileOpen
            ? 'flex absolute left-0 top-0 bottom-0 z-30 shadow-2xl'
            : 'hidden md:flex'
        } w-[40px] shrink-0 flex-col items-center py-2 gap-1 ${
          isLight ? 'bg-[#f8f9fb] border-r border-zinc-200/90' : 'bg-[#0a0c12]/95 border-r border-white/[0.06]'
        } select-none`}
      >
        {DRAWING_TOOLS.map(({ id, label, Icon }) => {
          const active = activeTool === id;
          return (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => {
                setActiveTool(id);
                setDraftStart(null);
                setHoverPt(null);
              }}
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                active
                  ? isLight
                    ? 'bg-zinc-900 text-white shadow-sm'
                    : 'bg-white/[0.14] text-white ring-1 ring-white/25'
                  : isLight
                    ? 'text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/70'
                    : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          );
        })}

        <div className={`w-5 h-px my-1 ${isLight ? 'bg-zinc-200' : 'bg-white/[0.08]'}`} />

        <button
          type="button"
          title={magnetMode ? 'Magnet Snap: ON (OHLC)' : 'Magnet Snap: OFF'}
          aria-label="Toggle magnet OHLC snap"
          onClick={() => setMagnetMode((v) => !v)}
          className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            magnetMode
              ? isLight
                ? 'bg-sky-100 text-sky-700 ring-1 ring-sky-300'
                : 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30'
              : isLight
                ? 'text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/70'
                : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]'
          }`}
        >
          <Magnet className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          title={hidden ? 'Show Drawings' : 'Hide All Drawings'}
          aria-label="Toggle drawing visibility"
          onClick={() => setHidden((v) => !v)}
          className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            hidden
              ? isLight
                ? 'bg-amber-100 text-amber-700'
                : 'bg-amber-500/20 text-amber-300'
              : isLight
                ? 'text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/70'
                : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]'
          }`}
        >
          {hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          title="Undo Last Drawing"
          aria-label="Undo last drawing"
          onClick={undoLast}
          disabled={drawings.length === 0 && !draftStart}
          className={`w-7 h-7 rounded-md flex items-center justify-center disabled:opacity-30 cursor-pointer ${
            isLight
              ? 'text-zinc-500 hover:text-zinc-950 hover:bg-zinc-200/70'
              : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]'
          }`}
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          title="Clear All Drawings"
          aria-label="Clear all chart drawings"
          onClick={() => {
            setDrawings([]);
            setDraftStart(null);
            setHoverPt(null);
          }}
          disabled={drawings.length === 0}
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>

        {mobileOpen && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close drawing toolbar"
            className={`mt-auto w-7 h-7 rounded-md flex md:hidden items-center justify-center cursor-pointer ${
              isLight ? 'text-zinc-600 hover:text-zinc-950 bg-zinc-200' : 'text-zinc-400 hover:text-white bg-white/[0.06]'
            }`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </aside>

      <div className="flex-1 min-h-0 h-full relative overflow-hidden">
        {children}

        {/* Transparent SVG Projection Layer aligned 1:1 with Chart Canvas */}
        <div
          ref={overlayRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          className={`absolute inset-0 ${
            activeTool === 'cursor' ? 'pointer-events-none' : 'pointer-events-auto cursor-crosshair'
          } z-20 overflow-hidden`}
        >
        {activeTool !== 'cursor' && (
          <div
            className={`pointer-events-none absolute top-2 right-16 px-2.5 py-1 rounded-md text-[10px] font-medium ${
              isLight ? 'bg-white/95 border border-zinc-200 text-zinc-900 shadow-sm' : 'bg-black/75 border border-white/10 text-zinc-200'
            }`}
          >
            {activeTool === 'hline'
              ? 'Click chart to place horizontal level'
              : draftStart
                ? 'Click second point to finish (Esc to cancel)'
                : 'Click first anchor point'}
          </div>
        )}

        <svg className="w-full h-full block" width={dims.w || '100%'} height={dims.h || '100%'}>
          {visibleItems.map((item) => {
            const p1 = item.points?.[0];
            const p2 = item.points?.[1];
            const x1 = timeToX(p1?.time);
            const y1 = priceToY(p1?.price);
            if (y1 === null) return null;

            if (item.tool === 'hline') {
              return (
                <g key={item.id}>
                  <line
                    x1={0}
                    y1={y1}
                    x2={Math.max(dims.w, 1200)}
                    y2={y1}
                    stroke={item.color || (isLight ? '#0284c7' : '#38bdf8')}
                    strokeWidth={1.25}
                    strokeDasharray="5 4"
                  />
                  <rect
                    x={8}
                    y={y1 - 9}
                    width={76}
                    height={18}
                    rx={4}
                    fill={isLight ? '#ffffff' : '#0c1322'}
                    stroke={isLight ? '#0284c7' : '#38bdf8'}
                    strokeOpacity={0.6}
                  />
                  <text
                    x={14}
                    y={y1 + 3}
                    fill={isLight ? '#0369a1' : '#bae6fd'}
                    fontSize="10"
                    fontFamily="monospace"
                    fontWeight="600"
                  >
                    ${formatPrice(p1.price)}
                  </text>
                </g>
              );
            }

            if (!p2) return null;
            const x2 = timeToX(p2.time);
            const y2 = priceToY(p2.price);
            if (x1 === null || x2 === null || y2 === null) return null;

            if (item.tool === 'trendline') {
              const lineStroke =
                item.color && item.color !== '#e4e4e7' && item.color !== '#18181b' ? item.color : defaultStroke;
              return (
                <g key={item.id} opacity={item.isPreview ? 0.75 : 1}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={lineStroke} strokeWidth={1.75} />
                  <circle cx={x1} cy={y1} r={3.5} fill={handleFill} stroke={lineStroke} strokeWidth={1.5} />
                  <circle cx={x2} cy={y2} r={3.5} fill={handleFill} stroke={lineStroke} strokeWidth={1.5} />
                </g>
              );
            }

            if (item.tool === 'ray') {
              const dx = x2 - x1;
              const dy = y2 - y1;
              const len = Math.hypot(dx, dy);
              const mult = len > 1 ? 3000 / len : 1;
              const ex = x1 + dx * mult;
              const ey = y1 + dy * mult;
              return (
                <g key={item.id} opacity={item.isPreview ? 0.75 : 1}>
                  <line x1={x1} y1={y1} x2={ex} y2={ey} stroke={item.color || '#f59e0b'} strokeWidth={1.6} />
                  <circle cx={x1} cy={y1} r={3.5} fill={handleFill} stroke="#f59e0b" strokeWidth={1.5} />
                  <circle cx={x2} cy={y2} r={3} fill="#f59e0b" />
                </g>
              );
            }

            if (item.tool === 'fib') {
              const leftX = Math.min(x1, x2);
              const rightX = Math.max(leftX + 110, Math.max(x1, x2));
              const diffPx = p1.price - p2.price;
              return (
                <g key={item.id} opacity={item.isPreview ? 0.8 : 1}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#8b5cf6" strokeDasharray="3 3" strokeWidth={1} />
                  {FIB_LEVELS.map(({ r, color }) => {
                    const lvlPx = p2.price + diffPx * r;
                    const ly = priceToY(lvlPx);
                    if (ly === null) return null;
                    return (
                      <g key={r}>
                        <line x1={leftX} y1={ly} x2={rightX} y2={ly} stroke={color} strokeWidth={1} strokeOpacity={0.85} />
                        <text x={leftX + 4} y={ly - 3} fill={isLight ? '#3f3f46' : color} fontSize="9.5" fontFamily="monospace" fontWeight="600">
                          {r} (${formatPrice(lvlPx)})
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            }

            if (item.tool === 'measure') {
              const rx = Math.min(x1, x2);
              const ry = Math.min(y1, y2);
              const rw = Math.max(2, Math.abs(x2 - x1));
              const rh = Math.max(2, Math.abs(y2 - y1));
              const dp = p2.price - p1.price;
              const pct = p1.price > 0 ? (dp / p1.price) * 100 : 0;
              const up = dp >= 0;
              const bg = up ? 'rgba(16,185,129,0.12)' : 'rgba(244,63,94,0.12)';
              const stroke = up ? '#10b981' : '#f43f5e';
              const bars = Math.max(0, Math.round(Math.abs((p2.logical ?? 0) - (p1.logical ?? 0))));
              const label = `${up ? '+' : ''}$${formatPrice(Math.abs(dp))} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${bars}b`;
              return (
                <g key={item.id}>
                  <rect x={rx} y={ry} width={rw} height={rh} fill={bg} stroke={stroke} strokeWidth={1} />
                  <rect x={rx + rw / 2 - 74} y={ry + rh / 2 - 10} width={148} height={20} rx={5} fill={pillFill} stroke={stroke} strokeOpacity={0.7} />
                  <text
                    x={rx + rw / 2}
                    y={ry + rh / 2 + 3.5}
                    textAnchor="middle"
                    fill={up ? (isLight ? '#047857' : '#6ee7b7') : (isLight ? '#be123c' : '#fda4af')}
                    fontSize="10"
                    fontFamily="monospace"
                    fontWeight="700"
                  >
                    {label}
                  </text>
                </g>
              );
            }

            if (item.tool === 'rr') {
              const entryPx = p1.price;
              const targetPx = p2.price;
              const riskDelta = Math.abs(targetPx - entryPx) * 0.5;
              const stopPx = targetPx >= entryPx ? Math.max(0.000001, entryPx - riskDelta) : entryPx + riskDelta;
              const yEntry = y1;
              const yTarget = y2;
              const yStop = priceToY(stopPx) ?? y1 + 40;
              const leftX = Math.min(x1, x2);
              const boxW = Math.max(90, Math.abs(x2 - x1));
              const tpPct = entryPx > 0 ? Math.abs((targetPx - entryPx) / entryPx) * 100 : 0;
              const slPct = entryPx > 0 ? Math.abs((stopPx - entryPx) / entryPx) * 100 : 0;
              const rr = slPct > 0 ? tpPct / slPct : 2;
              return (
                <g key={item.id} opacity={item.isPreview ? 0.8 : 1}>
                  <rect
                    x={leftX}
                    y={Math.min(yEntry, yTarget)}
                    width={boxW}
                    height={Math.max(4, Math.abs(yTarget - yEntry))}
                    fill="rgba(16,185,129,0.16)"
                    stroke="#10b981"
                    strokeOpacity={0.6}
                  />
                  <rect
                    x={leftX}
                    y={Math.min(yEntry, yStop)}
                    width={boxW}
                    height={Math.max(4, Math.abs(yStop - yEntry))}
                    fill="rgba(244,63,94,0.16)"
                    stroke="#f43f5e"
                    strokeOpacity={0.6}
                  />
                  <line x1={leftX} y1={yEntry} x2={leftX + boxW} y2={yEntry} stroke={defaultStroke} strokeWidth={1.2} />
                  <rect
                    x={leftX + 4}
                    y={yEntry - 10}
                    width={118}
                    height={20}
                    rx={4}
                    fill={pillFill}
                    stroke={isLight ? 'rgba(9,9,11,0.18)' : 'rgba(255,255,255,0.2)'}
                  />
                  <text
                    x={leftX + 10}
                    y={yEntry + 3.5}
                    fill={isLight ? '#09090b' : '#f4f4f5'}
                    fontSize="10"
                    fontFamily="monospace"
                    fontWeight="700"
                  >
                    R:R {rr.toFixed(2)} (+{tpPct.toFixed(1)}%)
                  </text>
                </g>
              );
            }

            return null;
          })}
        </svg>
        </div>
      </div>
    </div>
  );
}
