import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import {
  fetchSpotCatalogData,
  fetchSpotStocksDirectory,
  getCachedSpotStocksDirectory
} from '../../lib/platformApi';
import {
  STOCK_REGIONS,
  getStockRegionBadge,
  isLowLiquidityStockToken,
  isPreLaunchStockToken
} from '../../lib/spotStocksUi';
import { formatCompactUsd, formatPercent, formatPrice } from '../../lib/format';
import { CoinIcon } from '../ui/BitmaeMark';
import { CheckCircle2, Flame, Search, Star } from 'lucide-react';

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

const SOL_MINT = 'So11111111111111111111111111111111111111112';

export const SpotMarketDropdown = ({
  isOpen,
  onClose,
  catalog = [],
  activeMint,
  onSelectToken,
  spotBalances,
  triggerRef = null
}) => {
  const { favorites, isFavoriteSpot, toggleFavoriteSpot } = useBitmae();
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('ALL');
  const [verifiedOnly, setVerifiedOnly] = useState(true);
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [stockRegion, setStockRegion] = useState('ALL');
  const [stockTradableOnly, setStockTradableOnly] = useState(true);
  const [stockDirTokens, setStockDirTokens] = useState([]);
  const [stockDirLoading, setStockDirLoading] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setSearch('');
      setSearchResults(null);
      return undefined;
    }
    const onPointerDown = (e) => {
      if (
        wrapRef.current &&
        !wrapRef.current.contains(e.target) &&
        !(triggerRef?.current && triggerRef.current.contains(e.target))
      ) {
        onClose();
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose, triggerRef]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const q = search.trim();
    if (!q) {
      setSearchResults(null);
      return undefined;
    }
    const localHits = catalog.filter(
      (t) =>
        t.symbol.toLowerCase().includes(q.toLowerCase()) ||
        t.name.toLowerCase().includes(q.toLowerCase()) ||
        t.mint.toLowerCase() === q.toLowerCase()
    );
    setSearchResults(localHits);

    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetchSpotCatalogData(q);
        if (Array.isArray(res.tokens)) {
          const seen = new Set(localHits.map((x) => x.mint));
          const merged = [...localHits];
          for (const row of res.tokens) {
            if (!seen.has(row.mint)) {
              seen.add(row.mint);
              merged.push(row);
            }
          }
          setSearchResults(merged);
        }
      } catch {
        // retain local hits
      } finally {
        setSearching(false);
      }
    }, 320);

    return () => clearTimeout(timer);
  }, [isOpen, search, catalog]);

  useEffect(() => {
    if (!isOpen || tab !== 'STOCKS' || search.trim()) return undefined;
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
  }, [isOpen, tab, search, stockRegion, stockTradableOnly]);

  const isPubkeySearch = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(search.trim());

  const { filtered, hiddenUnverifiedCount } = useMemo(() => {
    const useStockDir = !search.trim() && tab === 'STOCKS' && stockDirTokens.length > 0;
    const base = searchResults !== null ? searchResults : useStockDir ? stockDirTokens : catalog;
    const enforceVerified = Boolean(search.trim()) && verifiedOnly && !isPubkeySearch;
    let hiddenCount = 0;
    const list = base.filter((t) => {
      if (!isPubkeySearch && !useStockDir) {
        if (tab === 'FAVORITES') return Boolean(favorites?.spot?.includes(t.mint));
        if (tab === 'TRENDING') return Boolean(t.isTrending);
        if (tab !== 'ALL' && String(t.category || '').toUpperCase() !== tab) return false;
      }
      if (enforceVerified && t.isVerified === false) {
        hiddenCount++;
        return false;
      }
      return true;
    });
    return { filtered: list, hiddenUnverifiedCount: hiddenCount };
  }, [searchResults, catalog, stockDirTokens, tab, favorites?.spot, search, verifiedOnly, isPubkeySearch]);

  const getBal = (mint) => {
    if (mint === SOL_MINT) return Number(spotBalances?.sol || 0);
    const hit = (spotBalances?.tokens || []).find((t) => t.mint === mint);
    return Number(hit?.amountUi || 0);
  };

  if (!isOpen) return null;

  return (
    <div
      ref={wrapRef}
      className="absolute top-12 left-0 w-[300px] sm:w-[356px] max-w-[calc(100vw-24px)] bitmae-panel rounded-xl p-2.5 z-[85] shadow-2xl space-y-2"
    >
      <div className="flex items-center gap-2 bitmae-input px-2.5 py-1.5 rounded-lg">
        <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search NVDAx, OPENAI, SHEINx, TCENTx, SOL or mint..."
          autoFocus
          className="bg-transparent text-xs text-white placeholder-zinc-500 w-full focus:outline-none"
        />
        {searching && <span className="text-[10px] text-zinc-500">...</span>}
        <button
          type="button"
          onClick={() => setVerifiedOnly((v) => !v)}
          title="Filter search results to verified tokens"
          className={`px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
            verifiedOnly
              ? 'bg-emerald-500/15 text-emerald-400'
              : 'bg-white/[0.06] text-zinc-400 hover:text-white'
          }`}
        >
          {verifiedOnly ? 'Verified' : 'All'}
        </button>
      </div>

      <div className="flex items-center gap-1 text-[11px] overflow-x-auto no-scrollbar pb-0.5">
        {SPOT_CATS.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setTab(c.id)}
            className={`px-2 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap transition-colors ${
              tab === c.id ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {tab === 'STOCKS' && !search.trim() && (
        <div className="flex items-center justify-between gap-1 text-[10px] overflow-x-auto no-scrollbar pb-0.5">
          <div className="flex items-center gap-1">
            {STOCK_REGIONS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setStockRegion(r.id);
                  if (r.id === 'HK' || r.id === 'GLOBAL') setStockTradableOnly(false);
                }}
                className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer whitespace-nowrap transition-colors ${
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
            className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
              stockTradableOnly ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/[0.06] text-zinc-400'
            }`}
          >
            {stockTradableOnly ? 'Tradable' : 'All'}
          </button>
        </div>
      )}

      <div className="max-h-72 overflow-y-auto thin-scrollbar divide-y divide-white/[0.04]">
        {filtered.map((tok) => {
          const hasChg = tok.priceChange24h !== null && tok.priceChange24h !== undefined;
          const chg = hasChg ? Number(tok.priceChange24h) : null;
          const active = tok.mint === activeMint;
          const bal = getBal(tok.mint);
          const starred = isFavoriteSpot(tok.mint);
          const preLaunch = isPreLaunchStockToken(tok);
          const lowLp = !preLaunch && isLowLiquidityStockToken(tok);
          return (
            <div
              key={tok.mint}
              className={`w-full px-1.5 py-1 flex items-center gap-1 hover:bg-white/[0.04] rounded-lg transition-colors ${
                active ? 'bg-white/[0.06]' : ''
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFavoriteSpot(tok.mint);
                }}
                title={starred ? 'Remove from Watchlist' : 'Add to Watchlist'}
                className="p-1 text-zinc-500 hover:text-amber-300 cursor-pointer shrink-0"
              >
                <Star className={`w-3 h-3 ${starred ? 'text-amber-400 fill-amber-400' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectToken(tok);
                  onClose();
                }}
                className="flex-1 px-1 py-1 flex items-center justify-between text-left cursor-pointer min-w-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CoinIcon symbol={tok.symbol} size="w-5 h-5" logoUrl={tok.logoUrl} />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex items-center gap-1.5 flex-wrap">
                      <span>{tok.symbol}/USDC</span>
                      {tok.isVerified === true && (
                        <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" title="Verified Solana token" />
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
                      {tok.assetClass === 'stock' && (
                        <span className="px-1 py-0.5 rounded bg-sky-500/15 text-[9px] font-bold text-sky-300 leading-none">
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
                      {bal > 0 && (
                        <span className="text-[10px] font-semibold text-emerald-400">
                          · {bal.toFixed(tok.decimals >= 8 ? 3 : 2)}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-zinc-500 truncate">
                      {tok.name}
                      {tok.volume24h ? ` · Vol ${formatCompactUsd(tok.volume24h)}` : tok.liquidity ? ` · Liq ${formatCompactUsd(tok.liquidity)}` : ''}
                    </div>
                  </div>
                </div>
                <div className="text-right tabular-nums shrink-0">
                  <div className="text-xs font-semibold text-zinc-100">
                    {tok.usdPrice ? `$${formatPrice(tok.usdPrice)}` : '—'}
                  </div>
                  <div
                    className={`text-[10px] font-semibold ${
                      hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'
                    }`}
                  >
                    {preLaunch
                      ? 'Awaiting LP'
                      : lowLp && !hasChg
                        ? 'Thin LP'
                        : hasChg
                          ? formatPercent(chg)
                          : tok.liquidity
                            ? formatCompactUsd(tok.liquidity)
                            : 'Spot'}
                  </div>
                </div>
              </button>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="py-6 px-3 text-center text-[11px] text-zinc-500 space-y-2">
            <div>
              {stockDirLoading
                ? 'Loading tokenized stocks...'
                : hiddenUnverifiedCount > 0
                  ? `No verified tokens matched. ${hiddenUnverifiedCount} unverified token${hiddenUnverifiedCount > 1 ? 's' : ''} hidden.`
                  : 'No matching tokens found.'}
            </div>
            {hiddenUnverifiedCount > 0 && (
              <button
                type="button"
                onClick={() => setVerifiedOnly(false)}
                className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 font-bold text-[10px] cursor-pointer"
              >
                Show All Tokens
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
