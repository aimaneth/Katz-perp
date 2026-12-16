import React, { useMemo, useState } from 'react';
import { computeTradeAnalytics } from '../../lib/tradeAnalytics';
import { buildFundingCsv, buildPerpTradesCsv, buildSpotSwapsCsv, downloadCsvFile } from '../../lib/csvExport';
import { formatCompactUsd, formatSignedUsd, formatUsd } from '../../lib/format';
import { Activity, Download, TrendingUp } from 'lucide-react';

export const PortfolioAnalyticsCard = ({
  tradeHistory = [],
  fundingHistory = [],
  spotSwaps = [],
  theme = 'dark',
  onTradeClick = null,
  onExportNotice = null
}) => {
  const stats = useMemo(
    () => computeTradeAnalytics(tradeHistory, fundingHistory),
    [tradeHistory, fundingHistory]
  );
  const [hoverIdx, setHoverIdx] = useState(null);

  const isLight = theme === 'light';
  const curve = stats.equityCurve || [];
  const isPositiveNet = stats.netRealizedPnlUsd >= 0;
  const strokeColor = isPositiveNet ? '#34d399' : '#fb7185';
  const gridStroke = isLight ? 'rgba(9,9,11,0.08)' : 'rgba(255,255,255,0.06)';
  const labelFill = isLight ? '#52525b' : '#71717a';

  const chartSvg = useMemo(() => {
    if (curve.length < 2) return null;
    const W = 720;
    const H = 190;
    const padX = 12;
    const padY = 18;
    const vals = curve.map((p) => p.cumulativePnlUsd);
    let minV = Math.min(0, ...vals);
    let maxV = Math.max(0, ...vals);
    if (Math.abs(maxV - minV) < 0.01) {
      minV -= 1;
      maxV += 1;
    }
    const span = maxV - minV;
    const points = curve.map((pt, idx) => {
      const x = padX + (idx / Math.max(1, curve.length - 1)) * (W - padX * 2);
      const y = padY + (1 - (pt.cumulativePnlUsd - minV) / span) * (H - padY * 2);
      return { ...pt, x, y, idx };
    });
    const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(H - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(H - padY).toFixed(1)} Z`;
    const zeroY = padY + (1 - (0 - minV) / span) * (H - padY * 2);
    return { W, H, minV, maxV, zeroY, points, linePath, areaPath };
  }, [curve]);

  const activePoint =
    chartSvg && hoverIdx !== null && chartSvg.points[hoverIdx]
      ? chartSvg.points[hoverIdx]
      : chartSvg?.points[chartSvg.points.length - 1] || null;

  const profitFactorText =
    stats.profitFactor === Infinity
      ? '∞'
      : stats.profitFactor > 0
        ? stats.profitFactor.toFixed(2)
        : '—';

  return (
    <div className="bitmae-card rounded-2xl p-5 space-y-4 text-xs tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-zinc-400" />
          <span className="text-sm font-bold text-white">Realized PnL Curve &amp; Execution Analytics</span>
          {stats.totalTrades > 0 && (
            <span className="text-[11px] text-zinc-500 hidden sm:inline">
              · {stats.totalTrades} fills · {stats.closedTrades} closes
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          {[
            {
              id: 'perps',
              label: 'Perps CSV',
              count: tradeHistory.length,
              onExport: () => {
                downloadCsvFile(buildPerpTradesCsv(tradeHistory), `bitmae-perp-trades-${new Date().toISOString().slice(0, 10)}.csv`);
                onExportNotice?.(`Exported ${tradeHistory.length} perp fill${tradeHistory.length === 1 ? '' : 's'}`);
              }
            },
            {
              id: 'funding',
              label: 'Funding CSV',
              count: fundingHistory.length,
              onExport: () => {
                downloadCsvFile(buildFundingCsv(fundingHistory), `bitmae-funding-${new Date().toISOString().slice(0, 10)}.csv`);
                onExportNotice?.(`Exported ${fundingHistory.length} funding record${fundingHistory.length === 1 ? '' : 's'}`);
              }
            },
            {
              id: 'spot',
              label: 'Spot CSV',
              count: spotSwaps.length,
              onExport: () => {
                downloadCsvFile(buildSpotSwapsCsv(spotSwaps), `bitmae-spot-swaps-${new Date().toISOString().slice(0, 10)}.csv`);
                onExportNotice?.(`Exported ${spotSwaps.length} spot swap${spotSwaps.length === 1 ? '' : 's'}`);
              }
            }
          ].map((btn) => (
            <button
              key={btn.id}
              type="button"
              disabled={btn.count === 0}
              onClick={btn.onExport}
              className="px-2 py-1 rounded-lg bitmae-surface text-zinc-300 hover:text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3 h-3" />
              <span>{btn.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="bitmae-surface rounded-xl p-3 space-y-0.5">
          <div className="text-[10px] text-zinc-500 uppercase">Net Realized PnL</div>
          <div className={`text-sm font-extrabold ${isPositiveNet ? 'text-emerald-400' : 'text-rose-400'}`}>
            {formatSignedUsd(stats.netRealizedPnlUsd)}
          </div>
          <div className="text-[10px] text-zinc-500">After fees &amp; funding</div>
        </div>

        <div className="bitmae-surface rounded-xl p-3 space-y-0.5">
          <div className="text-[10px] text-zinc-500 uppercase">Win Rate</div>
          <div className="text-sm font-extrabold text-white">
            {stats.closedTrades > 0 ? `${stats.winRatePct.toFixed(1)}%` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {stats.wins}W / {stats.losses}L
          </div>
        </div>

        <div className="bitmae-surface rounded-xl p-3 space-y-0.5">
          <div className="text-[10px] text-zinc-500 uppercase">Profit Factor</div>
          <div className="text-sm font-extrabold text-white">{profitFactorText}</div>
          <div className="text-[10px] text-zinc-500">
            Avg {formatSignedUsd(stats.avgTradePnlUsd)}
          </div>
        </div>

        <div className="bitmae-surface rounded-xl p-3 space-y-0.5">
          <div className="text-[10px] text-zinc-500 uppercase">Fees / Funding</div>
          <div className="text-sm font-extrabold text-zinc-200">{formatUsd(stats.totalFeesUsd)}</div>
          <div className={`text-[10px] font-semibold ${stats.netFundingUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            Fund {formatSignedUsd(stats.netFundingUsd)}
          </div>
        </div>

        <div className="bitmae-surface rounded-xl p-3 space-y-0.5">
          <div className="text-[10px] text-zinc-500 uppercase">Best / Worst</div>
          <div className="text-[11px] font-bold text-emerald-400 truncate">
            {stats.bestTrade ? `${formatSignedUsd(stats.bestTrade.pnlUsd)}` : '—'}
          </div>
          <div className="text-[11px] font-bold text-rose-400 truncate">
            {stats.worstTrade ? `${formatSignedUsd(stats.worstTrade.pnlUsd)}` : '—'}
          </div>
        </div>

        <div className="bitmae-surface rounded-xl p-3 space-y-0.5">
          <div className="text-[10px] text-zinc-500 uppercase">Tracked Volume</div>
          <div className="text-sm font-extrabold text-white">{formatCompactUsd(stats.totalVolumeUsd)}</div>
          <div className="text-[10px] text-zinc-500">{stats.totalTrades} executions</div>
        </div>
      </div>

      {/* SVG Equity Curve */}
      {!chartSvg ? (
        <div className="bitmae-surface rounded-xl p-6 text-center space-y-2">
          <Activity className="w-5 h-5 text-zinc-500 mx-auto" />
          <div className="text-xs font-semibold text-zinc-300">No closed trade curve yet</div>
          <div className="text-[11px] text-zinc-500">
            Cumulative realized PnL, win rate, and profit factor populate automatically as you trade.
          </div>
          {onTradeClick && (
            <button
              type="button"
              onClick={onTradeClick}
              className="mt-1 px-4 py-1.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-[11px] cursor-pointer"
            >
              Open Perps Terminal →
            </button>
          )}
        </div>
      ) : (
        <div className="bitmae-surface rounded-xl p-3.5 space-y-2">
          {activePoint && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 text-zinc-400">
                <span className="font-semibold text-zinc-200">{activePoint.pair}</span>
                <span>{activePoint.label}</span>
                {activePoint.kind !== 'baseline' && (
                  <span className={activePoint.deltaUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    ({formatSignedUsd(activePoint.deltaUsd)})
                  </span>
                )}
              </div>
              <div className={`font-extrabold ${activePoint.cumulativePnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                Cumulative: {formatSignedUsd(activePoint.cumulativePnlUsd)}
              </div>
            </div>
          )}

          <div className="relative w-full">
            <svg
              viewBox={`0 0 ${chartSvg.W} ${chartSvg.H}`}
              className="w-full h-44 overflow-visible"
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id="bitmaeEqFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
                </linearGradient>
              </defs>

              <line
                x1="0"
                y1={chartSvg.zeroY}
                x2={chartSvg.W}
                y2={chartSvg.zeroY}
                stroke={gridStroke}
                strokeDasharray="4 4"
                strokeWidth="1"
              />
              <text x="4" y={Math.max(12, chartSvg.zeroY - 4)} fill={labelFill} fontSize="10">
                $0
              </text>

              <path d={chartSvg.areaPath} fill="url(#bitmaeEqFill)" />
              <path
                d={chartSvg.linePath}
                fill="none"
                stroke={strokeColor}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {activePoint && (
                <>
                  <line
                    x1={activePoint.x}
                    y1="8"
                    x2={activePoint.x}
                    y2={chartSvg.H - 8}
                    stroke={gridStroke}
                    strokeWidth="1"
                  />
                  <circle cx={activePoint.x} cy={activePoint.y} r="4" fill={strokeColor} />
                </>
              )}

              {chartSvg.points.map((pt) => {
                const slotW = Math.max(8, chartSvg.W / chartSvg.points.length);
                return (
                  <rect
                    key={`${pt.ts}-${pt.idx}`}
                    x={Math.max(0, pt.x - slotW / 2)}
                    y="0"
                    width={slotW}
                    height={chartSvg.H}
                    fill="transparent"
                    onMouseEnter={() => setHoverIdx(pt.idx)}
                  />
                );
              })}
            </svg>
          </div>
        </div>
      )}
    </div>
  );
};
