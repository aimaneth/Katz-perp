import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { isDriftSupportedMarket } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import {
  fetchSpotCatalogData,
  fetchSpotStocksDirectory,
  getCachedSpotCatalog,
  getCachedSpotStocksDirectory
} from '../../lib/platformApi';
import {
  STOCK_REGIONS,
  getStockRegionBadge,
  isLowLiquidityStockToken,
  isPreLaunchStockToken
} from '../../lib/spotStocksUi';
import { formatPrice, formatPercent, formatCompactUsd, formatPairText } from '../../lib/format';
import { CoinIcon } from '../ui/BitmaeMark';
import { MarketPairLabel } from '../ui/MarketPairLabel';
import { CheckCircle2, Flame, Search, Star, X } from 'lucide-react';

const PERP_CATS = [
  { id: 'FAVORITES', label: '★ Watch' },
  { id: 'ALL', label: 'All' },
  { id: 'STOCKS', label: 'Stocks' },
  { id: 'INDICES', label: 'Indices' },
  { id: 'COMMODITIES', label: 'Commodities' },
  { id: 'FOREX', label: 'Forex' },
  { id: 'SOLANA', label: 'Solana' },
  { id: 'MAJORS', label: 'Majors' },
  { id: 'MEMES', label: 'Memes' },
  { id: 'ALTS', label: 'Alts' },
  { id: 'OUTCOME', label: 'Events' }
];

const SPOT_CATS = [
  { id: 'FAVORITES', label: '★ Watch' },
  { id: 'ALL', label: 'All' },
  { id: 'TRENDING', label: 'Trending' },
  { id: 'STOCKS', label: 'Stocks' },
  { id: 'SOLANA', label: 'Solana' },
  { id: 'CRYPTO', label: 'Crypto' },
  { id: 'MEMES', label: 'Memes' },
  { id: 'STABLES', label: 'Stables' }
];

