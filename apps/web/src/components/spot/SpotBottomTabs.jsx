import React, { useState } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { formatUsd, truncatePubkey } from '../../lib/format';
import { CoinIcon } from '../ui/BitmaeMark';
import { RefreshCw } from 'lucide-react';

export const SpotBottomTabs = ({
  catalog = [],
  solToken,
  limitOrders = [],
  dcaOrders = [],
  ordersLoading = false,
  cancelingKey = '',
  onCancelLimit,
  onCancelDca,
  onRefresh,
  onSelectHolding,
  activeTab,
  onTabChange,
  fullHeight = false,
  edgeToEdge = false
}) => {
  const { wallet, spotBalances } = useBitmae();
  const [internalTab, setInternalTab] = useState('holdings');
  const tab = activeTab || internalTab;
  const setTab = onTabChange || setInternalTab;

  const holdingsCount = (spotBalances?.tokens?.length || 0) + (spotBalances?.sol > 0 ? 1 : 0);

  const tabs = [
    { id: 'holdings', label: `Holdings (${holdingsCount})` },
    { id: 'limit', label: `Limit Orders (${limitOrders.length})` },
    { id: 'dca', label: `DCA Plans (${dcaOrders.length})` }
  ];

  return (
    <div
      className={`${fullHeight ? 'flex-1' : 'h-[210px] xl:h-[232px] shrink-0'} ${
        edgeToEdge ? 'bg-[#07090d]' : 'bitmae-card rounded-xl'
      } flex flex-col overflow-hidden text-xs select-none`}
    >
      {/* Header Tabs matching BottomTabs h-[36px] */}
      <div className="h-[36px] px-3 flex items-center justify-between gap-2 bg-white/[0.015] shrink-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-2.5 py-1 rounded-lg font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                tab === item.id ? 'bg-white/[0.09] text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3 h-3 ${spotBalances?.loading || ordersLoading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 min-h-0 overflow-auto thin-scrollbar p-2.5 tabular-nums">
        {tab === 'holdings' && (
          <div className="space-y-1.5">
            {!wallet.isConnected ? (
              <div className="h-32 flex items-center justify-center text-zinc-500 text-xs">
                Connect your Solana wallet to view SPL &amp; Token-2022 stock balances.
              </div>
            ) : (
              <>
                <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CoinIcon symbol="SOL" size="w-5 h-5" />
                    <div>
                      <span className="font-bold text-white">SOL</span>
                      <span className="ml-2 text-[10px] text-zinc-500">Native Solana</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-white">{Number(spotBalances.sol || 0).toFixed(4)} SOL</div>
                    <div className="text-[10px] text-zinc-400">
                      {formatUsd(Number(spotBalances.sol || 0) * Number(solToken?.usdPrice || 60))}
                    </div>
                  </div>
                </div>
                {(spotBalances.tokens || []).map((tok) => {
                  const match = catalog.find((c) => c.mint === tok.mint);
                  const px = Number(tok.usdPrice || match?.usdPrice || 0);
                  const logoUrl = tok.logoUrl || match?.logoUrl || '';
                  return (
                    <div key={tok.mint} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <CoinIcon symbol={tok.symbol} size="w-5 h-5" logoUrl={logoUrl} />
                        <div className="min-w-0">
                          <div className="font-bold text-white flex items-center gap-1.5">
                            <span>{tok.symbol}</span>
                            <span className="text-[9px] px-1 py-0.2 rounded bg-white/[0.06] text-zinc-400">
                              {tok.standard}
                            </span>
                            {tok.isVerified === false && (
                              <span className="text-[9px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-300">
                                Unverified
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate">{tok.name}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <div className="font-bold text-white">
                            {tok.amountUi.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                          </div>
                          {px > 0 && <div className="text-[10px] text-zinc-400">{formatUsd(tok.amountUi * px)}</div>}
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectHolding?.(tok)}
                          className="px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[10px] font-bold text-white cursor-pointer"
                        >
                          Trade
                        </button>
                      </div>
                    </div>
                  );
                })}
                {(spotBalances.tokens || []).length === 0 && (
                  <div className="text-center py-4 text-zinc-500 text-[11px]">
                    No SPL or Token-2022 balances found on {wallet.address.slice(0, 6)}...
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'limit' && (
          <div className="space-y-1.5">
            {limitOrders.map((o) => (
              <div key={o.orderKey} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-white">
                    {o.makingAmountUi} {o.inputSymbol} → {o.takingAmountUi} {o.outputSymbol}
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    Status: {o.status} · {truncatePubkey(o.orderKey, 5, 5)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cancelingKey === o.orderKey}
                  onClick={() => onCancelLimit?.(o.orderKey)}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  {cancelingKey === o.orderKey ? '...' : 'Cancel'}
                </button>
              </div>
            ))}
            {limitOrders.length === 0 && (
              <div className="h-32 flex items-center justify-center text-zinc-500 text-xs">
                No active on-chain Spot Limit Orders.
              </div>
            )}
          </div>
        )}

        {tab === 'dca' && (
          <div className="space-y-1.5">
            {dcaOrders.map((o) => (
              <div key={o.orderKey} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-white">
                    {o.inputSymbol} → {o.outputSymbol} (Every {Math.round((o.cycleFrequency || 3600) / 3600)}h)
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    Order {truncatePubkey(o.orderKey, 5, 5)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cancelingKey === o.orderKey}
                  onClick={() => onCancelDca?.(o.orderKey)}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  {cancelingKey === o.orderKey ? '...' : 'Cancel'}
                </button>
              </div>
            ))}
            {dcaOrders.length === 0 && (
              <div className="h-32 flex items-center justify-center text-zinc-500 text-xs">
                No active Recurring DCA schedules.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
