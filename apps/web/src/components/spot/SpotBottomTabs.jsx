import React, { useState } from 'react';
import { getSolscanTxUrl } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { formatPrice, formatSignedUsd, formatUsd, truncatePubkey } from '../../lib/format';
import { copyPnlCardImage, downloadPnlCardPng, renderPnlShareCard } from '../../lib/pnlCard';
import { buildSpotSwapsCsv, downloadCsvFile } from '../../lib/csvExport';
import { describeSpotDcaOrder, describeSpotLimitOrder } from '../../lib/tradingHelpers';
import { SOL_MINT } from '../../lib/spotHistory';
import { CoinIcon } from '../ui/BitmaeMark';
import { Copy, Download, ExternalLink, Image as ImageIcon, RefreshCw, X } from 'lucide-react';

export const SpotBottomTabs = ({
  catalog = [],
  solToken,
  limitOrders = [],
  dcaOrders = [],
  spotSwaps = [],
  costBasisByMint = {},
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
  const { cluster, pushToast, wallet, spotBalances } = useBitmae();
  const [internalTab, setInternalTab] = useState('holdings');
  const [pnlTarget, setPnlTarget] = useState(null);
  const [pnlDataUrl, setPnlDataUrl] = useState('');
  const tab = activeTab || internalTab;
  const setTab = onTabChange || setInternalTab;

  const holdingsCount = (spotBalances?.tokens?.length || 0) + (spotBalances?.sol > 0 ? 1 : 0);

  const tabs = [
    { id: 'holdings', label: `Holdings (${holdingsCount})` },
    { id: 'limit', label: `Limit Orders (${limitOrders.length})` },
    { id: 'dca', label: `DCA Plans (${dcaOrders.length})` },
    { id: 'swaps', label: `Swap History (${spotSwaps.length})` }
  ];

  const openSpotPnlCard = ({ symbol, avgEntry, curPrice, qty, uPnl, roePct }) => {
    const imgUrl = renderPnlShareCard({
      pair: `${symbol}/USDC`,
      isSpot: true,
      isLong: true,
      leverage: 1,
      roePct,
      unrealizedPnl: uPnl,
      entryPrice: avgEntry,
      markPrice: curPrice,
      sizeUsd: qty * curPrice,
      referralCode: wallet?.address || '',
      originHost: typeof window !== 'undefined' ? window.location.host : 'bitmae.xyz'
    });
    setPnlTarget({ symbol });
    setPnlDataUrl(imgUrl);
  };

  const renderBasisPnl = (mint, symbol, qty, curPrice) => {
    const cb = costBasisByMint?.[mint];
    const avgEntry = Number(cb?.avgEntryUsd || 0);
    if (!(avgEntry > 0) || !(curPrice > 0) || !(qty > 0)) return null;
    const uPnl = (curPrice - avgEntry) * qty;
    const roePct = ((curPrice - avgEntry) / avgEntry) * 100;
    return { avgEntry, uPnl, roePct };
  };

  const solQty = Number(spotBalances?.sol || 0);
  const solPx = Number(solToken?.usdPrice || 0);
  const solBasis = renderBasisPnl(SOL_MINT, 'SOL', solQty, solPx);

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

        <div className="flex items-center gap-2 shrink-0">
          {tab === 'swaps' && spotSwaps.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const ok = downloadCsvFile(buildSpotSwapsCsv(spotSwaps), 'bitmae-spot-swaps.csv');
                if (ok) pushToast('CSV Exported', `Saved ${spotSwaps.length} swap rows.`, 'success');
              }}
              className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
              title="Export swap history as CSV"
            >
              <Download className="w-3 h-3" />
              <span>CSV</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${spotBalances?.loading || ordersLoading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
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
                <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CoinIcon symbol="SOL" size="w-5 h-5" />
                    <div className="min-w-0">
                      <div>
                        <span className="font-bold text-white">SOL</span>
                        <span className="ml-2 text-[10px] text-zinc-500">Native Solana</span>
                      </div>
                      {solBasis && (
                        <div className="text-[10px] text-zinc-400">
                          Avg ${formatPrice(solBasis.avgEntry)} ·{' '}
                          <span className={solBasis.uPnl >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                            {formatSignedUsd(solBasis.uPnl)} ({solBasis.roePct >= 0 ? '+' : ''}{solBasis.roePct.toFixed(1)}%)
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <div className="font-bold text-white">{solQty.toFixed(4)} SOL</div>
                      <div className="text-[10px] text-zinc-400">
                        {formatUsd(solQty * Number(solToken?.usdPrice || 60))}
                      </div>
                    </div>
                    {solBasis && (
                      <button
                        type="button"
                        onClick={() =>
                          openSpotPnlCard({
                            symbol: 'SOL',
                            avgEntry: solBasis.avgEntry,
                            curPrice: solPx,
                            qty: solQty,
                            uPnl: solBasis.uPnl,
                            roePct: solBasis.roePct
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                        title="Share Spot PnL Card"
                      >
                        <ImageIcon className="w-3 h-3" />
                        <span>PnL</span>
                      </button>
                    )}
                  </div>
                </div>

                {(spotBalances.tokens || []).map((tok) => {
                  const match = catalog.find((c) => c.mint === tok.mint);
                  const px = Number(tok.usdPrice || match?.usdPrice || 0);
                  const logoUrl = tok.logoUrl || match?.logoUrl || '';
                  const basis = renderBasisPnl(tok.mint, tok.symbol, tok.amountUi, px);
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
                          {basis ? (
                            <div className="text-[10px] text-zinc-400 truncate">
                              Avg ${formatPrice(basis.avgEntry)} ·{' '}
                              <span className={basis.uPnl >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                                {formatSignedUsd(basis.uPnl)} ({basis.roePct >= 0 ? '+' : ''}{basis.roePct.toFixed(1)}%)
                              </span>
                            </div>
                          ) : (
                            <div className="text-[10px] text-zinc-500 truncate">{tok.name}</div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <div className="font-bold text-white">
                            {tok.amountUi.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                          </div>
                          {px > 0 && <div className="text-[10px] text-zinc-400">{formatUsd(tok.amountUi * px)}</div>}
                        </div>
                        {basis && (
                          <button
                            type="button"
                            onClick={() =>
                              openSpotPnlCard({
                                symbol: tok.symbol,
                                avgEntry: basis.avgEntry,
                                curPrice: px,
                                qty: tok.amountUi,
                                uPnl: basis.uPnl,
                                roePct: basis.roePct
                              })
                            }
                            className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                            title="Share Spot PnL Card"
                          >
                            <ImageIcon className="w-3 h-3" />
                            <span>PnL</span>
                          </button>
                        )}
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
            {limitOrders.map((o) => {
              const desc = describeSpotLimitOrder(o, catalog);
              const expMs = o.expiredAt
                ? Number(o.expiredAt) > 1e12 ? Number(o.expiredAt) : Number(o.expiredAt) * 1000
                : 0;
              return (
                <div key={o.orderKey} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold leading-none ${
                          desc.side === 'BUY'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {desc.side}
                      </span>
                      <span className="truncate">
                        {o.makingAmountUi} {o.inputSymbol} → {o.takingAmountUi} {o.outputSymbol}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[9px] font-semibold text-zinc-300">
                        {o.status || 'Open'}
                      </span>
                    </div>
                    <div className="text-[10px] text-zinc-400 flex items-center gap-1.5 flex-wrap">
                      {desc.targetPriceUsd > 0 && (
                        <span>
                          Target <strong className="text-zinc-200">${formatPrice(desc.targetPriceUsd)}</strong>
                          {desc.distancePct !== null && (
                            <span className={`ml-1 font-semibold ${desc.distancePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              ({desc.distancePct >= 0 ? '+' : ''}{desc.distancePct.toFixed(1)}% vs mkt)
                            </span>
                          )}
                        </span>
                      )}
                      {desc.notionalUsd > 0 && <span>· Value {formatUsd(desc.notionalUsd)}</span>}
                      {desc.filledPct > 0 && <span>· Filled {desc.filledPct.toFixed(0)}%</span>}
                      {expMs > 0 && (
                        <span className="text-zinc-500">
                          · Exp {new Date(expMs).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={cancelingKey === o.orderKey}
                    onClick={() => onCancelLimit?.(o.orderKey)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-bold text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {cancelingKey === o.orderKey ? '...' : 'Cancel'}
                  </button>
                </div>
              );
            })}
            {limitOrders.length === 0 && (
              <div className="h-32 flex items-center justify-center text-zinc-500 text-xs">
                No active Spot Limit Orders.
              </div>
            )}
          </div>
        )}

        {tab === 'dca' && (
          <div className="space-y-1.5">
            {dcaOrders.map((o) => {
              const desc = describeSpotDcaOrder(o, catalog);
              return (
                <div key={o.orderKey} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                      <span>{o.inputSymbol} → {o.outputSymbol}</span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[9px] font-semibold text-zinc-300">
                        Every {desc.frequencyLabel}
                      </span>
                      {desc.perCycleUi > 0 && (
                        <span className="text-[10px] font-medium text-zinc-400">
                          {desc.perCycleUi.toLocaleString('en-US', { maximumFractionDigits: 4 })} {o.inputSymbol}/cycle
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 max-w-[160px] h-1 rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                          style={{ width: `${desc.progressPct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-zinc-400 whitespace-nowrap">
                        {desc.usedUi.toLocaleString('en-US', { maximumFractionDigits: 4 })} /{' '}
                        {desc.depositedUi.toLocaleString('en-US', { maximumFractionDigits: 4 })} {o.inputSymbol}{' '}
                        ({desc.progressPct.toFixed(0)}%)
                      </span>
                      {desc.outReceivedUi > 0 && (
                        <span className="text-[10px] text-emerald-400 font-semibold whitespace-nowrap">
                          · Got {desc.outReceivedUi.toLocaleString('en-US', { maximumFractionDigits: 4 })} {o.outputSymbol}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={cancelingKey === o.orderKey}
                    onClick={() => onCancelDca?.(o.orderKey)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-bold text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {cancelingKey === o.orderKey ? '...' : 'Cancel'}
                  </button>
                </div>
              );
            })}
            {dcaOrders.length === 0 && (
              <div className="h-32 flex items-center justify-center text-zinc-500 text-xs">
                No active Recurring DCA schedules.
              </div>
            )}
          </div>
        )}

        {tab === 'swaps' && (
          <div className="space-y-1.5">
            {spotSwaps.map((s) => (
              <div key={s.txSignature} className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold leading-none ${
                        s.side === 'BUY'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {s.side || 'SWAP'}
                    </span>
                    <span className="truncate">
                      {s.inputAmountUi > 0 ? `${s.inputAmountUi.toFixed(s.inputSymbol === 'USDC' ? 2 : 4)} ` : ''}
                      {s.inputSymbol} →{' '}
                      {s.outputAmountUi > 0 ? `${s.outputAmountUi.toFixed(4)} ` : ''}
                      {s.outputSymbol}
                    </span>
                    {s.verified && (
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[9px] font-semibold text-zinc-300">
                        Verified
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    {new Date(Number(s.ts || Date.now())).toLocaleString()} · Fee {Number(s.feeBps || 0)} bps
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right">
                    <div className="font-bold text-white">{formatUsd(s.notionalUsd)}</div>
                    <div className="text-[10px] text-zinc-500">{truncatePubkey(s.txSignature, 4, 4)}</div>
                  </div>
                  <a
                    href={getSolscanTxUrl(s.txSignature, cluster)}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 hover:text-white"
                    title="View on Solscan"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ))}
            {spotSwaps.length === 0 && (
              <div className="h-32 flex items-center justify-center text-zinc-500 text-xs">
                No verified spot swaps recorded for this wallet yet.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Spot PnL Share Card Modal */}
      {pnlTarget && pnlDataUrl && (
        <div
          className="fixed inset-0 z-[105] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPnlTarget(null)}
        >
          <div
            className="w-full max-w-xl max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-white text-sm">Spot PnL Share Card · {pnlTarget.symbol}/USDC</span>
              <button type="button" onClick={() => setPnlTarget(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={pnlDataUrl}
              alt={`${pnlTarget.symbol} Spot PnL Card`}
              className="w-full rounded-xl border border-white/[0.08]"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadPnlCardPng(pnlDataUrl, `bitmae-spot-${String(pnlTarget.symbol || 'token').toLowerCase()}-pnl.png`);
                  pushToast('Spot PnL Card Downloaded', `${pnlTarget.symbol}/USDC PNG saved`, 'success');
                }}
                className="flex-1 py-2.5 px-3 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PNG</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyPnlCardImage(pnlDataUrl);
                  pushToast(
                    ok ? 'Image Copied to Clipboard' : 'Clipboard Copy Unavailable',
                    ok ? 'Paste straight into X, Telegram, or Discord' : 'Use Download PNG instead',
                    ok ? 'success' : 'info'
                  );
                }}
                className="py-2.5 px-3 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Image</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
