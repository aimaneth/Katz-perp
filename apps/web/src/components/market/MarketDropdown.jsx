import React, { useState, useMemo, useRef, useEffect } from 'react';
import { isDriftSupportedMarket } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { formatPrice, formatPercent, formatCompactUsd, formatPairText } from '../../lib/format';
import { CoinIcon } from '../ui/BitmaeMark';
import { MarketPairLabel } from '../ui/MarketPairLabel';
import { Search } from 'lucide-react';

const MAINNET_CATS = ['ALL', 'STOCKS', 'INDICES', 'COMMODITIES', 'FOREX', 'SOLANA', 'MAJORS', 'MEMES', 'ALTS'];
const DEVNET_CATS = [...MAINNET_CATS, 'OUTCOME'];

export const MarketDropdown = ({ isOpen, onClose, triggerRef = null }) => {
  const {
    markets,
    prices,
    activeMarketId,
    setActiveMarketId,
    setActiveView,
    isMainnetLive,
    isMainnetDrift,
    isMainnetJupiter
  } = useBitmae();
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('ALL');
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setSearch('');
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
    if (isMainnetLive && tab === 'OUTCOME') setTab('ALL');
  }, [isMainnetLive, tab]);

  const categories = isMainnetLive ? MAINNET_CATS : DEVNET_CATS;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return markets.filter((m) => {
      if (isMainnetLive && m.marketKind === 1) return false;
      if (tab !== 'ALL' && m.category !== tab) return false;
      if (!q) return true;
      return (
        m.pair.toLowerCase().includes(q) ||
        formatPairText(m).toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q)
      );
    });
  }, [markets, search, tab, isMainnetLive]);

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
          placeholder={isMainnetLive ? 'Search perpetual markets...' : 'Filter Slab markets...'}
          autoFocus
          className="bg-transparent text-xs text-white placeholder-zinc-500 w-full focus:outline-none"
        />
      </div>

      <div className="flex items-center gap-1 text-[11px] overflow-x-auto no-scrollbar pb-0.5">
        {categories.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-2 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap transition-colors ${
              tab === k ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            {k === 'ALL' ? 'All' : k === 'OUTCOME' ? '[0-1]' : k.charAt(0) + k.slice(1).toLowerCase()}
          </button>
        ))}
      </div>

      <div className="max-h-72 overflow-y-auto thin-scrollbar divide-y divide-white/[0.04]">
        {filtered.map((m) => {
          const p = prices[m.id] || {};
          const px = p.price;
          const hasChg = p.change24h !== null && p.change24h !== undefined;
          const chg = hasChg ? Number(p.change24h) : null;
          const active = m.id === activeMarketId;
          const maxLev = isMainnetDrift && isDriftSupportedMarket(m)
            ? (m.driftMaxLeverage || m.maxLeverage)
            : isMainnetJupiter && m.jupiterSupported
              ? (m.jupiterMaxLeverage || 100)
              : m.maxLeverage;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setActiveMarketId(m.id);
                setActiveView('trade');
                onClose();
              }}
              className={`w-full px-2 py-2 flex items-center justify-between text-left hover:bg-white/[0.04] rounded-lg cursor-pointer transition-colors ${
                active ? 'bg-white/[0.06]' : ''
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <CoinIcon symbol={m.symbol} size="w-5 h-5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <MarketPairLabel market={m} />
                    <span className="text-[10px] font-medium text-zinc-500">{maxLev}x</span>
                  </div>
                  <div className="text-[10px] text-zinc-500 truncate">{m.name}</div>
                </div>
              </div>
              <div className="text-right tabular-nums shrink-0">
                <div className="text-xs font-semibold text-zinc-100">{px ? `$${formatPrice(px)}` : '—'}</div>
                <div className={`text-[10px] font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                  {hasChg ? formatPercent(chg) : '—'} · {formatCompactUsd(p.volume24h)}
                </div>
              </div>
            </button>
          );
        })}
        {filtered.length === 0 && (
          <div className="py-6 text-center text-[11px] text-zinc-500">No matching markets found.</div>
        )}
      </div>
    </div>
  );
};
