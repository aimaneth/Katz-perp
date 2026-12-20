import React, { useState, useEffect, memo, useRef } from 'react';
import { isDriftSupportedMarket } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { formatPrice, formatPercent, formatCompactUsd } from '../../lib/format';
import { MarketDropdown } from './MarketDropdown';
import { CoinIcon } from '../ui/BitmaeMark';
import { MarketPairLabel } from '../ui/MarketPairLabel';
import { Bell, ChevronDown, Star } from 'lucide-react';

function getHourlyFundingCountdown() {
  const now = new Date();
  const minsLeft = 59 - now.getUTCMinutes();
  const secsLeft = 59 - now.getUTCSeconds();
  return `00:${String(minsLeft).padStart(2, '0')}:${String(secsLeft).padStart(2, '0')}`;
}

export const MarketStatsBar = memo(({ edgeToEdge = false, compactLandscape = false }) => {
  const {
    activeMarket,
    prices,
    isMainnetLive,
    isMainnetDrift,
    isMainnetJupiter,
    jupiterPoolInfo,
    isFavoritePerp,
    toggleFavoritePerp,
    priceAlerts,
    openAlertsModal
  } = useBitmae();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [countdown, setCountdown] = useState(getHourlyFundingCountdown);
  const triggerRef = useRef(null);

  useEffect(() => {
    const timer = setInterval(() => setCountdown(getHourlyFundingCountdown()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!activeMarket) return null;

  const p = prices[activeMarket.id] || {};
  const hasPrice = p.price !== null && p.price !== undefined && Number(p.price) > 0;
  const mark = hasPrice ? Number(p.price) : null;
  const oracle = p.oraclePrice ? Number(p.oraclePrice) : mark;
  const confBps = Number(p.confBps || 0);
  const hasChange = p.change24h !== null && p.change24h !== undefined && Number.isFinite(Number(p.change24h));
  const change = hasChange ? Number(p.change24h) : null;
  const isUp = (change ?? 0) >= 0;
  const fundingPct = ((p.fundingRate1h || 0) * 100).toFixed(4);
  const haircut = Number(p.haircutRatio ?? 1).toFixed(4);
  const displayMaxLev = isMainnetDrift && isDriftSupportedMarket(activeMarket)
    ? (activeMarket.driftMaxLeverage || activeMarket.maxLeverage)
    : isMainnetJupiter && activeMarket.jupiterSupported
      ? (activeMarket.jupiterMaxLeverage || 100)
      : activeMarket.maxLeverage;

  if (edgeToEdge && compactLandscape) {
    return (
      <div className="relative w-full bg-[#07090d] h-[38px] px-3 safe-px flex items-center justify-between gap-2 shrink-0 select-none z-30 text-xs">
        <div className="relative shrink-0">
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            className="flex items-center gap-1.5 cursor-pointer py-0.5"
          >
            <CoinIcon symbol={activeMarket.symbol} size="w-5 h-5" />
            <MarketPairLabel market={activeMarket} className="font-extrabold text-white" />
            <span className="text-[11px] font-medium text-zinc-500">{displayMaxLev}x</span>
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
          </button>
          <MarketDropdown isOpen={dropdownOpen} onClose={() => setDropdownOpen(false)} triggerRef={triggerRef} />
        </div>
        <div className="flex items-center gap-2 tabular-nums">
          <span className="font-extrabold text-white">{mark !== null ? `$${formatPrice(mark)}` : '—'}</span>
          <span className={`font-semibold ${hasChange ? (isUp ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
            {hasChange ? formatPercent(change) : '—'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative ${
        edgeToEdge ? 'bg-[#07090d] px-3 py-2' : 'bitmae-card rounded-xl px-4 py-2 lg:py-0 lg:h-[52px]'
      } flex flex-col lg:flex-row lg:items-center justify-between gap-1 lg:gap-4 shrink-0 select-none text-sm w-full z-30`}
    >
      <div className="flex items-center justify-between lg:justify-start lg:gap-5 xl:gap-7 min-w-0 w-full">
        <div className="relative shrink-0 flex items-center gap-1">
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            className="flex items-center gap-2 cursor-pointer group py-1 px-1.5 -ml-1.5 rounded-xl hover:bg-white/[0.04] transition-colors"
          >
            <CoinIcon symbol={activeMarket.symbol} size="w-6 h-6" />
            <MarketPairLabel market={activeMarket} className="font-extrabold text-white text-[15px] tracking-tight" />
            <span className="text-xs font-medium text-zinc-500">{displayMaxLev}x</span>
            {activeMarket.isNew && !activeMarket.isDelisted && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[9px] font-extrabold uppercase leading-none">
                NEW
              </span>
            )}
            {activeMarket.isDelisted && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px] font-extrabold uppercase leading-none">
                DELISTED
              </span>
            )}
            {!isMainnetLive && activeMarket.marketKind === 1 && (
              <span className="text-[11px] font-medium text-zinc-500">[0-1]</span>
            )}
            <ChevronDown
              className={`w-4 h-4 text-zinc-500 group-hover:text-white transition-transform ${
                dropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => toggleFavoritePerp(activeMarket.id)}
            title={isFavoritePerp(activeMarket.id) ? 'Remove from Watchlist' : 'Pin to Watchlist'}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-amber-300 hover:bg-white/[0.04] cursor-pointer transition-colors"
          >
            <Star
              className={`w-3.5 h-3.5 ${
                isFavoritePerp(activeMarket.id) ? 'text-amber-400 fill-amber-400' : ''
              }`}
            />
          </button>
          {(() => {
            const marketAlertCount = (priceAlerts || []).filter(
              (a) => a.active && a.kind !== 'spot' && a.assetId === activeMarket.id
            ).length;
            return (
              <button
                type="button"
                onClick={() =>
                  openAlertsModal({
                    kind: 'perp',
                    assetId: activeMarket.id,
                    symbol: activeMarket.symbol,
                    pair: activeMarket.pair,
                    currentPrice: mark || 0
                  })
                }
                title="Set Price Alert"
                className="relative p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.04] cursor-pointer transition-colors"
              >
                <Bell className={`w-3.5 h-3.5 ${marketAlertCount > 0 ? 'text-zinc-200' : ''}`} />
                {marketAlertCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-400" />
                )}
              </button>
            );
          })()}
          <MarketDropdown isOpen={dropdownOpen} onClose={() => setDropdownOpen(false)} triggerRef={triggerRef} />
        </div>

        {/* Mobile compact price */}
        <div className="flex lg:hidden items-center gap-2 tabular-nums shrink-0">
          <span className="font-extrabold text-white text-sm">{mark !== null ? `$${formatPrice(mark)}` : '—'}</span>
          <span className={`text-xs font-bold ${hasChange ? (isUp ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
            {hasChange ? formatPercent(change) : '—'}
          </span>
        </div>

        {/* Desktop horizontal stats strip */}
        <div className="hidden lg:flex items-center gap-5 xl:gap-7 text-xs overflow-x-auto no-scrollbar min-w-0 tabular-nums">
          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">Mark</span>
            <span className="font-bold text-white text-sm">{mark !== null ? `$${formatPrice(mark)}` : '—'}</span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">Pyth Oracle (±Conf)</span>
            <span className="font-semibold text-zinc-200 text-sm">
              {oracle !== null ? `$${formatPrice(oracle)}` : '—'}{' '}
              {oracle !== null && <span className="text-[10px] text-zinc-500">±{confBps.toFixed(1)}bps</span>}
            </span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">24h Change</span>
            <span className={`font-bold text-sm ${hasChange ? (isUp ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
              {hasChange ? formatPercent(change) : '—'}
            </span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">24h Volume</span>
            <span className="font-semibold text-zinc-200 text-sm">{formatCompactUsd(p.volume24h)}</span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">Open Interest</span>
            <span className="font-semibold text-zinc-200 text-sm">{formatCompactUsd(p.openInterestUsd)}</span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">{isMainnetJupiter || isMainnetDrift ? 'Funding (1h)' : 'Crankless Funding (1h)'}</span>
            <div className="flex items-center gap-2 font-semibold text-sm">
              <span className={Number(fundingPct) >= 0 ? 'text-zinc-200' : 'text-rose-400'}>
                {Number(fundingPct) >= 0 ? `+${fundingPct}%` : `${fundingPct}%`}
              </span>
              <span className="text-zinc-500 text-xs">{countdown}</span>
            </div>
          </div>

          {isMainnetJupiter ? (
            <div className="flex flex-col shrink-0" title="Available Mainnet Perpetual Liquidity">
              <span className="text-zinc-500 text-[10px]">Pool Liquidity</span>
              <span className="font-semibold text-zinc-200 text-sm">
                {jupiterPoolInfo ? formatCompactUsd(jupiterPoolInfo.longAvailableLiquidity) : '—'}
              </span>
            </div>
          ) : isMainnetDrift ? (
            <div className="flex flex-col shrink-0" title="Mainnet Cross-Margin Settlement">
              <span className="text-zinc-500 text-[10px]">Margin Mode</span>
              <span className="font-semibold text-zinc-200 text-sm">Cross-Margin</span>
            </div>
          ) : (
            <div className="flex flex-col shrink-0" title="Percolator Haircut Solvency Ratio H (1.0000 = 100% backed)">
              <span className="text-zinc-500 text-[10px]">Slab Haircut H</span>
              <span className="font-semibold text-zinc-200 text-sm">{haircut}</span>
            </div>
          )}
        </div>
      </div>

      {/* Mobile scrollable stats mini-strip */}
      <div className="flex lg:hidden items-center gap-4 px-0.5 pt-1.5 mt-1 border-t border-white/[0.05] overflow-x-auto no-scrollbar text-[10px] tabular-nums w-full">
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-zinc-500">24h Vol</span>
          <span className="font-semibold text-zinc-200">{formatCompactUsd(p.volume24h)}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-zinc-500">OI</span>
          <span className="font-semibold text-zinc-200">{formatCompactUsd(p.openInterestUsd)}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-zinc-500">Funding (1h)</span>
          <span className={`font-semibold ${Number(fundingPct) >= 0 ? 'text-zinc-200' : 'text-rose-400'}`}>
            {Number(fundingPct) >= 0 ? `+${fundingPct}%` : `${fundingPct}%`}
          </span>
          <span className="text-zinc-500">{countdown}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-zinc-500">Index</span>
          <span className="font-semibold text-zinc-200">{oracle !== null ? `$${formatPrice(oracle)}` : '—'}</span>
        </div>
      </div>
    </div>
  );
});
