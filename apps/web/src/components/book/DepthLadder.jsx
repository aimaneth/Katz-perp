import React, { useState, useEffect, useRef, memo, useMemo } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { formatPrice, formatUsd } from '../../lib/format';
import { computeOrderBookStats } from '../../lib/tradingHelpers';
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';

function DepthModeIcon({ mode }) {
  return (
    <span className="flex flex-col gap-[2px] w-3 h-3 justify-center items-center" aria-hidden="true">
      {mode === 'both' ? (
        <>
          <span className="w-2.5 h-[3px] rounded-[1px] bg-rose-400" />
          <span className="w-2.5 h-[3px] rounded-[1px] bg-emerald-400" />
        </>
      ) : mode === 'bids' ? (
        <>
          <span className="w-2.5 h-[2.5px] rounded-[1px] bg-emerald-400" />
          <span className="w-2.5 h-[2.5px] rounded-[1px] bg-emerald-400/60" />
        </>
      ) : (
        <>
          <span className="w-2.5 h-[2.5px] rounded-[1px] bg-rose-400" />
          <span className="w-2.5 h-[2.5px] rounded-[1px] bg-rose-400/60" />
        </>
      )}
    </span>
  );
}

export const DepthLadder = memo(({ fullWidth = false, edgeToEdge = false, forcedTab = null, onPricePick = null }) => {
  const {
    activeMarket,
    prices,
    orderBook,
    recentTrades,
    groupingMultiplier,
    setGroupingMultiplier,
    setSelectedLimitPrice
  } = useBitmae();

  const [tab, setTab] = useState(forcedTab || 'book');
  const [unitMode, setUnitMode] = useState('USD');
  const [depthMode, setDepthMode] = useState('both');
  const [hoveredRow, setHoveredRow] = useState(null);
  const [priceDir, setPriceDir] = useState('flat');
  const prevPriceRef = useRef(0);
  const activeTab = forcedTab || tab;
  const isUsd = unitMode === 'USD';
  const szDec = Math.min(4, Math.max(2, activeMarket?.szDecimals ?? 2));
  const symbol = activeMarket?.symbol || 'SOL';
  const liveMarkPx = Number(prices?.[activeMarket?.id]?.price || (activeMarket?.marketKind === 1 ? activeMarket?.initialPrice : 0));

  useEffect(() => {
    prevPriceRef.current = 0;
    setPriceDir('flat');
    setHoveredRow(null);
  }, [activeMarket?.id]);

  useEffect(() => {
    if (!(liveMarkPx > 0)) return;
    const prev = prevPriceRef.current;
    if (prev > 0 && liveMarkPx !== prev) {
      setPriceDir(liveMarkPx > prev ? 'up' : 'down');
    }
    prevPriceRef.current = liveMarkPx;
  }, [liveMarkPx]);

  const asks = useMemo(() => {
    if (depthMode === 'bids') return [];
    const list = orderBook?.asks || [];
    return list.slice(depthMode === 'asks' ? -16 : -9);
  }, [orderBook?.asks, depthMode]);

  const bids = useMemo(() => {
    if (depthMode === 'asks') return [];
    const list = orderBook?.bids || [];
    return list.slice(0, depthMode === 'bids' ? 16 : 9);
  }, [orderBook?.bids, depthMode]);

  const maxTotal = useMemo(() => {
    let m = 1;
    for (const r of [...asks, ...bids]) {
      const v = isUsd ? r.totalUsd : r.total;
      if (v > m) m = v;
    }
    return m;
  }, [asks, bids, isUsd]);

  const bookStats = useMemo(
    () => computeOrderBookStats(asks, bids, hoveredRow),
    [asks, bids, hoveredRow]
  );

  const pickPrice = (px) => {
    if (px > 0) {
      setSelectedLimitPrice(px);
      onPricePick?.(px);
    }
  };

  return (
    <div
      className={`${
        fullWidth ? 'w-full flex-1' : 'w-[280px] xl:w-[296px] shrink-0'
      } h-full ${edgeToEdge ? 'bg-[#07090d]' : 'bitmae-card rounded-xl'} flex flex-col text-xs select-none overflow-hidden`}
    >
      {!forcedTab && (
        <div className="h-[38px] px-3 flex items-center justify-between gap-2 shrink-0 bg-white/[0.015]">
          <div className="flex items-center gap-1">
            {[
              { id: 'book', label: 'Order Book' },
              { id: 'trades', label: 'Trades' }
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === t.id ? 'bg-white/[0.09] text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setUnitMode((u) => (u === 'USD' ? 'BASE' : 'USD'))}
            className="px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[10px] font-bold text-zinc-200 cursor-pointer"
          >
            {isUsd ? 'USD' : symbol}
          </button>
        </div>
      )}

      {activeTab === 'book' ? (
        <>
          <div className="h-[32px] px-2.5 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5">
              {['both', 'bids', 'asks'].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDepthMode(m)}
                  className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer ${
                    depthMode === m ? 'bg-white/[0.1]' : 'opacity-60 hover:opacity-100'
                  }`}
                >
                  <DepthModeIcon mode={m} />
                </button>
              ))}
              {orderBook?.source && (
                <span className="text-[10px] text-zinc-500 pl-1 hidden xl:inline">
                  {activeMarket?.marketKind === 1 ? 'Prop-AMM' : 'Live L2'}
                </span>
              )}
            </div>

            <div className="relative inline-flex items-center">
              <select
                aria-label="Tick grouping"
                value={groupingMultiplier}
                onChange={(e) => setGroupingMultiplier(Number(e.target.value))}
                className="appearance-none h-6 pl-2 pr-5 rounded-md bg-white/[0.05] text-[11px] font-semibold text-zinc-200 tabular-nums cursor-pointer"
              >
                {[1, 2, 5, 10].map((mult) => (
                  <option key={mult} value={mult} className="bg-[#0b0d12] text-white">
                    {((activeMarket?.tickSize || 0.01) * mult).toFixed(activeMarket?.tickSize < 0.01 ? 4 : 2)}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3 h-3 text-zinc-400 pointer-events-none absolute right-1.5" />
            </div>
          </div>

          <div className="h-6 px-3 grid grid-cols-3 items-center text-[10px] font-medium text-zinc-500 shrink-0">
            <span>Price</span>
            <span className="text-right">Size ({isUsd ? 'USD' : symbol})</span>
            <span className="text-right">Total</span>
          </div>

          <div className="flex-1 min-h-0 flex flex-col justify-between px-1.5 pb-1.5 overflow-y-auto no-scrollbar tabular-nums">
            {asks.length === 0 && bids.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-zinc-500 text-[11px]">
                {orderBook?.loading ? 'Syncing live order book...' : 'Waiting for live L2 depth...'}
              </div>
            ) : (
              <>
                <div
                  className="flex flex-col justify-end space-y-[1px]"
                  onMouseLeave={() => setHoveredRow(null)}
                >
                  {asks.map((a, idx) => {
                    const depthVal = isUsd ? a.totalUsd : a.total;
                    const widthPct = Math.min(100, (depthVal / maxTotal) * 100);
                    const isHoverIncluded = hoveredRow?.side === 'ask' && idx >= hoveredRow.index;
                    return (
                      <button
                        key={`ask-${a.price}`}
                        type="button"
                        onMouseEnter={() => setHoveredRow({ side: 'ask', index: idx })}
                        onClick={() => pickPrice(a.price)}
                        className={`relative h-[20px] px-1.5 grid grid-cols-3 items-center text-[11px] rounded cursor-pointer text-left transition-colors ${
                          isHoverIncluded ? 'bg-rose-500/[0.08]' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <span
                          className="absolute inset-y-0 right-0 bg-rose-500/[0.11] rounded-r pointer-events-none"
                          style={{ width: `${widthPct}%` }}
                        />
                        <span className="relative z-10 text-rose-400 font-semibold">{formatPrice(a.price)}</span>
                        <span className="relative z-10 text-right text-zinc-200">
                          {isUsd ? Math.round(a.sizeUsd).toLocaleString() : a.size.toFixed(szDec)}
                        </span>
                        <span className="relative z-10 text-right text-zinc-400">
                          {isUsd ? `${(a.totalUsd / 1000).toFixed(1)}K` : a.total.toFixed(szDec)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="my-1 px-2 py-1.5 rounded bg-white/[0.03] flex items-center justify-between gap-2 text-[11px] min-w-0">
                  <div className="flex items-center gap-1 min-w-0 shrink-0">
                    <span
                      className={`text-sm font-extrabold leading-none ${
                        priceDir === 'up'
                          ? 'text-emerald-400'
                          : priceDir === 'down'
                            ? 'text-rose-400'
                            : 'text-white'
                      }`}
                    >
                      {liveMarkPx > 0 ? formatPrice(liveMarkPx) : '—'}
                    </span>
                    {priceDir === 'up' && <ArrowUp className="w-3 h-3 text-emerald-400 shrink-0" />}
                    {priceDir === 'down' && <ArrowDown className="w-3 h-3 text-rose-400 shrink-0" />}
                  </div>
                  {bookStats.hoverSummary ? (
                    <span className="text-[10px] text-zinc-300 font-semibold truncate text-right">
                      Avg ${formatPrice(bookStats.hoverSummary.avgPrice)} · Cum {formatUsd(bookStats.hoverSummary.sumUsd, 0)}
                    </span>
                  ) : (
                    <span className="text-[10px] text-zinc-400 font-medium truncate text-right">
                      Spread {formatPrice(orderBook?.spread || 0)} ({(orderBook?.spreadPct || 0).toFixed(3)}%)
                    </span>
                  )}
                </div>

                <div
                  className="flex flex-col space-y-[1px]"
                  onMouseLeave={() => setHoveredRow(null)}
                >
                  {bids.map((b, idx) => {
                    const depthVal = isUsd ? b.totalUsd : b.total;
                    const widthPct = Math.min(100, (depthVal / maxTotal) * 100);
                    const isHoverIncluded = hoveredRow?.side === 'bid' && idx <= hoveredRow.index;
                    return (
                      <button
                        key={`bid-${b.price}`}
                        type="button"
                        onMouseEnter={() => setHoveredRow({ side: 'bid', index: idx })}
                        onClick={() => pickPrice(b.price)}
                        className={`relative h-[20px] px-1.5 grid grid-cols-3 items-center text-[11px] rounded cursor-pointer text-left transition-colors ${
                          isHoverIncluded ? 'bg-emerald-500/[0.08]' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <span
                          className="absolute inset-y-0 right-0 bg-emerald-500/[0.11] rounded-r pointer-events-none"
                          style={{ width: `${widthPct}%` }}
                        />
                        <span className="relative z-10 text-emerald-400 font-semibold">{formatPrice(b.price)}</span>
                        <span className="relative z-10 text-right text-zinc-200">
                          {isUsd ? Math.round(b.sizeUsd).toLocaleString() : b.size.toFixed(szDec)}
                        </span>
                        <span className="relative z-10 text-right text-zinc-400">
                          {isUsd ? `${(b.totalUsd / 1000).toFixed(1)}K` : b.total.toFixed(szDec)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {asks.length > 0 || bids.length > 0 ? (
            <div className="shrink-0 px-2.5 py-1.5 bg-white/[0.015] flex items-center gap-2 text-[10px] font-bold tabular-nums">
              <span className="text-emerald-400 shrink-0">B {bookStats.bidPct.toFixed(0)}%</span>
              <div className="flex-1 h-1 rounded-full overflow-hidden flex bg-white/[0.06]">
                <span
                  className="h-full bg-emerald-400/80 transition-all duration-300"
                  style={{ width: `${bookStats.bidPct}%` }}
                />
                <span
                  className="h-full bg-rose-400/80 transition-all duration-300"
                  style={{ width: `${bookStats.askPct}%` }}
                />
              </div>
              <span className="text-rose-400 shrink-0">{bookStats.askPct.toFixed(0)}% S</span>
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden tabular-nums">
          <div className="h-6 px-3 grid grid-cols-3 items-center text-[10px] font-medium text-zinc-500 shrink-0">
            <span>Price</span>
            <span className="text-right">Size ({symbol})</span>
            <span className="text-right">Time</span>
          </div>
          <div className="flex-1 overflow-y-auto no-scrollbar px-2 space-y-0.5">
            {recentTrades.length === 0 ? (
              <div className="h-full flex items-center justify-center text-zinc-500 text-[11px]">
                {activeMarket?.marketKind === 1 ? 'No slab fills recorded yet' : 'Syncing live trades...'}
              </div>
            ) : (
              recentTrades.map((tr) => (
                <div key={tr.id} className="h-5 px-1 grid grid-cols-3 items-center text-[11px]">
                  <span className={`font-semibold ${tr.isBuy ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatPrice(tr.price)}
                  </span>
                  <span className="text-right text-zinc-200">{Number(tr.size).toFixed(szDec)}</span>
                  <span className="text-right text-zinc-500">
                    {new Date(tr.time).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
});
