import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { isDriftSupportedMarket } from '@katz/sdk';
import { useKatz } from '../../context/KatzContext';
import { formatPrice, formatPercent, formatCompactUsd, formatPairText } from '../../lib/format';
import { CoinIcon } from '../ui/KatzMark';
import { MarketPairLabel } from '../ui/MarketPairLabel';
import { Search, X } from 'lucide-react';

export const MarketSelectorModal = ({ isOpen, onClose }) => {
  const { markets, prices, setActiveMarketId, setActiveView, isMainnetDrift, isMainnetJupiter } = useKatz();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('ALL');

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return markets.filter((m) => {
      if (category !== 'ALL' && m.category !== category) return false;
      return (
        !q ||
        m.pair.toLowerCase().includes(q) ||
        formatPairText(m).toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [markets, query, category]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-start justify-center pt-16 px-4" onClick={onClose}>
      <div
        className="w-full max-w-xl katz-panel rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 bg-white/[0.02]">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Crypto, Stocks (NVDA), Indices, Gold, FX..."
            autoFocus
            className="bg-transparent text-sm text-white placeholder-zinc-500 w-full focus:outline-none"
          />
          <button type="button" onClick={onClose} className="text-zinc-500 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center gap-1 px-3 py-2 border-y border-white/[0.05] overflow-x-auto thin-scrollbar">
          {[
            { id: 'ALL', label: 'All' },
            { id: 'STOCKS', label: 'Stocks' },
            { id: 'INDICES', label: 'Indices' },
            { id: 'COMMODITIES', label: 'Commodities' },
            { id: 'FOREX', label: 'Forex' },
            { id: 'SOLANA', label: 'Solana' },
            { id: 'MAJORS', label: 'Majors' },
            { id: 'MEMES', label: 'Memes' },
            { id: 'OUTCOME', label: 'Events' }
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                category === c.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="max-h-96 overflow-y-auto thin-scrollbar p-2 space-y-0.5">
          {list.map((m) => {
            const p = prices[m.id] || {};
            const hasChg = p.change24h !== null && p.change24h !== undefined;
            const chg = hasChg ? Number(p.change24h) : null;
            const maxLev = isMainnetDrift && isDriftSupportedMarket(m)
              ? (m.driftMaxLeverage || m.maxLeverage)
              : isMainnetJupiter && m.jupiterSupported
                ? (m.jupiterMaxLeverage || 100)
                : m.maxLeverage;
            const devnetOnly = (isMainnetDrift && !isDriftSupportedMarket(m)) || (isMainnetJupiter && !m.jupiterSupported);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setActiveMarketId(m.id);
                  setActiveView('trade');
                  onClose();
                }}
                className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between hover:bg-white/[0.05] cursor-pointer text-left transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CoinIcon symbol={m.symbol} size="w-7 h-7" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex items-center gap-2">
                      <MarketPairLabel market={m} />
                      <span className="text-[11px] font-medium text-zinc-500">{maxLev}x</span>
                      {m.marketKind === 1 && <span className="text-[10px] text-zinc-400">Bounded [0-1]</span>}
                      {devnetOnly && <span className="text-[10px] text-zinc-600">Devnet</span>}
                    </div>
                    <div className="text-[11px] text-zinc-500 truncate">{m.name}</div>
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-xs font-bold text-zinc-100">{p.price ? `$${formatPrice(p.price)}` : '—'}</div>
                  <div className={`text-[11px] font-semibold ${hasChg ? (chg >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
                    {hasChg ? formatPercent(chg) : '—'} · {formatCompactUsd(p.openInterestUsd)} OI
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
};
