import React, { memo, useRef, useState } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { formatCompactUsd, formatPercent, formatPrice } from '../../lib/format';
import { CoinIcon } from '../ui/BitmaeMark';
import { SpotMarketDropdown } from './SpotMarketDropdown';
import { getStockRegionBadge, isLowLiquidityStockToken, isPreLaunchStockToken } from '../../lib/spotStocksUi';
import { ArrowRight, Bell, ChevronDown, ShieldAlert, ShieldCheck, Star } from 'lucide-react';

export const SpotStatsBar = memo(({
  selectedToken,
  quoteToken,
  catalog,
  onSelectToken,
  spotBalances,
  selectedBalanceUi,
  onTradePerp,
  edgeToEdge = false,
  compactLandscape = false
}) => {
  const { isFavoriteSpot, toggleFavoriteSpot, priceAlerts, openAlertsModal } = useBitmae();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const triggerRef = useRef(null);

  if (!selectedToken) return null;

  const usdPrice = Number(selectedToken.usdPrice || 0);
  const hasChange = selectedToken.priceChange24h !== null && selectedToken.priceChange24h !== undefined && Number.isFinite(Number(selectedToken.priceChange24h));
  const change = hasChange ? Number(selectedToken.priceChange24h) : null;
  const isUp = (change ?? 0) >= 0;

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
            <CoinIcon symbol={selectedToken.symbol} size="w-5 h-5" logoUrl={selectedToken.logoUrl} />
            <span className="font-extrabold text-white">{selectedToken.symbol}/{quoteToken.symbol}</span>
            <span className="px-1 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold text-zinc-300 uppercase leading-none">
              SPOT
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
          </button>
          <SpotMarketDropdown
            isOpen={dropdownOpen}
            onClose={() => setDropdownOpen(false)}
            catalog={catalog}
            activeMint={selectedToken.mint}
            onSelectToken={onSelectToken}
            spotBalances={spotBalances}
            triggerRef={triggerRef}
          />
        </div>
        <div className="flex items-center gap-2 tabular-nums">
          <span className="font-extrabold text-white">{usdPrice > 0 ? `$${formatPrice(usdPrice)}` : '—'}</span>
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
            <CoinIcon symbol={selectedToken.symbol} size="w-6 h-6" logoUrl={selectedToken.logoUrl} />
            <span className="font-extrabold text-white text-[15px] tracking-tight">
              {selectedToken.symbol}/{quoteToken.symbol}
            </span>
            <span className="px-1 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold tracking-wide text-zinc-300 uppercase leading-none">
              SPOT
            </span>
            {selectedToken.isVerified === true && (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" title="Verified token" />
            )}
            {selectedToken.isVerified === false && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold text-amber-300 leading-none">
                <ShieldAlert className="w-2.5 h-2.5" />
                <span>Unverified</span>
              </span>
            )}
            {selectedToken.assetClass === 'stock' && (
              <span className="hidden sm:inline px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/25 text-[10px] font-bold text-sky-300 leading-none">
                {getStockRegionBadge(selectedToken) || 'Stock'}
              </span>
            )}
            {selectedToken.exchangeCode === 'HKEX' && selectedToken.marketOpenNow === false && (
              <span className="hidden sm:inline px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-semibold text-zinc-400 leading-none">
                HKEX Closed
              </span>
            )}
            {isPreLaunchStockToken(selectedToken) && (
              <span className="px-1.5 py-0.5 rounded bg-zinc-500/20 text-[10px] font-bold text-zinc-300 leading-none">
                Pre-Launch LP
              </span>
            )}
            {!isPreLaunchStockToken(selectedToken) && isLowLiquidityStockToken(selectedToken) && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-bold text-amber-300 leading-none">
                Low LP
              </span>
            )}
            <ChevronDown
              className={`w-4 h-4 text-zinc-500 group-hover:text-white transition-transform ${
                dropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => toggleFavoriteSpot(selectedToken.mint)}
            title={isFavoriteSpot(selectedToken.mint) ? 'Remove from Watchlist' : 'Pin to Watchlist'}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-amber-300 hover:bg-white/[0.04] cursor-pointer transition-colors"
          >
            <Star
              className={`w-3.5 h-3.5 ${
                isFavoriteSpot(selectedToken.mint) ? 'text-amber-400 fill-amber-400' : ''
              }`}
            />
          </button>
          {(() => {
            const spotAlertCount = (priceAlerts || []).filter(
              (a) => a.active && a.kind === 'spot' && a.assetId === selectedToken.mint
            ).length;
            return (
              <button
                type="button"
                onClick={() =>
                  openAlertsModal({
                    kind: 'spot',
                    assetId: selectedToken.mint,
                    symbol: selectedToken.symbol,
                    pair: `${selectedToken.symbol}/${quoteToken.symbol}`,
                    currentPrice: usdPrice
                  })
                }
                title="Set Spot Price Alert"
                className="relative p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.04] cursor-pointer transition-colors"
              >
                <Bell className={`w-3.5 h-3.5 ${spotAlertCount > 0 ? 'text-zinc-200' : ''}`} />
                {spotAlertCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-400" />
                )}
              </button>
            );
          })()}
          <SpotMarketDropdown
            isOpen={dropdownOpen}
            onClose={() => setDropdownOpen(false)}
            catalog={catalog}
            activeMint={selectedToken.mint}
            onSelectToken={onSelectToken}
            spotBalances={spotBalances}
            triggerRef={triggerRef}
          />
        </div>

        {/* Mobile Compact Price */}
        <div className="flex lg:hidden items-center gap-2 tabular-nums shrink-0">
          <span className="font-extrabold text-white text-sm">{usdPrice > 0 ? `$${formatPrice(usdPrice)}` : '—'}</span>
          <span className={`text-xs font-bold ${hasChange ? (isUp ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
            {hasChange ? formatPercent(change) : '—'}
          </span>
        </div>

        {/* Desktop Horizontal Stats Strip */}
        <div className="hidden lg:flex items-center gap-5 xl:gap-7 text-xs overflow-x-auto no-scrollbar min-w-0 tabular-nums flex-1">
          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">Price</span>
            <span className="font-bold text-white text-sm">{usdPrice > 0 ? `$${formatPrice(usdPrice)}` : '—'}</span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">24h Change</span>
            <span className={`font-bold text-sm ${hasChange ? (isUp ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
              {hasChange ? formatPercent(change) : '—'}
            </span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">DEX Liquidity</span>
            <span className="font-semibold text-zinc-200 text-sm">
              {selectedToken.liquidity ? formatCompactUsd(selectedToken.liquidity) : '—'}
            </span>
          </div>

          {Number(selectedToken.volume24h || 0) > 0 && (
            <div className="flex flex-col shrink-0">
              <span className="text-zinc-500 text-[10px]">24h Volume</span>
              <span className="font-semibold text-zinc-200 text-sm">
                {formatCompactUsd(selectedToken.volume24h)}
              </span>
            </div>
          )}

          {Number(selectedToken.mcap || 0) > 0 && (
            <div className="flex flex-col shrink-0">
              <span className="text-zinc-500 text-[10px]">MCap</span>
              <span className="font-semibold text-zinc-200 text-sm">
                {formatCompactUsd(selectedToken.mcap)}
              </span>
            </div>
          )}

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">Token Standard</span>
            <span className="font-semibold text-zinc-200 text-sm">
              {selectedToken.standard || (selectedToken.assetClass === 'stock' ? 'Token-2022' : 'SPL')}
            </span>
          </div>

          <div className="flex flex-col shrink-0">
            <span className="text-zinc-500 text-[10px]">Wallet Balance</span>
            <span className="font-semibold text-zinc-200 text-sm">
              {Number(selectedBalanceUi || 0).toFixed(selectedToken.decimals >= 8 ? 4 : 2)} {selectedToken.symbol}
            </span>
          </div>

          {selectedToken.perpMarketId && (
            <button
              type="button"
              onClick={() => onTradePerp?.(selectedToken.perpMarketId)}
              className="ml-auto shrink-0 px-2.5 py-1.5 rounded-lg bitmae-surface text-[11px] font-bold text-emerald-300 hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <span>Trade Perp</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Mobile scrollable stats mini-strip */}
      <div className="flex lg:hidden items-center gap-4 px-0.5 pt-1.5 mt-1 border-t border-white/[0.05] overflow-x-auto no-scrollbar text-[10px] tabular-nums w-full">
        {Number(selectedToken.volume24h || 0) > 0 && (
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-zinc-500">24h Vol</span>
            <span className="font-semibold text-zinc-200">{formatCompactUsd(selectedToken.volume24h)}</span>
          </div>
        )}
        {Number(selectedToken.mcap || 0) > 0 && (
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-zinc-500">MCap</span>
            <span className="font-semibold text-zinc-200">{formatCompactUsd(selectedToken.mcap)}</span>
          </div>
        )}
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-zinc-500">Liquidity</span>
          <span className="font-semibold text-zinc-200">
            {selectedToken.liquidity ? formatCompactUsd(selectedToken.liquidity) : '—'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-zinc-500">Bal</span>
          <span className="font-semibold text-zinc-200">
            {Number(selectedBalanceUi || 0).toFixed(selectedToken.decimals >= 8 ? 4 : 2)} {selectedToken.symbol}
          </span>
        </div>
        {selectedToken.perpMarketId && (
          <button
            type="button"
            onClick={() => onTradePerp?.(selectedToken.perpMarketId)}
            className="ml-auto shrink-0 px-2 py-0.5 rounded bg-white/[0.06] text-emerald-300 font-bold inline-flex items-center gap-0.5 cursor-pointer"
          >
            <span>Trade Perp</span>
            <ArrowRight className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
    </div>
  );
});
