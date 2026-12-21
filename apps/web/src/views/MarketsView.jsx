import React, { useEffect, useMemo, useState } from 'react';
import { MARKET_SLAB_SIZE, isDriftSupportedMarket } from '@bitmae/sdk';
import { useBitmae } from '../context/BitmaeContext';
import {
  fetchSpotCatalogData,
  fetchSpotStocksDirectory,
  getCachedSpotCatalog,
  getCachedSpotStocksDirectory
} from '../lib/platformApi';
import {
  STOCK_REGIONS,
  getStockRegionBadge,
  isLowLiquidityStockToken,
  isPreLaunchStockToken
} from '../lib/spotStocksUi';
import { formatCompactUsd, formatPairText, formatPercent, formatPrice, formatUsd } from '../lib/format';
import { CoinIcon } from '../components/ui/BitmaeMark';
import { MarketPairLabel } from '../components/ui/MarketPairLabel';
import { CheckCircle2, Flame, Plus, Search, X } from 'lucide-react';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

const PERP_CATS = [
  { id: 'ALL', label: 'All Perps' },
  { id: 'STOCKS', label: 'Stocks' },
  { id: 'INDICES', label: 'Indices' },
  { id: 'COMMODITIES', label: 'Commodities' },
  { id: 'FOREX', label: 'Forex' },
  { id: 'SOLANA', label: 'Solana' },
  { id: 'MAJORS', label: 'Majors' },
  { id: 'MEMES', label: 'Memes' },
  { id: 'ALTS', label: 'Alts' }
];

const DEVNET_CATS = [
  { id: 'ALL', label: 'All Slabs' },
  ...PERP_CATS.slice(1),
  { id: 'OUTCOME', label: 'Bounded [0, 1]' }
];

const SPOT_CATS = [
  { id: 'ALL', label: 'All Spot' },
  { id: 'TRENDING', label: 'Trending' },
  { id: 'STOCKS', label: 'Stocks' },
  { id: 'SOLANA', label: 'Solana' },
  { id: 'CRYPTO', label: 'Crypto' },
  { id: 'MEMES', label: 'Memes' },
  { id: 'STABLES', label: 'Stables' }
];

