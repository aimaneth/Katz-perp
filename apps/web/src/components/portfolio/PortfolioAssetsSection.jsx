import React, { useMemo, useState } from 'react';
import { formatPercent, formatPrice, formatUsd } from '../../lib/format';
import { CoinIcon } from '../ui/BitmaeMark';
import { RefreshCw, Search, Wallet } from 'lucide-react';

function formatTokenQty(amount) {
  const n = Number(amount || 0);
  if (!(n > 0)) return '0';
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

export const PortfolioAssetsSection = ({
  summary,
  isConnected = false,
  isMainnetJupiter = false,
  isMainnetDrift = false,
  hideBalances = false,
  loading = false,
  compact = false,
  onRefresh,
  onOpenSpot,
  onOpenTrade,
  onDeposit,
  onViewAll
}) => {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [hideSmall, setHideSmall] = useState(false);

  const filteredRows = useMemo(() => {
    let base = summary?.allHoldings || [];
    if (!compact) {
      if (filter === 'spot') base = summary?.spotHoldings || [];
      else if (filter === 'perps') base = summary?.perpHoldings || [];
      else if (filter === 'stocks') {
        base = (summary?.allHoldings || []).filter((r) => r.assetClass === 'stock');
      }
    }

    const q = query.trim().toLowerCase();
    return base.filter((r) => {
      if (hideSmall && r.usdValue < 1 && !(filter === 'perps' && r.account === 'perp')) {
        return false;
      }
      if (!q) return true;
      return (
        String(r.symbol || '').toLowerCase().includes(q) ||
        String(r.name || '').toLowerCase().includes(q)
      );
    });
  }, [compact, filter, hideSmall, query, summary]);

  const rows = compact ? filteredRows.slice(0, 5) : filteredRows;
  const totalCount = summary?.allHoldings?.length || 0;
  const maskUsd = (val) => (hideBalances ? '••••••' : formatUsd(val));
  const maskQty = (qty, sym) => (hideBalances ? `•••• ${sym}` : `${formatTokenQty(qty)} ${sym}`);

  const handleRowTrade = (row) => {
    if (row.account === 'perp') {
      onOpenTrade?.();
    } else if (onOpenSpot) {
      onOpenSpot(row.rawToken || row.symbol);
    }
  };

  return (
    <div className="bitmae-card rounded-2xl p-4 sm:p-5 space-y-3.5 text-xs tabular-nums">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-zinc-400" />
          <span className="text-sm font-bold text-white">
            {compact ? 'Token Holdings' : 'Assets & Balances'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-bold text-zinc-300">
            {totalCount}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {!compact && onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="px-2.5 py-1.5 rounded-xl bitmae-surface text-zinc-300 hover:text-white font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          )}
          {compact && onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="text-emerald-400 hover:text-emerald-300 font-bold cursor-pointer"
            >
              View All ({totalCount}) →
            </button>
          )}
        </div>
      </div>

      {/* Filters & Search Toolbar (Full Assets view) */}
      {!compact && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {[
              { id: 'all', label: `All (${summary?.allHoldings?.length || 0})` },
              { id: 'spot', label: `Spot (${summary?.spotHoldings?.length || 0})` },
              ...(!isMainnetJupiter
                ? [{ id: 'perps', label: `Perps (${summary?.perpHoldings?.length || 0})` }]
                : []),
              {
                id: 'stocks',
                label: `Stocks (${(summary?.allHoldings || []).filter((r) => r.assetClass === 'stock').length})`
              }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl font-bold whitespace-nowrap cursor-pointer transition-colors ${
                  filter === tab.id ? 'bg-zinc-100 text-zinc-950' : 'bitmae-surface text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-48">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search token..."
                className="w-full bitmae-input pl-8 pr-3 py-1.5 rounded-xl text-white placeholder-zinc-500"
              />
            </div>

            <button
              type="button"
              onClick={() => setHideSmall((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                hideSmall ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
              }`}
            >
              Hide &lt;$1
            </button>
          </div>
        </div>
      )}

      {/* Content */}
      {!isConnected && totalCount === 0 ? (
        <div className="bitmae-surface rounded-xl py-7 px-4 text-center space-y-1.5">
          <div className="font-bold text-zinc-200">Connect your wallet to inspect token balances</div>
          <div className="text-[11px] text-zinc-500">
            All SPL tokens, tokenized US stocks, and perp margin collateral appear together once connected.
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className="bitmae-surface rounded-xl py-6 px-4 text-center space-y-2">
          <div className="font-bold text-zinc-200">
            {query.trim() || hideSmall ? 'No matching assets found' : 'No token holdings detected yet'}
          </div>
          <div className="text-[11px] text-zinc-500">
            {query.trim() || hideSmall
              ? 'Clear search or balance filter to view all wallet and margin assets.'
              : 'Deposit margin collateral or buy 24/7 tokens and tokenized US stocks in Spot.'}
          </div>
          {!query.trim() && !hideSmall && (
            <div className="flex items-center justify-center gap-2 pt-1">
              {onDeposit && !isMainnetJupiter && (
                <button
                  type="button"
                  onClick={onDeposit}
                  className="px-3.5 py-1.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-[11px] cursor-pointer"
                >
                  Deposit Collateral
                </button>
              )}
              {onOpenSpot && (
                <button
                  type="button"
                  onClick={() => onOpenSpot('NVDAx')}
                  className="px-3.5 py-1.5 rounded-xl bitmae-surface text-zinc-200 hover:text-white font-semibold text-[11px] cursor-pointer"
                >
                  Explore Spot →
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Desktop CEX Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-zinc-500 border-b border-white/[0.06]">
                  <th className="pb-2.5 font-semibold">Asset</th>
                  <th className="pb-2.5 font-semibold text-right">Balance</th>
                  <th className="pb-2.5 font-semibold text-right">Allocation</th>
                  <th className="pb-2.5 font-semibold text-right">Price / 24h</th>
                  <th className="pb-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {rows.map((row) => {
                  const hasChg =
                    row.change24h !== null &&
                    row.change24h !== undefined &&
                    row.symbol !== 'USDC' &&
                    row.symbol !== 'USDT';
                  const chgNum = hasChg ? Number(row.change24h) : 0;
                  return (
                    <tr key={row.id} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CoinIcon symbol={row.symbol} size="w-7 h-7" logoUrl={row.logoUrl} />
                          <div className="min-w-0">
                            <div className="font-bold text-white flex items-center gap-1.5">
                              <span>{row.symbol}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold leading-none ${
                                  row.account === 'perp'
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : row.assetClass === 'stock'
                                      ? 'bg-sky-500/15 text-sky-300'
                                      : 'bg-white/[0.07] text-zinc-300'
                                }`}
                              >
                                {row.account === 'perp'
                                  ? 'Perp Margin'
                                  : row.assetClass === 'stock'
                                    ? 'Stock'
                                    : row.standard || 'Spot'}
                              </span>
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate max-w-[200px]">
                              {row.name}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        <div className="font-extrabold text-white">{maskUsd(row.usdValue)}</div>
                        <div className="text-[11px] text-zinc-400">{maskQty(row.amount, row.symbol)}</div>
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex flex-col items-end gap-1 min-w-[76px]">
                          <span className="font-bold text-zinc-200">{row.allocPct.toFixed(1)}%</span>
                          <div className="w-16 h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                row.account === 'perp' ? 'bg-zinc-200' : 'bg-emerald-400'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(row.allocPct > 0 ? 4 : 0, row.allocPct))}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        <div className="font-semibold text-zinc-200">
                          {row.usdPrice > 0 ? `$${formatPrice(row.usdPrice)}` : '—'}
                        </div>
                        <div className="text-[10px]">
                          {row.account === 'perp' && row.riskWeight ? (
                            <span className="text-zinc-500">Weight {row.riskWeight}</span>
                          ) : hasChg ? (
                            <span className={chgNum >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              {formatPercent(chgNum)}
                            </span>
                          ) : (
                            <span className="text-zinc-500">{row.standard}</span>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 pl-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {row.account === 'perp' && onDeposit && (
                            <button
                              type="button"
                              onClick={onDeposit}
                              className="px-2.5 py-1 rounded-lg bitmae-surface text-zinc-200 hover:text-white font-semibold cursor-pointer"
                            >
                              Manage
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRowTrade(row)}
                            className="px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-white font-bold cursor-pointer"
                          >
                            Trade
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile CEX Asset Cards */}
          <div className="md:hidden space-y-2">
            {rows.map((row) => {
              const hasChg =
                row.change24h !== null &&
                row.change24h !== undefined &&
                row.symbol !== 'USDC' &&
                row.symbol !== 'USDT';
              const chgNum = hasChg ? Number(row.change24h) : 0;
              return (
                <div key={row.id} className="bitmae-surface rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CoinIcon symbol={row.symbol} size="w-7 h-7" logoUrl={row.logoUrl} />
                      <div className="min-w-0">
                        <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                          <span>{row.symbol}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold leading-none ${
                              row.account === 'perp'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : row.assetClass === 'stock'
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-white/[0.07] text-zinc-300'
                            }`}
                          >
                            {row.account === 'perp'
                              ? 'Perp'
                              : row.assetClass === 'stock'
                                ? 'Stock'
                                : 'Spot'}
                          </span>
                        </div>
                        <div className="text-[10px] text-zinc-500 truncate">{row.name}</div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-extrabold text-white">{maskUsd(row.usdValue)}</div>
                      <div className="text-[10px] text-zinc-400">{maskQty(row.amount, row.symbol)}</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.05] text-[10px]">
                    <div className="flex items-center gap-2 text-zinc-400 flex-wrap">
                      <span>{row.usdPrice > 0 ? `$${formatPrice(row.usdPrice)}` : '—'}</span>
                      {row.account === 'perp' && row.riskWeight ? (
                        <span className="text-zinc-500">Weight {row.riskWeight}</span>
                      ) : hasChg ? (
                        <span className={chgNum >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                          {formatPercent(chgNum)}
                        </span>
                      ) : null}
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-300 font-semibold">
                        {row.allocPct.toFixed(1)}%
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {row.account === 'perp' && onDeposit && (
                        <button
                          type="button"
                          onClick={onDeposit}
                          className="px-2.5 py-1 rounded-lg bitmae-surface text-zinc-200 font-semibold cursor-pointer"
                        >
                          Manage
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRowTrade(row)}
                        className="px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-950 font-bold cursor-pointer"
                      >
                        Trade
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
