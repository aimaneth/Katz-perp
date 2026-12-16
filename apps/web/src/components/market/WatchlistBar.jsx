import React, { memo, useMemo } from 'react';
import { findSpotToken } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { formatPairText, formatPercent, formatPrice } from '../../lib/format';
import { CoinIcon } from '../ui/BitmaeMark';
import { Star, X } from 'lucide-react';

export const WatchlistBar = memo(({
  mode = 'perp',
  spotCatalog = [],
  activeSpotMint = '',
  onSelectSpotToken = null,
  edgeToEdge = false
}) => {
  const {
    markets,
    prices,
    activeMarketId,
    setActiveMarketId,
    isMainnetLive,
    favorites,
    toggleFavoritePerp,
    toggleFavoriteSpot,
    customSpotTokens
  } = useBitmae();

  const items = useMemo(() => {
    if (mode === 'spot') {
      const ids = favorites?.spot || [];
      const catalogMap = new Map((spotCatalog || []).map((t) => [t.mint, t]));
      return ids
        .map((mint) => catalogMap.get(mint) || customSpotTokens?.[mint] || findSpotToken(mint))
        .filter((tok) => tok && tok.mint);
    }
    const ids = favorites?.perps || [];
    const mMap = new Map((markets || []).map((m) => [m.id, m]));
    return ids
      .map((id) => mMap.get(id))
      .filter((m) => m && (!isMainnetLive || m.marketKind !== 1));
  }, [mode, favorites, spotCatalog, customSpotTokens, markets, isMainnetLive]);

  return (
    <div
      className={`${
        edgeToEdge ? 'bg-[#07090d] px-3' : 'bitmae-card rounded-xl px-2.5'
      } h-8 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 select-none text-[11px] tabular-nums`}
    >
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500 pr-1.5 shrink-0">
        <Star className="w-3 h-3 text-amber-400 fill-amber-400/80" />
        <span className="hidden sm:inline">Watch</span>
      </span>

      {items.length === 0 ? (
        <span className="text-[10px] text-zinc-500 whitespace-nowrap">
          Star markets from Search or header to pin here
        </span>
      ) : mode === 'spot' ? (
        items.map((tok) => {
          const active = tok.mint === activeSpotMint;
          const px = Number(tok.usdPrice || 0);
          const hasChg = tok.priceChange24h !== null && tok.priceChange24h !== undefined && Number.isFinite(Number(tok.priceChange24h));
          const chg = hasChg ? Number(tok.priceChange24h) : null;
          return (
            <div
              key={tok.mint}
              className={`group inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-lg shrink-0 transition-colors ${
                active ? 'bg-white/[0.1] text-white' : 'bg-white/[0.03] hover:bg-white/[0.06] text-zinc-300'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectSpotToken?.(tok)}
                className="inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CoinIcon symbol={tok.symbol} size="w-3.5 h-3.5" logoUrl={tok.logoUrl} />
                <span className="font-bold">{tok.symbol}</span>
                <span className="text-zinc-400 font-semibold">{px > 0 ? `$${formatPrice(px)}` : '—'}</span>
                {hasChg && (
                  <span className={`text-[10px] font-semibold ${chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatPercent(chg)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFavoriteSpot(tok.mint);
                }}
                title={`Remove ${tok.symbol} from watchlist`}
                className="p-0.5 rounded text-zinc-500 hover:text-white opacity-60 group-hover:opacity-100 cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          );
        })
      ) : (
        items.map((m) => {
          const active = m.id === activeMarketId;
          const p = prices[m.id] || {};
          const px = Number(p.price || (m.marketKind === 1 ? m.initialPrice : 0));
          const hasChg = p.change24h !== null && p.change24h !== undefined && Number.isFinite(Number(p.change24h));
          const chg = hasChg ? Number(p.change24h) : null;
          return (
            <div
              key={m.id}
              className={`group inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-lg shrink-0 transition-colors ${
                active ? 'bg-white/[0.1] text-white' : 'bg-white/[0.03] hover:bg-white/[0.06] text-zinc-300'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveMarketId(m.id)}
                className="inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CoinIcon symbol={m.symbol} size="w-3.5 h-3.5" />
                <span className="font-bold">{formatPairText(m)}</span>
                <span className="text-zinc-400 font-semibold">{px > 0 ? `$${formatPrice(px)}` : '—'}</span>
                {hasChg && (
                  <span className={`text-[10px] font-semibold ${chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatPercent(chg)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFavoritePerp(m.id);
                }}
                title={`Remove ${formatPairText(m)} from watchlist`}
                className="p-0.5 rounded text-zinc-500 hover:text-white opacity-60 group-hover:opacity-100 cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          );
        })
      )}
    </div>
  );
});