export const MarketsView = () => {
  const {
    markets,
    prices,
    venueSnapshots,
    setActiveMarketId,
    setActiveView,
    openSpotMarket,
    spotBalances,
    deploySlabMarket,
    isMainnetLive,
    isMainnetDrift,
    isMainnetJupiter
  } = useBitmae();
  const isMainnetEngine = isMainnetDrift || isMainnetJupiter;

  const [marketTab, setMarketTab] = useState('perps'); // 'perps' | 'spot'
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [spotVerifiedOnly, setSpotVerifiedOnly] = useState(true);
  const [spotCatalog, setSpotCatalog] = useState(() => getCachedSpotCatalog());
  const [spotSearchResults, setSpotSearchResults] = useState(null);
  const [stockRegion, setStockRegion] = useState('ALL');
  const [stockTradableOnly, setStockTradableOnly] = useState(true);
  const [stockDirTokens, setStockDirTokens] = useState([]);
  const [stockDirCounts, setStockDirCounts] = useState(null);
  const [stockDirLoading, setStockDirLoading] = useState(false);
  const [showDeployModal, setShowDeployModal] = useState(false);

  const [newSym, setNewSym] = useState('');
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState(0);
  const [newPrice, setNewPrice] = useState('1.00');
  const [newLev, setNewLev] = useState('20');

  useEffect(() => {
    let active = true;
    fetchSpotCatalogData('')
      .then((res) => {
        if (active && Array.isArray(res.tokens)) {
          setSpotCatalog(res.tokens);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (marketTab !== 'spot') {
      setSpotSearchResults(null);
      return undefined;
    }
    const q = search.trim();
    if (!q) {
      setSpotSearchResults(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      fetchSpotCatalogData(q)
        .then((res) => {
          if (Array.isArray(res.tokens)) {
            setSpotSearchResults(res.tokens);
          }
        })
        .catch(() => {});
    }, 320);
    return () => clearTimeout(timer);
  }, [marketTab, search]);

  useEffect(() => {
    if (marketTab !== 'spot' || category !== 'STOCKS' || search.trim()) return undefined;
    const cached = getCachedSpotStocksDirectory(stockRegion, stockTradableOnly);
    if (Array.isArray(cached?.tokens)) {
      setStockDirTokens(cached.tokens);
      if (cached.counts) setStockDirCounts(cached.counts);
    }
    let active = true;
    setStockDirLoading(!cached);
    fetchSpotStocksDirectory({ region: stockRegion, tradableOnly: stockTradableOnly })
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res?.tokens)) setStockDirTokens(res.tokens);
        if (res?.counts) setStockDirCounts(res.counts);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setStockDirLoading(false);
      });
    return () => {
      active = false;
    };
  }, [marketTab, category, search, stockRegion, stockTradableOnly]);

  useEffect(() => {
    if (isMainnetLive && category === 'OUTCOME') {
      setCategory('ALL');
    }
  }, [isMainnetLive, category]);

  const visiblePerps = useMemo(
    () => (isMainnetLive ? markets.filter((m) => m.marketKind !== 1) : markets),
    [markets, isMainnetLive]
  );

  const filteredPerps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visiblePerps.filter((m) => {
      if (!q && m.isDelisted) return false;
      if (category !== 'ALL' && m.category !== category) return false;
      if (!q) return true;
      return (
        m.pair.toLowerCase().includes(q) ||
        formatPairText(m).toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q)
      );
    });
  }, [visiblePerps, search, category]);

  const { filteredSpots, hiddenUnverifiedSpots } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const isPubkeyQuery = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(search.trim());
    const useStockDir = !q && category === 'STOCKS' && stockDirTokens.length > 0;
    const enforceVerified = Boolean(q) && spotVerifiedOnly && !isPubkeyQuery;
    const base = spotSearchResults !== null ? spotSearchResults : useStockDir ? stockDirTokens : spotCatalog;
    let hiddenCount = 0;
    const list = base.filter((t) => {
      if (!isPubkeyQuery && !useStockDir) {
        if (category === 'TRENDING') {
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
    return { filteredSpots: list, hiddenUnverifiedSpots: hiddenCount };
  }, [spotSearchResults, spotCatalog, stockDirTokens, category, search, spotVerifiedOnly]);

  const getSpotBalanceUi = (mint) => {
    if (mint === SOL_MINT) return Number(spotBalances?.sol || 0);
    const hit = (spotBalances?.tokens || []).find((t) => t.mint === mint);
    return Number(hit?.amountUi || 0);
  };

  const totalOi = useMemo(
    () => visiblePerps.reduce((sum, m) => sum + Number(prices[m.id]?.openInterestUsd || 0), 0),
    [visiblePerps, prices]
  );
  const totalVol = useMemo(
    () => visiblePerps.reduce((sum, m) => sum + Number(prices[m.id]?.volume24h || 0), 0),
    [visiblePerps, prices]
  );

  const handleDeploy = async (e) => {
    e.preventDefault();
    const res = await deploySlabMarket({
      symbol: newSym,
      name: newName,
      marketKind: Number(newKind),
      initialPrice: Number(newPrice),
      maxLeverage: Number(newLev)
    });
    if (res) {
      setShowDeployModal(false);
      setNewSym('');
      setNewName('');
    }
  };

  const perpCategories = isMainnetLive ? PERP_CATS : DEVNET_CATS;

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 pb-20 sm:pb-6 bg-[#07080b] select-none">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Top Metrics Strip */}
        <div className="bitmae-card rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold text-white tracking-tight">
              {isMainnetLive ? 'Solana Perpetuals & Spot Markets' : 'Devnet Sharded Slab Markets'}
            </h1>
            <p className="text-xs text-zinc-400">
              {isMainnetLive
                ? 'Trade perpetual futures across Crypto, Stocks, Indices, Commodities & FX alongside Spot & Tokenized Stocks on Solana.'
                : `Each market lives in its own ${MARKET_SLAB_SIZE.toLocaleString()}-byte Pinocchio zero-copy Slab PDA — parallel Sealevel execution with zero global account lock.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 tabular-nums text-xs shrink-0">
            <div>
              <div className="text-zinc-500">{isMainnetLive ? 'Perp Markets' : 'Active Slabs'}</div>
              <div className="text-sm font-bold text-white">{visiblePerps.length}</div>
            </div>
            <div>
              <div className="text-zinc-500">Spot &amp; Stocks</div>
              <div className="text-sm font-bold text-white">{spotCatalog.length || 32}</div>
            </div>
            <div>
              <div className="text-zinc-500">{isMainnetLive ? '24h Perp Volume' : '24h Volume'}</div>
              <div className="text-sm font-bold text-white">{formatCompactUsd(totalVol)}</div>
            </div>
            <div>
              <div className="text-zinc-500">Open Interest</div>
              <div className="text-sm font-bold text-white">{formatCompactUsd(totalOi)}</div>
            </div>
            {!isMainnetLive && (
              <button
                type="button"
                onClick={() => setShowDeployModal(true)}
                className="px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Deploy Slab</span>
              </button>
            )}
          </div>
        </div>

        {/* Market Class Switcher (Perpetuals vs Spot & Stocks) + Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-xl bg-[#0e1017] text-xs font-bold self-start">
            {[
              { id: 'perps', label: `Perpetuals (${visiblePerps.length})` },
              { id: 'spot', label: `Spot & Stocks (${spotCatalog.length || 32})` }
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setMarketTab(t.id);
                  setCategory('ALL');
                }}
                className={`px-3.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
                  marketTab === t.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="bitmae-input px-3 py-2 rounded-xl flex items-center gap-2 sm:w-80">
            <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                marketTab === 'perps'
                  ? 'Search pair or asset (SOL, NVDA, GOLD)...'
                  : 'Search NVDAx, OPENAI, SHEINx, TCENTx, SOL or mint...'
              }
              className="bg-transparent text-xs text-white placeholder-zinc-500 w-full focus:outline-none"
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
        </div>

        {/* Sub-Category Filter Bar */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {(marketTab === 'perps' ? perpCategories : SPOT_CATS).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                category === c.id ? 'bg-white/[0.1] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Stock Region & Liquidity Filter Bar */}
        {marketTab === 'spot' && category === 'STOCKS' && !search.trim() && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {STOCK_REGIONS.map((r) => {
                const cnt = stockDirCounts?.[r.id];
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setStockRegion(r.id);
                      if (r.id === 'HK' || r.id === 'GLOBAL') setStockTradableOnly(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                      stockRegion === r.id
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                        : 'bitmae-surface text-zinc-400 hover:text-white'
                    }`}
                  >
                    {r.label}
                    {typeof cnt === 'number' && cnt > 0 ? ` (${cnt})` : ''}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setStockTradableOnly((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                stockTradableOnly
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-white/[0.06] text-zinc-300 hover:text-white'
              }`}
            >
              {stockTradableOnly ? 'Tradable Now ($5K+)' : 'All / Pre-Launch'}
            </button>
          </div>
        )}

        {marketTab === 'perps' ? (
          <>
            {/* Mobile Perp Cards */}
            <div className="md:hidden space-y-2 tabular-nums">
              {filteredPerps.map((m) => {
                const p = prices[m.id] || {};
                const px = p.price;
                const hasChg = p.change24h !== null && p.change24h !== undefined;
                const chg = hasChg ? Number(p.change24h) : null;
                const supportedMainnet = isMainnetDrift ? isDriftSupportedMarket(m) : Boolean(m.jupiterSupported);
                const maxLev = isMainnetDrift && supportedMainnet
                  ? (m.driftMaxLeverage || m.maxLeverage)
                  : isMainnetJupiter && m.jupiterSupported
                    ? (m.jupiterMaxLeverage || 100)
                    : m.maxLeverage;
                return (
                  <button
                    key={`${m.id}-mobile`}
                    type="button"
                    onClick={() => {
                      setActiveMarketId(m.id);
                      setActiveView('trade');
                    }}
                    className="w-full text-left bitmae-card rounded-xl p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CoinIcon symbol={m.symbol} size="w-7 h-7" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <MarketPairLabel market={m} className="font-bold text-white text-xs" />
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-semibold text-zinc-300">
                            {maxLev}x
                          </span>
                          {m.isNew && !m.isDelisted && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[9px] font-extrabold uppercase">
                              NEW
                            </span>
                          )}
                          {m.isDelisted && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px] font-extrabold uppercase">
                              DELISTED
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-zinc-500 truncate">
                          Vol {formatCompactUsd(p.volume24h)} · OI {formatCompactUsd(p.openInterestUsd)}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold text-zinc-100">{px ? `$${formatPrice(px)}` : '—'}</div>
                      <div className={`text-[10px] font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                        {hasChg ? formatPercent(chg) : (!isMainnetLive && isMainnetEngine && !supportedMainnet ? 'Devnet' : '—')}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Desktop Perp Table */}
            <div className="hidden md:block bitmae-card rounded-2xl overflow-hidden">
              <div className="overflow-x-auto thin-scrollbar">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="text-zinc-500 font-medium bg-white/[0.015]">
                      <th className="py-3 px-4">Market</th>
                      <th className="py-3 px-4">{isMainnetLive ? 'Margin / Lev' : 'Architecture'}</th>
                      <th className="py-3 px-4">Mark Price</th>
                      <th className="py-3 px-4">Oracle Price</th>
                      <th className="py-3 px-4">24h Change</th>
                      <th className="py-3 px-4">24h Volume</th>
                      <th className="py-3 px-4">Open Interest</th>
                      <th className="py-3 px-4">1h Funding</th>
                      <th className="py-3 px-4 text-right">{isMainnetLive || isMainnetEngine ? 'Action' : 'Haircut H'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {filteredPerps.map((m) => {
                      const p = prices[m.id] || {};
                      const px = p.price;
                      const oracle = p.oraclePrice || px;
                      const hasChg = p.change24h !== null && p.change24h !== undefined;
                      const chg = hasChg ? Number(p.change24h) : null;
                      const fund = ((p.fundingRate1h || 0) * 100).toFixed(4);
                      const refFund = venueSnapshots?.drift?.[m.id]?.funding1hPct;
                      const supportedMainnet = isMainnetDrift ? isDriftSupportedMarket(m) : Boolean(m.jupiterSupported);
                      const maxLev = isMainnetDrift && supportedMainnet
                        ? (m.driftMaxLeverage || m.maxLeverage)
                        : isMainnetJupiter && m.jupiterSupported
                          ? (m.jupiterMaxLeverage || 100)
                          : m.maxLeverage;
                      return (
                        <tr
                          key={m.id}
                          onClick={() => {
                            setActiveMarketId(m.id);
                            setActiveView('trade');
                          }}
                          className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <CoinIcon symbol={m.symbol} size="w-6 h-6" />
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <MarketPairLabel market={m} className="font-bold text-white" />
                                  {m.isNew && !m.isDelisted && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[9px] font-extrabold uppercase">
                                      NEW
                                    </span>
                                  )}
                                  {m.isDelisted && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px] font-extrabold uppercase">
                                      DELISTED
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-zinc-500">{m.name}</div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-zinc-400">
                            {isMainnetLive
                              ? `${isMainnetJupiter && m.jupiterSupported ? 'Isolated' : 'Cross-Margin'} · ${maxLev}x`
                              : isMainnetEngine
                                ? supportedMainnet
                                  ? `Mainnet Live · ${maxLev}x`
                                  : `Devnet Beta · ${maxLev}x`
                                : `${m.marketKind === 1 ? 'Bounded [0-1]' : 'Continuous'} · ${maxLev}x`}
                          </td>
                          <td className="py-3 px-4 font-bold text-zinc-100">{px ? `$${formatPrice(px)}` : '—'}</td>
                          <td className="py-3 px-4 text-zinc-300">
                            {oracle ? (
                              <>
                                ${formatPrice(oracle)} <span className="text-zinc-500">±{(p.confBps || 2.5).toFixed(1)}bps</span>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className={`py-3 px-4 font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                            {preLaunch ? 'Awaiting LP' : lowLp && !hasChg ? 'Thin LP' : hasChg ? formatPercent(chg) : '—'}
                          </td>
                          <td className="py-3 px-4 text-zinc-300">{formatCompactUsd(p.volume24h)}</td>
                          <td className="py-3 px-4 text-zinc-300">{formatCompactUsd(p.openInterestUsd)}</td>
                          <td className={`py-3 px-4 ${Number(fund) >= 0 ? 'text-zinc-200' : 'text-rose-400'}`}>
                            <div>{Number(fund) >= 0 ? `+${fund}%` : `${fund}%`}</div>
                            {!isMainnetLive && !isMainnetEngine && refFund !== undefined && (
                              <div className="text-[10px] text-zinc-500">
                                Benchmark {refFund >= 0 ? `+${refFund.toFixed(4)}%` : `${refFund.toFixed(4)}%`}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold text-zinc-200">
                            {isMainnetLive || isMainnetEngine ? (
                              <span className="px-2.5 py-1 rounded-lg bg-white/[0.08] text-[11px] font-bold text-white">
                                Trade →
                              </span>
                            ) : (
                              Number(p.haircutRatio ?? 1).toFixed(4)
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Mobile Spot & Stocks Cards */}
            <div className="md:hidden space-y-2 tabular-nums">
              {filteredSpots.map((tok) => {
                const hasChg = tok.priceChange24h !== null && tok.priceChange24h !== undefined;
                const chg = hasChg ? Number(tok.priceChange24h) : null;
                const balUi = getSpotBalanceUi(tok.mint);
                const preLaunch = isPreLaunchStockToken(tok);
                const lowLp = !preLaunch && isLowLiquidityStockToken(tok);
                return (
                  <div
                    key={`${tok.mint}-mobile`}
                    onClick={() => openSpotMarket(tok)}
                    className="w-full text-left bitmae-card rounded-xl p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CoinIcon symbol={tok.symbol} size="w-7 h-7" logoUrl={tok.logoUrl} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-white text-xs">{tok.symbol}/USDC</span>
                          {tok.isVerified === true && (
                            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                          )}
                          {tok.isVerified === false && (
                            <span className="px-1 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold text-amber-300">
                              Unverified
                            </span>
                          )}
                          {tok.isTrending && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold text-zinc-200">
                              <Flame className="w-2.5 h-2.5 text-amber-300" />
                              <span>{tok.trendingRank ? `#${tok.trendingRank}` : 'Hot'}</span>
                            </span>
                          )}
                          <span className="px-1 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold text-zinc-300">
                            {tok.assetClass === 'stock' ? (getStockRegionBadge(tok) || 'STOCK') : 'SPOT'}
                          </span>
                          {preLaunch && (
                            <span className="px-1 py-0.5 rounded bg-zinc-500/20 text-[9px] font-bold text-zinc-300">
                              Pre-Launch LP
                            </span>
                          )}
                          {lowLp && (
                            <span className="px-1 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold text-amber-300">
                              Low LP
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-zinc-500 truncate">
                          {tok.name}
                          {tok.volume24h ? ` · Vol ${formatCompactUsd(tok.volume24h)}` : ''}
                          {balUi > 0 ? ` · Bal ${balUi.toFixed(3)}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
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
                                : '—'}
                      </div>
                    </div>
                  </div>
                );
              })}
              {filteredSpots.length === 0 && (
                <div className="py-8 text-center text-xs text-zinc-500 space-y-2">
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

            {/* Desktop Spot & Stocks Table */}
            <div className="hidden md:block bitmae-card rounded-2xl overflow-hidden">
              <div className="overflow-x-auto thin-scrollbar">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="text-zinc-500 font-medium bg-white/[0.015]">
                      <th className="py-3 px-4">Asset</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Price</th>
                      <th className="py-3 px-4">24h Change</th>
                      <th className="py-3 px-4">24h Vol / Liq</th>
                      <th className="py-3 px-4">Wallet Balance</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {filteredSpots.map((tok) => {
                      const hasChg = tok.priceChange24h !== null && tok.priceChange24h !== undefined;
                      const chg = hasChg ? Number(tok.priceChange24h) : null;
                      const balUi = getSpotBalanceUi(tok.mint);
                      const preLaunch = isPreLaunchStockToken(tok);
                      const lowLp = !preLaunch && isLowLiquidityStockToken(tok);
                      return (
                        <tr
                          key={tok.mint}
                          onClick={() => openSpotMarket(tok)}
                          className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <CoinIcon symbol={tok.symbol} size="w-6 h-6" logoUrl={tok.logoUrl} />
                              <div>
                                <div className="flex items-center gap-1.5 font-bold text-white flex-wrap">
                                  <span>{tok.symbol}/USDC</span>
                                  {tok.isVerified === true && (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" title="Verified token" />
                                  )}
                                  {tok.isVerified === false && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold text-amber-300">
                                      Unverified
                                    </span>
                                  )}
                                  {tok.isTrending && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold text-zinc-200">
                                      <Flame className="w-2.5 h-2.5 text-amber-300" />
                                      <span>{tok.trendingRank ? `Trending #${tok.trendingRank}` : 'Trending'}</span>
                                    </span>
                                  )}
                                  {preLaunch && (
                                    <span className="px-1.5 py-0.5 rounded bg-zinc-500/20 text-[9px] font-bold text-zinc-300">
                                      Pre-Launch LP
                                    </span>
                                  )}
                                  {lowLp && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[9px] font-bold text-amber-300">
                                      Low LP
                                    </span>
                                  )}
                                  <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[9px] font-bold text-zinc-300">
                                    SPOT
                                  </span>
                                  {tok.assetClass === 'stock' && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/25 text-[9px] font-bold text-sky-300">
                                      {getStockRegionBadge(tok) || 'Stock'} · Token-2022
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-zinc-500">{tok.name}</div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-zinc-400">{tok.category || 'SOLANA'}</td>
                          <td className="py-3 px-4 font-bold text-zinc-100">
                            {tok.usdPrice ? `$${formatPrice(tok.usdPrice)}` : '—'}
                          </td>
                          <td className={`py-3 px-4 font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                            {preLaunch ? 'Awaiting LP' : lowLp && !hasChg ? 'Thin LP' : hasChg ? formatPercent(chg) : '—'}
                          </td>
                          <td className="py-3 px-4 text-zinc-300">
                            <div>
                              {tok.volume24h
                                ? formatCompactUsd(tok.volume24h)
                                : tok.liquidity
                                  ? formatCompactUsd(tok.liquidity)
                                  : '—'}
                            </div>
                            {tok.liquidity > 0 && (tok.volume24h || tok.mcap) && (
                              <div className="text-[10px] text-zinc-500">
                                {tok.volume24h ? `Liq ${formatCompactUsd(tok.liquidity)}` : ''}
                                {tok.volume24h && tok.mcap ? ' · ' : ''}
                                {tok.mcap ? `MCap ${formatCompactUsd(tok.mcap)}` : ''}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-zinc-300">
                            {balUi > 0 ? (
                              <span>
                                {balUi.toLocaleString('en-US', { maximumFractionDigits: 4 })} {tok.symbol}
                                {tok.usdPrice > 0 && (
                                  <span className="text-zinc-500 ml-1">({formatUsd(balUi * tok.usdPrice)})</span>
                                )}
                              </span>
                            ) : (
                              <span className="text-zinc-500">0</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {tok.perpMarketId && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveMarketId(tok.perpMarketId);
                                    setActiveView('trade');
                                  }}
                                  className="px-2.5 py-1 rounded-lg bitmae-surface text-[11px] font-bold text-emerald-300 hover:text-white cursor-pointer"
                                >
                                  Perp →
                                </button>
                              )}
                              <span className="px-2.5 py-1 rounded-lg bg-white/[0.08] text-[11px] font-bold text-white">
                                Trade Spot
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSpots.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-zinc-500">
                          <div className="space-y-2">
                            <div>
                              {hiddenUnverifiedSpots > 0
                                ? `No verified tokens matched. ${hiddenUnverifiedSpots} unverified token${hiddenUnverifiedSpots > 1 ? 's' : ''} hidden.`
                                : 'No matching Spot or Tokenized Stock assets found.'}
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
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Permissionless Slab Deployment Modal (Devnet · Beta only) */}
      {!isMainnetLive && showDeployModal && (
        <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setShowDeployModal(false)}>
          <form
            onSubmit={handleDeploy}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-white">Deploy Isolated Market Slab</span>
              <button type="button" onClick={() => setShowDeployModal(false)} className="text-zinc-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-zinc-400 leading-relaxed">
              Calls Pinocchio <code className="text-zinc-200">InitializeMarket</code> to allocate a standalone {MARKET_SLAB_SIZE.toLocaleString()}-byte zero-copy MarketSlab PDA.
            </p>
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 0, label: 'Continuous Perp' },
                  { id: 1, label: 'Bounded [0, $1.00]' }
                ].map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => {
                      setNewKind(k.id);
                      if (k.id === 1) {
                        setNewPrice('0.50');
                        setNewLev('10');
                      }
                    }}
                    className={`py-2 rounded-xl font-semibold cursor-pointer ${
                      newKind === k.id ? 'bg-zinc-100 text-zinc-950' : 'bitmae-surface text-zinc-400'
                    }`}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                required
                value={newSym}
                onChange={(e) => setNewSym(e.target.value)}
                placeholder={newKind === 1 ? 'Symbol (e.g. BTC-150K)' : 'Symbol (e.g. PYTH-PERP)'}
                className="w-full bitmae-input px-3 py-2.5 rounded-xl text-white"
              />
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Market description"
                className="w-full bitmae-input px-3 py-2.5 rounded-xl text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="any"
                  required
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  placeholder="Initial Price ($)"
                  className="bitmae-input px-3 py-2.5 rounded-xl text-white tabular-nums"
                />
                <input
                  type="number"
                  min="1"
                  max="50"
                  required
                  value={newLev}
                  onChange={(e) => setNewLev(e.target.value)}
                  placeholder="Max Leverage"
                  className="bitmae-input px-3 py-2.5 rounded-xl text-white tabular-nums"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer"
            >
              Initialize MarketSlab PDA
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
