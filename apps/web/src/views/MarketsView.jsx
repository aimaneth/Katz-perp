import React, { useState, useMemo } from 'react';
import { MARKET_SLAB_SIZE, isDriftSupportedMarket } from '@katz/sdk';
import { useKatz } from '../context/KatzContext';
import { formatPrice, formatPercent, formatCompactUsd, formatPairText } from '../lib/format';
import { CoinIcon } from '../components/ui/KatzMark';
import { MarketPairLabel } from '../components/ui/MarketPairLabel';
import { Search, Plus, X } from 'lucide-react';

export const MarketsView = () => {
  const { markets, prices, venueSnapshots, setActiveMarketId, setActiveView, deploySlabMarket, isMainnetDrift, isMainnetJupiter } = useKatz();
  const isMainnetEngine = isMainnetDrift || isMainnetJupiter;
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [showDeployModal, setShowDeployModal] = useState(false);

  const [newSym, setNewSym] = useState('');
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState(0);
  const [newPrice, setNewPrice] = useState('1.00');
  const [newLev, setNewLev] = useState('20');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return markets.filter((m) => {
      if (category !== 'ALL' && m.category !== category) return false;
      if (!q) return true;
      return (
        m.pair.toLowerCase().includes(q) ||
        formatPairText(m).toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q)
      );
    });
  }, [markets, search, category]);

  const totalOi = useMemo(
    () => markets.reduce((sum, m) => sum + Number(prices[m.id]?.openInterestUsd || 0), 0),
    [markets, prices]
  );
  const totalVol = useMemo(
    () => markets.reduce((sum, m) => sum + Number(prices[m.id]?.volume24h || 0), 0),
    [markets, prices]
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

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Top Metrics Strip */}
        <div className="katz-card rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold text-white tracking-tight">Isolated Sharded Slab Markets</h1>
            <p className="text-xs text-zinc-400">
              Each market lives in its own {MARKET_SLAB_SIZE.toLocaleString()}-byte Pinocchio zero-copy Slab PDA — parallel Sealevel execution with zero global account lock.
            </p>
          </div>
          <div className="flex items-center gap-6 tabular-nums text-xs shrink-0">
            <div>
              <div className="text-zinc-500">Active Slabs</div>
              <div className="text-sm font-bold text-white">{markets.length}</div>
            </div>
            <div>
              <div className="text-zinc-500">24h Volume</div>
              <div className="text-sm font-bold text-white">{formatCompactUsd(totalVol)}</div>
            </div>
            <div>
              <div className="text-zinc-500">Open Interest</div>
              <div className="text-sm font-bold text-white">{formatCompactUsd(totalOi)}</div>
            </div>
            <button
              type="button"
              onClick={() => setShowDeployModal(true)}
              className="px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Deploy Slab</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'ALL', label: 'All Slabs' },
              { id: 'STOCKS', label: 'Stocks' },
              { id: 'INDICES', label: 'Indices' },
              { id: 'COMMODITIES', label: 'Commodities' },
              { id: 'FOREX', label: 'Forex' },
              { id: 'SOLANA', label: 'Solana' },
              { id: 'MAJORS', label: 'Majors' },
              { id: 'MEMES', label: 'Memes' },
              { id: 'ALTS', label: 'Alts' },
              { id: 'OUTCOME', label: 'Bounded [0, 1]' }
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  category === c.id ? 'bg-white/[0.1] text-white' : 'katz-surface text-zinc-400 hover:text-white'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="katz-input px-3 py-2 rounded-xl flex items-center gap-2 sm:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search pair or asset..."
              className="bg-transparent text-xs text-white placeholder-zinc-500 w-full focus:outline-none"
            />
          </div>
        </div>

        {/* Mobile Markets Cards */}
        <div className="md:hidden space-y-2 tabular-nums">
          {filtered.map((m) => {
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
                className="w-full text-left katz-card rounded-xl p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.03] transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CoinIcon symbol={m.symbol} size="w-7 h-7" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <MarketPairLabel market={m} className="font-bold text-white text-xs" />
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-semibold text-zinc-300">
                        {maxLev}x
                      </span>
                    </div>
                    <div className="text-[10px] text-zinc-500 truncate">
                      Vol {formatCompactUsd(p.volume24h)} · OI {formatCompactUsd(p.openInterestUsd)}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-bold text-zinc-100">{px ? `$${formatPrice(px)}` : '—'}</div>
                  <div className={`text-[10px] font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                    {hasChg ? formatPercent(chg) : (isMainnetEngine && !supportedMainnet ? 'Devnet' : '—')}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Markets Table (Desktop) */}
        <div className="hidden md:block katz-card rounded-2xl overflow-hidden">
          <div className="overflow-x-auto thin-scrollbar">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="text-zinc-500 font-medium bg-white/[0.015]">
                  <th className="py-3 px-4">Market</th>
                  <th className="py-3 px-4">Architecture</th>
                  <th className="py-3 px-4">Mark Price</th>
                  <th className="py-3 px-4">Pyth Oracle ±Conf</th>
                  <th className="py-3 px-4">24h Change</th>
                  <th className="py-3 px-4">24h Volume</th>
                  <th className="py-3 px-4">Open Interest</th>
                  <th className="py-3 px-4">1h Funding</th>
                  <th className="py-3 px-4 text-right">{isMainnetEngine ? 'Execution' : 'Haircut H'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filtered.map((m) => {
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
                            <MarketPairLabel market={m} className="font-bold text-white" />
                            <div className="text-[11px] text-zinc-500">{m.name}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-zinc-400">
                        {isMainnetEngine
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
                        {hasChg ? formatPercent(chg) : '—'}
                      </td>
                      <td className="py-3 px-4 text-zinc-300">{formatCompactUsd(p.volume24h)}</td>
                      <td className="py-3 px-4 text-zinc-300">{formatCompactUsd(p.openInterestUsd)}</td>
                      <td className={`py-3 px-4 ${Number(fund) >= 0 ? 'text-zinc-200' : 'text-rose-400'}`}>
                        <div>{Number(fund) >= 0 ? `+${fund}%` : `${fund}%`}</div>
                        {!isMainnetEngine && refFund !== undefined && (
                          <div className="text-[10px] text-zinc-500">Benchmark {refFund >= 0 ? `+${refFund.toFixed(4)}%` : `${refFund.toFixed(4)}%`}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-zinc-200">
                        {isMainnetEngine
                          ? supportedMainnet
                            ? `Live ${maxLev}x`
                            : 'Devnet'
                          : Number(p.haircutRatio ?? 1).toFixed(4)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Permissionless Slab Deployment Modal */}
      {showDeployModal && (
        <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setShowDeployModal(false)}>
          <form
            onSubmit={handleDeploy}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar katz-panel rounded-t-2xl sm:rounded-2xl p-5 space-y-4 text-xs"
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
                      newKind === k.id ? 'bg-zinc-100 text-zinc-950' : 'katz-surface text-zinc-400'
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
                className="w-full katz-input px-3 py-2.5 rounded-xl text-white"
              />
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Market description"
                className="w-full katz-input px-3 py-2.5 rounded-xl text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="any"
                  required
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  placeholder="Initial Price ($)"
                  className="katz-input px-3 py-2.5 rounded-xl text-white tabular-nums"
                />
                <input
                  type="number"
                  min="1"
                  max="50"
                  required
                  value={newLev}
                  onChange={(e) => setNewLev(e.target.value)}
                  placeholder="Max Leverage"
                  className="katz-input px-3 py-2.5 rounded-xl text-white tabular-nums"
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