export const MarketSelectorModal = ({ isOpen, onClose }) => {
  const {
    markets,
    prices,
    setActiveMarketId,
    setActiveView,
    openSpotMarket,
    isMainnetLive,
    isMainnetDrift,
    isMainnetJupiter,
    favorites,
    isFavoritePerp,
    toggleFavoritePerp,
    isFavoriteSpot,
    toggleFavoriteSpot
  } = useBitmae();
  const [marketTab, setMarketTab] = useState('perps'); // 'perps' | 'spot'
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [spotVerifiedOnly, setSpotVerifiedOnly] = useState(true);
  const [spotCatalog, setSpotCatalog] = useState(() => getCachedSpotCatalog());
  const [spotSearchResults, setSpotSearchResults] = useState(null);
  const [stockRegion, setStockRegion] = useState('ALL');
  const [stockTradableOnly, setStockTradableOnly] = useState(true);
  const [stockDirTokens, setStockDirTokens] = useState([]);
  const [stockDirLoading, setStockDirLoading] = useState(false);
  const isPubkeyQuery = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(query.trim());

  useEffect(() => {
    if (isOpen && isPubkeyQuery && marketTab !== 'spot') {
      setMarketTab('spot');
      setCategory('ALL');
    }
  }, [isOpen, isPubkeyQuery, marketTab]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || marketTab !== 'spot' || spotCatalog.length > 0) return undefined;
    let active = true;
    fetchSpotCatalogData('')
      .then((res) => {
        if (active && Array.isArray(res.tokens)) setSpotCatalog(res.tokens);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, marketTab, spotCatalog.length]);

  useEffect(() => {
    if (!isOpen || marketTab !== 'spot') return undefined;
    const q = query.trim();
    if (!q) {
      setSpotSearchResults(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      fetchSpotCatalogData(q)
        .then((res) => {
          if (Array.isArray(res.tokens)) setSpotSearchResults(res.tokens);
        })
        .catch(() => {});
    }, 320);
    return () => clearTimeout(timer);
  }, [isOpen, marketTab, query]);

  useEffect(() => {
    if (!isOpen || marketTab !== 'spot' || category !== 'STOCKS' || query.trim()) return undefined;
    const cached = getCachedSpotStocksDirectory(stockRegion, stockTradableOnly);
    if (Array.isArray(cached?.tokens)) {
      setStockDirTokens(cached.tokens);
    }
    let active = true;
    setStockDirLoading(!cached);
    fetchSpotStocksDirectory({ region: stockRegion, tradableOnly: stockTradableOnly })
      .then((res) => {
        if (active && Array.isArray(res?.tokens)) {
          setStockDirTokens(res.tokens);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setStockDirLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, marketTab, category, query, stockRegion, stockTradableOnly]);

  const perpCategories = useMemo(
    () => (isMainnetLive ? PERP_CATS.filter((c) => c.id !== 'OUTCOME') : PERP_CATS),
    [isMainnetLive]
  );

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return markets.filter((m) => {
      if (isMainnetLive && m.marketKind === 1) return false;
      if (category === 'FAVORITES') {
        if (!favorites?.perps?.includes(m.id)) return false;
      } else if (category !== 'ALL' && m.category !== category) {
        return false;
      }
      return (
        !q ||
        m.pair.toLowerCase().includes(q) ||
        formatPairText(m).toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [markets, query, category, isMainnetLive, favorites?.perps]);

  const { spotList, hiddenUnverifiedSpots } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const useStockDir = !q && category === 'STOCKS' && stockDirTokens.length > 0;
    const base = spotSearchResults !== null ? spotSearchResults : useStockDir ? stockDirTokens : spotCatalog;
    const enforceVerified = Boolean(q) && spotVerifiedOnly && !isPubkeyQuery;
    let hiddenCount = 0;
    const filtered = base.filter((t) => {
      if (!isPubkeyQuery && !useStockDir) {
        if (category === 'FAVORITES') {
          if (!favorites?.spot?.includes(t.mint)) return false;
        } else if (category === 'TRENDING') {
          if (!t.isTrending) return false;
        } else if (category !== 'ALL' && String(t.category || '').toUpperCase() !== category) {
          return false;
        }
      }
      if (enforceVerified && t.isVerified === false) {
        hiddenCount++;
        return false;
      }
      if (!q || spotSearchResults !== null) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.mint.toLowerCase().includes(q)
      );
    });
    return { spotList: filtered, hiddenUnverifiedSpots: hiddenCount };
  }, [spotSearchResults, spotCatalog, stockDirTokens, category, query, favorites?.spot, spotVerifiedOnly, isPubkeyQuery]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-start justify-center pt-14 px-3" onClick={onClose}>
      <div
        className="w-full max-w-md sm:max-w-[460px] bitmae-panel rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-3.5 pt-3 pb-2 border-b border-white/[0.05]">
          <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#0e1017] text-[11px] font-bold">
            {[
              { id: 'perps', label: 'Perpetuals' },
              { id: 'spot', label: 'Spot & Stocks' }
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setMarketTab(t.id);
                  setCategory('ALL');
                }}
                className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
                  marketTab === t.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose} className="text-zinc-500 hover:text-white cursor-pointer p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2 px-3.5 py-2.5 bg-white/[0.02]">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              marketTab === 'perps'
                ? 'Search Crypto, Stocks (NVDA), or paste mint...'
                : 'Search NVDAx, OPENAI, SHEINx, TCENTx, SOL or mint...'
            }
            autoFocus
            className="bg-transparent text-xs sm:text-sm text-white placeholder-zinc-500 w-full focus:outline-none"
          />
          {marketTab === 'spot' && (
            <button
              type="button"
              onClick={() => setSpotVerifiedOnly((v) => !v)}
              className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                spotVerifiedOnly
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-white/[0.06] text-zinc-400 hover:text-white'
              }`}
              title="Toggle verified-only spot search"
            >
              {spotVerifiedOnly ? 'Verified' : 'All'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 px-3 py-1.5 border-y border-white/[0.05] overflow-x-auto thin-scrollbar">
          {(marketTab === 'perps' ? perpCategories : SPOT_CATS).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-2 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                category === c.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {marketTab === 'spot' && category === 'STOCKS' && !query.trim() && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-white/[0.05] overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1">
              {STOCK_REGIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setStockRegion(r.id);
                    if (r.id === 'HK' || r.id === 'GLOBAL') setStockTradableOnly(false);
                  }}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    stockRegion === r.id ? 'bg-sky-500/20 text-sky-300' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {r.shortLabel}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setStockTradableOnly((v) => !v)}
              className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                stockTradableOnly ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/[0.06] text-zinc-400 hover:text-white'
              }`}
            >
              {stockTradableOnly ? 'Tradable' : 'All'}
            </button>
          </div>
        )}

        <div className="max-h-80 overflow-y-auto thin-scrollbar p-2 space-y-0.5">
          {marketTab === 'perps'
            ? list.map((m) => {
                const p = prices[m.id] || {};
                const hasChg = p.change24h !== null && p.change24h !== undefined;
                const chg = hasChg ? Number(p.change24h) : null;
                const starred = isFavoritePerp(m.id);
                const maxLev = isMainnetDrift && isDriftSupportedMarket(m)
                  ? (m.driftMaxLeverage || m.maxLeverage)
                  : isMainnetJupiter && m.jupiterSupported
                    ? (m.jupiterMaxLeverage || 100)
                    : m.maxLeverage;
                return (
                  <div
                    key={m.id}
                    className="w-full px-2 py-1.5 rounded-xl flex items-center gap-1.5 hover:bg-white/[0.05] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => toggleFavoritePerp(m.id)}
                      aria-label={starred ? `Remove ${m.symbol} from watchlist` : `Add ${m.symbol} to watchlist`}
                      className={`p-1 rounded-lg transition-colors cursor-pointer shrink-0 ${
                        starred
                          ? 'text-amber-300 hover:bg-amber-400/10'
                          : 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <Star className={`w-3.5 h-3.5 ${starred ? 'fill-amber-300' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveMarketId(m.id);
                        setActiveView('trade');
                        onClose();
                      }}
                      className="flex-1 min-w-0 py-0.5 pr-0.5 flex items-center justify-between cursor-pointer text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CoinIcon symbol={m.symbol} size="w-6 h-6" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white flex items-center gap-1.5">
                            <MarketPairLabel market={m} />
                            <span className="text-[11px] font-medium text-zinc-500">{maxLev}x</span>
                            {!isMainnetLive && m.marketKind === 1 && (
                              <span className="text-[10px] text-zinc-400">Bounded [0-1]</span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate">{m.name}</div>
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-xs font-bold text-zinc-100">{p.price ? `$${formatPrice(p.price)}` : '—'}</div>
                        <div className={`text-[10px] font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                          {hasChg ? formatPercent(chg) : '—'} · {formatCompactUsd(p.openInterestUsd)} OI
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })
            : spotList.map((tok) => {
                const hasChg = tok.priceChange24h !== null && tok.priceChange24h !== undefined;
                const chg = hasChg ? Number(tok.priceChange24h) : null;
                const starred = isFavoriteSpot(tok.mint);
                const preLaunch = isPreLaunchStockToken(tok);
                const lowLp = !preLaunch && isLowLiquidityStockToken(tok);
                return (
                  <div
                    key={tok.mint}
                    className="w-full px-2 py-1.5 rounded-xl flex items-center gap-1.5 hover:bg-white/[0.05] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => toggleFavoriteSpot(tok.mint)}
                      aria-label={starred ? `Remove ${tok.symbol} from watchlist` : `Add ${tok.symbol} to watchlist`}
                      className={`p-1 rounded-lg transition-colors cursor-pointer shrink-0 ${
                        starred
                          ? 'text-amber-300 hover:bg-amber-400/10'
                          : 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <Star className={`w-3.5 h-3.5 ${starred ? 'fill-amber-300' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        openSpotMarket(tok);
                        onClose();
                      }}
                      className="flex-1 min-w-0 py-0.5 pr-0.5 flex items-center justify-between cursor-pointer text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CoinIcon symbol={tok.symbol} size="w-6 h-6" logoUrl={tok.logoUrl} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white flex items-center gap-1.5 flex-wrap">
                            <span>{tok.symbol}/USDC</span>
                            {tok.isVerified === true && (
                              <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                            )}
                            {tok.isVerified === false && (
                              <span className="px-1 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold text-amber-300 leading-none">
                                Unverified
                              </span>
                            )}
                            {tok.isTrending && (
                              <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold text-zinc-200 leading-none">
                                <Flame className="w-2.5 h-2.5 text-amber-300" />
                                <span>{tok.trendingRank ? `#${tok.trendingRank}` : 'Hot'}</span>
                              </span>
                            )}
                            <span className="px-1 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold text-zinc-300">
                              SPOT
                            </span>
                            {tok.assetClass === 'stock' && (
                              <span className="text-[10px] text-sky-400 font-semibold">
                                {getStockRegionBadge(tok) || 'Stock'}
                              </span>
                            )}
                            {preLaunch && (
                              <span className="px-1 py-0.5 rounded bg-zinc-500/20 text-[9px] font-bold text-zinc-300 leading-none">
                                Pre-Launch
                              </span>
                            )}
                            {lowLp && (
                              <span className="px-1 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold text-amber-300 leading-none">
                                Low LP
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate">
                            {tok.name}
                            {tok.volume24h ? ` · Vol ${formatCompactUsd(tok.volume24h)}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-xs font-bold text-zinc-100">
                          {tok.usdPrice ? `$${formatPrice(tok.usdPrice)}` : '—'}
                        </div>
                        <div className={`text-[10px] font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                          {preLaunch
                            ? 'Awaiting LP'
                            : lowLp && !hasChg
                              ? 'Thin LP'
                              : hasChg
                                ? formatPercent(chg)
                                : tok.liquidity
                                  ? `Liq ${formatCompactUsd(tok.liquidity)}`
                                  : 'Mainnet'}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
          {marketTab === 'spot' && spotList.length === 0 && (
            <div className="py-8 px-3 text-center text-xs text-zinc-500 space-y-2">
              <div>
                {stockDirLoading
                  ? 'Loading tokenized stocks...'
                  : hiddenUnverifiedSpots > 0
                    ? `No verified tokens matched. ${hiddenUnverifiedSpots} unverified token${hiddenUnverifiedSpots > 1 ? 's' : ''} hidden.`
                    : 'No matching Spot or Stock tokens found.'}
              </div>
              {hiddenUnverifiedSpots > 0 && (
                <button
                  type="button"
                  onClick={() => setSpotVerifiedOnly(false)}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 font-bold text-[11px] cursor-pointer"
                >
                  Show All Tokens
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
