import React, { useMemo, useState } from 'react';
import { formatUsd } from '../../lib/format';
import { PieChart } from 'lucide-react';

export const PortfolioAllocationCard = ({
  summary,
  hideBalances = false,
  isLight = false,
  onDeposit,
  onOpenSpot
}) => {
  const [mode, setMode] = useState('tokens');
  const [activeIdx, setActiveIdx] = useState(null);

  const items = useMemo(() => {
    const source = mode === 'categories' ? summary?.categorySplit || [] : summary?.allocations || [];
    return source.filter((item) => item.usdValue > 0.005);
  }, [mode, summary?.allocations, summary?.categorySplit]);

  const totalUsd = Number(summary?.totalBalanceUsd || 0);
  const hasBalance = totalUsd > 0.005 && items.length > 0;

  const radius = 56;
  const circumference = 2 * Math.PI * radius;

  const slices = useMemo(() => {
    if (!hasBalance) return [];
    let offset = 0;
    return items.map((item, idx) => {
      const fraction = Math.max(0, Math.min(1, item.pct / 100));
      const rawLen = fraction * circumference;
      const gap = items.length > 1 ? Math.min(2.4, rawLen * 0.25) : 0;
      const strokeLen = Math.max(1.5, rawLen - gap);
      const seg = {
        ...item,
        idx,
        dasharray: `${strokeLen.toFixed(2)} ${(circumference - strokeLen).toFixed(2)}`,
        dashoffset: (-offset).toFixed(2)
      };
      offset += rawLen;
      return seg;
    });
  }, [hasBalance, items, circumference]);

  const activeSlice = activeIdx !== null && slices[activeIdx] ? slices[activeIdx] : null;
  const ringTrack = isLight ? 'rgba(9, 9, 11, 0.08)' : 'rgba(255, 255, 255, 0.07)';
  const perpBarBg = isLight ? '#18181b' : '#f4f4f5';
  const spotBarBg = isLight ? '#059669' : '#34d399';

  const maskValue = (val) => (hideBalances ? '••••••' : formatUsd(val));

  return (
    <div className="bitmae-card rounded-2xl p-4 sm:p-5 space-y-4 text-xs tabular-nums h-full flex flex-col justify-between">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PieChart className="w-4 h-4 text-zinc-400" />
          <span className="text-sm font-bold text-white">Asset Allocation</span>
        </div>

        <div className="inline-flex p-0.5 rounded-lg bitmae-surface text-[11px] font-semibold">
          {[
            { id: 'tokens', label: 'Tokens' },
            { id: 'categories', label: 'Categories' }
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setMode(opt.id);
                setActiveIdx(null);
              }}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                mode === opt.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {!hasBalance ? (
        <div className="flex-1 flex flex-col sm:flex-row items-center justify-center gap-4 py-3 text-center sm:text-left">
          <svg viewBox="0 0 160 160" className="w-32 h-32 shrink-0">
            <circle
              cx="80"
              cy="80"
              r={radius}
              fill="none"
              stroke={ringTrack}
              strokeWidth="15"
              strokeDasharray="6 5"
            />
            <text
              x="80"
              y="76"
              textAnchor="middle"
              fill={isLight ? '#52525b' : '#71717a'}
              fontSize="10"
              fontWeight="600"
            >
              Total Assets
            </text>
            <text
              x="80"
              y="95"
              textAnchor="middle"
              fill={isLight ? '#09090b' : '#f4f4f5'}
              fontSize="15"
              fontWeight="800"
            >
              {maskValue(0)}
            </text>
          </svg>

          <div className="space-y-2.5 max-w-xs">
            <div className="font-bold text-white">No funded balances yet</div>
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Fund your cross-margin account with USDC/SOL or hold SPL tokens and tokenized stocks in your wallet to track real-time allocations.
            </p>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              {onDeposit && (
                <button
                  type="button"
                  onClick={onDeposit}
                  className="px-3.5 py-1.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-[11px] cursor-pointer"
                >
                  Deposit Margin
                </button>
              )}
              {onOpenSpot && (
                <button
                  type="button"
                  onClick={onOpenSpot}
                  className="px-3.5 py-1.5 rounded-xl bitmae-surface text-zinc-200 hover:text-white font-semibold text-[11px] cursor-pointer"
                >
                  Buy Spot
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-5">
          {/* Interactive SVG Donut Chart */}
          <div className="relative w-36 h-36 sm:w-40 sm:h-40 shrink-0">
            <svg
              viewBox="0 0 160 160"
              className="w-full h-full -rotate-90"
              onMouseLeave={() => setActiveIdx(null)}
            >
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={ringTrack}
                strokeWidth="16"
              />
              {slices.map((seg) => {
                const isSelected = activeIdx === seg.idx;
                return (
                  <circle
                    key={seg.key || seg.id}
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={isSelected ? '20' : '16'}
                    strokeDasharray={seg.dasharray}
                    strokeDashoffset={seg.dashoffset}
                    opacity={activeIdx === null || isSelected ? 1 : 0.42}
                    className="transition-all duration-150 cursor-pointer"
                    onMouseEnter={() => setActiveIdx(seg.idx)}
                    onClick={() => setActiveIdx((cur) => (cur === seg.idx ? null : seg.idx))}
                  />
                );
              })}
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
              <span className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wide truncate max-w-[92px]">
                {activeSlice ? activeSlice.label : 'Total Assets'}
              </span>
              <span className="text-sm font-extrabold text-white mt-0.5">
                {activeSlice ? `${activeSlice.pct.toFixed(1)}%` : maskValue(totalUsd)}
              </span>
              <span className="text-[10px] text-zinc-400">
                {activeSlice ? maskValue(activeSlice.usdValue) : `${summary?.allHoldings?.length || items.length} assets`}
              </span>
            </div>
          </div>

          {/* Account Split Bar & Legend */}
          <div className="flex-1 w-full min-w-0 space-y-3">
            <div className="bitmae-surface rounded-xl p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400">
                  Perp Account <strong className="text-white">{(summary?.perpSharePct || 0).toFixed(0)}%</strong>
                </span>
                <span className="text-zinc-400">
                  Spot Wallet <strong className="text-emerald-400">{(summary?.spotSharePct || 0).toFixed(0)}%</strong>
                </span>
              </div>
              <div className="h-2 w-full rounded-full overflow-hidden flex bg-white/[0.06]">
                {summary?.perpSharePct > 0 && (
                  <div
                    className="h-full transition-all"
                    style={{ width: `${Math.min(100, summary.perpSharePct)}%`, backgroundColor: perpBarBg }}
                  />
                )}
                {summary?.spotSharePct > 0 && (
                  <div
                    className="h-full transition-all"
                    style={{ width: `${Math.min(100, summary.spotSharePct)}%`, backgroundColor: spotBarBg }}
                  />
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              {slices.map((seg) => {
                const isSelected = activeIdx === seg.idx;
                return (
                  <button
                    key={seg.key || seg.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(seg.idx)}
                    onMouseLeave={() => setActiveIdx(null)}
                    onClick={() => setActiveIdx((cur) => (cur === seg.idx ? null : seg.idx))}
                    className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      isSelected ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: seg.color }}
                      />
                      <span className="font-bold text-white truncate">{seg.label}</span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-zinc-300 font-semibold">{maskValue(seg.usdValue)}</span>
                      <span className="text-zinc-500 w-11 text-right font-bold">{seg.pct.toFixed(1)}%</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
