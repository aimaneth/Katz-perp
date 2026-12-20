import React, { useState, useEffect, useMemo } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { formatPairText, formatPrice, formatSignedUsd, formatUsd, truncatePubkey } from '../../lib/format';
import { MarketPairLabel } from '../ui/MarketPairLabel';
import { copyPnlCardImage, downloadPnlCardPng, renderPnlShareCard } from '../../lib/pnlCard';
import { buildFundingCsv, buildPerpTradesCsv, downloadCsvFile } from '../../lib/csvExport';
import { calcPriceFromRoePct, estimateTpslOutcome } from '../../lib/tradingHelpers';
import { Copy, Download, ExternalLink, Image as ImageIcon, Share2, X } from 'lucide-react';

export const BottomTabs = ({ fullHeight = false, edgeToEdge = false }) => {
  const {
    activeMarketId,
    platformConfig,
    livePositions,
    openOrders,
    tradeHistory,
    mainnetFundingHistory,
    executionLog,
    collateral,
    collateralValuation,
    prices,
    closePosition,
    closeAllPositions,
    reversePosition,
    editOrder,
    cancelOrder,
    cancelAllOrders,
    updatePositionTpsl,
    copyPositionBlink,
    wallet,
    pushToast,
    setActiveMarketId,
    openDepositModal,
    mainnetBalances,
    isMainnetDrift,
    isMainnetJupiter,
    refreshMainnetState
  } = useBitmae();

  const [tab, setTab] = useState('positions');
  const [currentMarketOnly, setCurrentMarketOnly] = useState(false);
  const [tpslTarget, setTpslTarget] = useState(null);
  const [tpInput, setTpInput] = useState('');
  const [slInput, setSlInput] = useState('');
  const [editTarget, setEditTarget] = useState(null);
  const [editPriceInput, setEditPriceInput] = useState('');
  const [editSizeInput, setEditSizeInput] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [pnlTarget, setPnlTarget] = useState(null);
  const [pnlDataUrl, setPnlDataUrl] = useState('');
  const [confirmCloseAll, setConfirmCloseAll] = useState(false);
  const [closingAll, setClosingAll] = useState(false);
  const [closeTarget, setCloseTarget] = useState(null);
  const [closePct, setClosePct] = useState(100);
  const [closeMode, setCloseMode] = useState('Market');
  const [closeLimitInput, setCloseLimitInput] = useState('');
  const [closingSubmit, setClosingSubmit] = useState(false);

  useEffect(() => {
    if (!confirmCloseAll) return undefined;
    const t = setTimeout(() => setConfirmCloseAll(false), 4000);
    return () => clearTimeout(t);
  }, [confirmCloseAll]);

  const openCloseModal = (pos, mode = 'Market') => {
    setCloseTarget(pos);
    setClosePct(100);
    const useLimit = mode === 'Limit' && !isMainnetJupiter;
    setCloseMode(useLimit ? 'Limit' : 'Market');
    setCloseLimitInput(String(pos.markPrice || pos.entryPrice || ''));
  };

  const openPnlModal = (pos) => {
    const imgUrl = renderPnlShareCard({
      pair: pos.pair || pos.marketId,
      isLong: pos.isLong,
      leverage: pos.leverage,
      roePct: pos.roePct,
      unrealizedPnl: pos.unrealizedPnl,
      entryPrice: pos.entryPrice,
      markPrice: pos.markPrice,
      sizeUsd: pos.notionalUsd,
      referralCode: wallet?.address || '',
      originHost: typeof window !== 'undefined' ? window.location.host : 'bitmae'
    });
    setPnlTarget(pos);
    setPnlDataUrl(imgUrl);
  };

  const isAdmin = Boolean(platformConfig?.isAdmin);
  const solPx = Number(prices['SOL-PERP']?.price || 0);
  const jitoPx = solPx * 1.08;

  const visiblePositions = useMemo(
    () => (currentMarketOnly ? livePositions.filter((p) => p.marketId === activeMarketId) : livePositions),
    [currentMarketOnly, livePositions, activeMarketId]
  );
  const visibleOrders = useMemo(
    () => (currentMarketOnly ? openOrders.filter((o) => o.marketId === activeMarketId) : openOrders),
    [currentMarketOnly, openOrders, activeMarketId]
  );
  const visibleHistory = useMemo(
    () => (currentMarketOnly ? tradeHistory.filter((tr) => tr.marketId === activeMarketId) : tradeHistory),
    [currentMarketOnly, tradeHistory, activeMarketId]
  );
  const visibleFunding = useMemo(() => {
    const list = Array.isArray(mainnetFundingHistory) ? mainnetFundingHistory : [];
    return currentMarketOnly ? list.filter((fp) => fp.marketId === activeMarketId) : list;
  }, [currentMarketOnly, mainnetFundingHistory, activeMarketId]);

  useEffect(() => {
    if (isMainnetJupiter && tab === 'orders') {
      setTab('positions');
    }
  }, [isMainnetJupiter, tab]);

  useEffect(() => {
    if (!isAdmin && tab === 'onchain') {
      setTab('positions');
    }
  }, [isAdmin, tab]);

  const tabs = isMainnetJupiter
    ? [
        { id: 'positions', label: `Positions (${visiblePositions.length})` },
        { id: 'collateral', label: 'Wallet Balances' },
        { id: 'history', label: 'Trade History' },
        ...(isAdmin ? [{ id: 'onchain', label: `On-Chain Log (${executionLog.length})` }] : [])
      ]
    : [
        { id: 'positions', label: `Positions (${visiblePositions.length})` },
        { id: 'orders', label: `Open Orders (${visibleOrders.length})` },
        { id: 'collateral', label: isMainnetDrift ? 'Cross-Margin Collateral' : 'Collateral' },
        { id: 'history', label: 'Trade History' },
        ...(isMainnetDrift ? [{ id: 'funding', label: 'Funding' }] : []),
        ...(isAdmin ? [{ id: 'onchain', label: `On-Chain Log (${executionLog.length})` }] : [])
      ];

  const canFilterMarket = tab === 'positions' || tab === 'orders' || tab === 'history' || tab === 'funding';
  const showExportHistory = tab === 'history' && visibleHistory.length > 0;
  const showExportFunding = tab === 'funding' && visibleFunding.length > 0;

  return (
    <div
      className={`${fullHeight ? 'flex-1' : 'h-[210px] xl:h-[232px] shrink-0'} ${
        edgeToEdge ? 'bg-[#07090d]' : 'bitmae-card rounded-xl'
      } flex flex-col overflow-hidden text-xs select-none`}
    >
      {/* Header Tabs */}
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

        <div className="flex items-center gap-1.5 shrink-0">
          {canFilterMarket && (
            <button
              type="button"
              onClick={() => setCurrentMarketOnly((v) => !v)}
              className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                currentMarketOnly
                  ? 'bg-white/[0.12] text-white'
                  : 'bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
              }`}
              title="Filter rows to active trading pair"
            >
              Current Pair
            </button>
          )}

          {showExportHistory && (
            <button
              type="button"
              onClick={() => {
                const ok = downloadCsvFile(buildPerpTradesCsv(visibleHistory), 'bitmae-perp-trades.csv');
                if (ok) pushToast('CSV Exported', `Saved ${visibleHistory.length} trade rows.`, 'success');
              }}
              className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>
          )}

          {showExportFunding && (
            <button
              type="button"
              onClick={() => {
                const ok = downloadCsvFile(buildFundingCsv(visibleFunding), 'bitmae-funding.csv');
                if (ok) pushToast('CSV Exported', `Saved ${visibleFunding.length} funding rows.`, 'success');
              }}
              className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>
          )}

          {tab === 'positions' && livePositions.length > 0 && (
            <button
              type="button"
              disabled={closingAll}
              onClick={async () => {
                if (!confirmCloseAll) {
                  setConfirmCloseAll(true);
                  return;
                }
                setConfirmCloseAll(false);
                setClosingAll(true);
                try {
                  await closeAllPositions?.();
                } finally {
                  setClosingAll(false);
                }
              }}
              className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer shrink-0 transition-colors ${
                confirmCloseAll
                  ? 'bg-rose-500 text-white'
                  : 'bg-white/[0.06] hover:bg-rose-500/20 text-zinc-200 hover:text-rose-200'
              }`}
            >
              {closingAll ? 'Closing...' : confirmCloseAll ? `Confirm Close All (${livePositions.length})` : 'Close All'}
            </button>
          )}

          {tab === 'orders' && openOrders.length > 0 && (
            <button
              type="button"
              onClick={cancelAllOrders}
              className="px-2.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-zinc-200 cursor-pointer shrink-0"
            >
              Cancel All
            </button>
          )}
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 min-h-0 overflow-auto thin-scrollbar p-2.5 tabular-nums">
        {tab === 'positions' && (
          visiblePositions.length === 0 ? (
            <div className="h-full flex items-center justify-center text-zinc-500 text-xs">
              {currentMarketOnly && livePositions.length > 0
                ? 'No open positions on current pair.'
                : 'No open positions. Place a Long or Short order to open a position.'}
            </div>
          ) : (
            <>
              {/* Mobile Compact Cards */}
              <div className="md:hidden space-y-2">
                {visiblePositions.map((pos) => (
                  <div
                    key={pos.positionId || `${pos.marketId}-${pos.isLong ? 'L' : 'S'}-m`}
                    className="bitmae-surface rounded-xl p-2.5 space-y-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveMarketId(pos.marketId)}
                        className="font-bold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <MarketPairLabel market={pos.pair || pos.marketId} />
                        <span className={`text-[10px] font-extrabold ${pos.isLong ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pos.isLong ? 'LONG' : 'SHORT'} {Number(pos.leverage || 1).toFixed(1).replace(/\.0$/, '')}x
                        </span>
                      </button>
                      <span className={`font-bold ${pos.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {formatSignedUsd(pos.unrealizedPnl)} ({pos.roePct >= 0 ? '+' : ''}{pos.roePct.toFixed(1)}%)
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 text-[10px] text-zinc-400">
                      <div>
                        <span className="block text-zinc-500">Notional</span>
                        <span className="text-zinc-200 font-semibold">{formatUsd(pos.notionalUsd)}</span>
                      </div>
                      <div>
                        <span className="block text-zinc-500">Entry / Mark</span>
                        <span className="text-zinc-200 font-semibold">${formatPrice(pos.entryPrice)}</span>
                      </div>
                      <div className="text-right">
                        <span className="block text-zinc-500">Liq.</span>
                        <span className="text-zinc-300 font-semibold">{pos.liqPrice > 0 ? `$${formatPrice(pos.liqPrice)}` : '—'}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => openPnlModal(pos)}
                        className="px-2 py-1 rounded bg-white/[0.06] text-zinc-200 font-semibold cursor-pointer"
                      >
                        PnL
                      </button>
                      {!(isMainnetJupiter && pos.positionPubkey) && (
                        <button
                          type="button"
                          onClick={() => {
                            setTpslTarget(pos);
                            setTpInput(pos.tpPrice ? String(pos.tpPrice) : '');
                            setSlInput(pos.slPrice ? String(pos.slPrice) : '');
                          }}
                          className="px-2 py-1 rounded bg-white/[0.06] text-zinc-200 font-semibold cursor-pointer"
                        >
                          TP/SL
                        </button>
                      )}
                      {isMainnetDrift && (
                        <button
                          type="button"
                          onClick={() => closePosition(pos, 0.5)}
                          className="px-2 py-1 rounded bg-white/[0.06] text-zinc-300 font-semibold cursor-pointer"
                        >
                          50%
                        </button>
                      )}
                      {!isMainnetJupiter && (
                        <button
                          type="button"
                          onClick={() => reversePosition(pos)}
                          className="px-2 py-1 rounded bg-white/[0.06] text-zinc-200 font-semibold cursor-pointer"
                        >
                          Reverse
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openCloseModal(pos, 'Market')}
                        className="ml-auto px-2.5 py-1 rounded bg-white/[0.12] text-white font-bold cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="text-zinc-500 font-medium">
                      <th className="py-1.5 px-2">Market</th>
                      <th className="py-1.5 px-2">Size</th>
                      <th className="py-1.5 px-2">Entry</th>
                      <th className="py-1.5 px-2">Mark</th>
                      <th className="py-1.5 px-2">Liq. Price</th>
                      <th className="py-1.5 px-2">Unrealized PnL</th>
                      <th className="py-1.5 px-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {visiblePositions.map((pos) => (
                      <tr key={pos.positionId || `${pos.marketId}-${pos.isLong ? 'L' : 'S'}`} className="hover:bg-white/[0.02]">
                        <td className="py-2 px-2">
                          <button
                            type="button"
                            onClick={() => setActiveMarketId(pos.marketId)}
                            className="font-bold text-white hover:underline cursor-pointer"
                          >
                            <MarketPairLabel market={pos.pair || pos.marketId} />
                          </button>
                          <span className="ml-2 text-zinc-500">{Number(pos.leverage || 1).toFixed(1).replace(/\.0$/, '')}x</span>
                        </td>
                        <td className={`py-2 px-2 font-semibold ${pos.isLong ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pos.isLong ? '+' : '-'}{pos.sizeBase.toFixed(2)} ({formatUsd(pos.notionalUsd)})
                        </td>
                        <td className="py-2 px-2 text-zinc-200">${formatPrice(pos.entryPrice)}</td>
                        <td className="py-2 px-2 text-zinc-200">{pos.markPrice > 0 ? `$${formatPrice(pos.markPrice)}` : '—'}</td>
                        <td className="py-2 px-2 text-zinc-400">{pos.liqPrice > 0 ? `$${formatPrice(pos.liqPrice)}` : '—'}</td>
                        <td className={`py-2 px-2 font-bold ${pos.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {formatSignedUsd(pos.unrealizedPnl)} ({pos.roePct >= 0 ? '+' : ''}{pos.roePct.toFixed(1)}%)
                        </td>
                        <td className="py-2 px-2 text-right space-x-1.5">
                          <button
                            type="button"
                            onClick={() => openPnlModal(pos)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                            title="Generate Monochrome PnL Share Card"
                          >
                            <ImageIcon className="w-3 h-3" />
                            <span>PnL</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => copyPositionBlink(pos)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                            title="Copy 1-click Copy-Trade Solana Blink URL"
                          >
                            <Share2 className="w-3 h-3" />
                            <span>Blink</span>
                          </button>
                          {!(isMainnetJupiter && pos.positionPubkey) && (
                            <button
                              type="button"
                              onClick={() => {
                                setTpslTarget(pos);
                                setTpInput(pos.tpPrice ? String(pos.tpPrice) : '');
                                setSlInput(pos.slPrice ? String(pos.slPrice) : '');
                              }}
                              className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                            >
                              TP/SL
                            </button>
                          )}
                          {isMainnetDrift && (
                            <>
                              <button
                                type="button"
                                onClick={() => closePosition(pos, 0.25)}
                                className="px-1.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer"
                                title="Close 25% of position"
                              >
                                25%
                              </button>
                              <button
                                type="button"
                                onClick={() => closePosition(pos, 0.5)}
                                className="px-1.5 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 cursor-pointer"
                                title="Close 50% of position"
                              >
                                50%
                              </button>
                            </>
                          )}
                          {!isMainnetJupiter && (
                            <button
                              type="button"
                              onClick={() => openCloseModal(pos, 'Limit')}
                              className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                              title="Close partial or full size at custom limit price"
                            >
                              Limit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => closePosition(pos, 1)}
                            className="px-2 py-1 rounded bg-white/[0.1] hover:bg-white/[0.2] text-white font-semibold cursor-pointer"
                          >
                            Close
                          </button>
                          {!isMainnetJupiter && (
                            <button
                              type="button"
                              onClick={() => reversePosition(pos)}
                              className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.14] text-zinc-200 hover:text-white cursor-pointer"
                              title="Close & open opposite side (2x market flip)"
                            >
                              Reverse
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        )}

        {tab === 'orders' && (
          visibleOrders.length === 0 ? (
            <div className="h-full flex items-center justify-center text-zinc-500 text-xs">
              {currentMarketOnly && openOrders.length > 0
                ? 'No resting orders on current pair.'
                : 'No resting orders.'}
            </div>
          ) : (
            <>
              <div className="md:hidden space-y-2">
                {visibleOrders.map((o) => {
                  const detailText = o.isTwap
                    ? `${Number(o.filledSize || 0).toFixed(3)} / ${Number(o.initialSize || o.sizeBase || 0).toFixed(3)} · ${o.executedSlices || 0}/${o.plannedSlices || '?'} slices`
                    : o.isStopOrder
                      ? `Trig $${formatPrice(o.triggerPrice || 0)}${o.price > 0 ? ` → $${formatPrice(o.price)}` : ' (Mkt)'}`
                      : `${Number(o.sizeBase || 0).toFixed(3)} @ $${formatPrice(o.triggerPrice || o.price || 0)} · ${String(o.tif || 'GTC').toUpperCase()}`;
                  const canEdit = isMainnetDrift && o.type === 'LIMIT' && !o.isTwap && !o.isStopOrder;
                  return (
                    <div key={`${o.id}-m`} className="bitmae-surface rounded-xl p-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <MarketPairLabel market={o.pair || o.marketId} />
                          <span className={o.isLong ? 'text-emerald-400' : 'text-rose-400'}>
                            {o.isLong ? 'Bid' : 'Ask'} · {o.type || 'LIMIT'}
                          </span>
                        </div>
                        <div className="text-[10px] text-zinc-400 truncate">
                          {detailText}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditTarget(o);
                              setEditPriceInput(o.price > 0 ? String(o.price) : '');
                              setEditSizeInput(o.sizeBase > 0 ? String(o.sizeBase) : '');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 font-semibold cursor-pointer"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => cancelOrder(o)}
                          className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] text-zinc-200 font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="hidden md:block">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="text-zinc-500 font-medium">
                      <th className="py-1.5 px-2">Market</th>
                      <th className="py-1.5 px-2">Type</th>
                      <th className="py-1.5 px-2">Side</th>
                      <th className="py-1.5 px-2">Size</th>
                      <th className="py-1.5 px-2">Price / Trigger</th>
                      <th className="py-1.5 px-2">TIF / Progress</th>
                      <th className="py-1.5 px-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {visibleOrders.map((o) => {
                      const canEdit = isMainnetDrift && o.type === 'LIMIT' && !o.isTwap && !o.isStopOrder;
                      const pxDisplay = o.isTwap
                        ? 'Market Slices'
                        : o.isStopOrder
                          ? `Trig $${formatPrice(o.triggerPrice || 0)}${o.price > 0 ? ` → $${formatPrice(o.price)}` : ' (Mkt)'}`
                          : `$${formatPrice(o.triggerPrice || o.price || 0)}`;
                      const tifDisplay = o.isTwap
                        ? `TWAP (${o.executedSlices || 0}/${o.plannedSlices || '?'})`
                        : String(o.tif || 'GTC').toUpperCase();
                      return (
                        <tr key={o.id}>
                          <td className="py-2 px-2 font-bold text-white"><MarketPairLabel market={o.pair || o.marketId} /></td>
                          <td className="py-2 px-2 text-zinc-400">{o.type || 'LIMIT'}</td>
                          <td className={`py-2 px-2 font-semibold ${o.isLong ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {o.isLong ? 'Bid' : 'Ask'}
                          </td>
                          <td className="py-2 px-2 text-zinc-200">{Number(o.sizeBase || 0).toFixed(3)}</td>
                          <td className="py-2 px-2 text-zinc-200">{pxDisplay}</td>
                          <td className="py-2 px-2 text-zinc-400">{tifDisplay}</td>
                          <td className="py-2 px-2 text-right space-x-1.5 whitespace-nowrap">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditTarget(o);
                                  setEditPriceInput(o.price > 0 ? String(o.price) : '');
                                  setEditSizeInput(o.sizeBase > 0 ? String(o.sizeBase) : '');
                                }}
                                className="px-2 py-1 rounded bg-white/[0.06] text-zinc-200 hover:text-white cursor-pointer"
                              >
                                Edit
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => cancelOrder(o)}
                              className="px-2 py-1 rounded bg-white/[0.08] text-zinc-200 hover:text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )
        )}

        {tab === 'collateral' && (
          (() => {
            const colRows = [
              { sym: 'USDC', bal: collateral.usdc, spot: mainnetBalances.usdc, unitPx: 1, raw: collateral.usdc, w: '100%', weighted: collateralValuation.usdcUsd },
              { sym: 'SOL', bal: collateral.sol, spot: mainnetBalances.sol, unitPx: solPx, raw: collateral.sol * solPx, w: '85%', weighted: collateralValuation.solWeightedUsd },
              { sym: 'jitoSOL', bal: collateral.jitosol, spot: mainnetBalances.jitosol, unitPx: jitoPx, raw: collateral.jitosol * jitoPx, w: '80%', weighted: collateralValuation.jitosolWeightedUsd }
            ];
            return (
              <div className="space-y-2">
                {/* Mobile Cards */}
                <div className="md:hidden space-y-2">
                  {colRows.map((c) => (
                    <div key={`${c.sym}-m`} className="bitmae-surface rounded-xl p-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-white">{c.sym}</span>
                          {!isMainnetJupiter && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 font-semibold">
                              {c.w}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {isMainnetJupiter ? 'Wallet' : isMainnetDrift ? 'Deposited' : 'Balance'}:{' '}
                          <span className="text-zinc-200 font-semibold">{c.bal.toFixed(isMainnetJupiter || isMainnetDrift ? 4 : 2)}</span>
                          {isMainnetDrift && (
                            <span className="text-zinc-500"> · Spot {c.spot.toFixed(4)}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <div className="font-bold text-zinc-100">{formatUsd(isMainnetJupiter ? c.raw : c.weighted)}</div>
                          <div className="text-[10px] text-zinc-500">{isMainnetJupiter ? 'USD Value' : 'Margin Power'}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => (isMainnetJupiter ? refreshMainnetState() : openDepositModal('deposit'))}
                          className="px-2 py-1.5 rounded-lg bg-white/[0.08] text-zinc-200 font-semibold cursor-pointer"
                        >
                          Manage
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="text-zinc-500 font-medium">
                        <th className="py-1.5 px-2">Asset</th>
                        <th className="py-1.5 px-2">{isMainnetJupiter ? 'Wallet Balance' : isMainnetDrift ? 'Deposited' : 'Balance'}</th>
                        {isMainnetDrift && <th className="py-1.5 px-2">Wallet Spot</th>}
                        <th className="py-1.5 px-2">{isMainnetJupiter ? 'Mark Price' : 'Oracle Value'}</th>
                        {!isMainnetJupiter && <th className="py-1.5 px-2">Risk Weight</th>}
                        <th className="py-1.5 px-2">{isMainnetJupiter ? 'USD Value' : 'Margin Power'}</th>
                        <th className="py-1.5 px-2 text-right">Manage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {colRows.map((c) => (
                        <tr key={c.sym}>
                          <td className="py-2 px-2 font-bold text-white">{c.sym}</td>
                          <td className="py-2 px-2 text-zinc-200">{c.bal.toFixed(isMainnetJupiter || isMainnetDrift ? 4 : 2)}</td>
                          {isMainnetDrift && <td className="py-2 px-2 text-zinc-400">{c.spot.toFixed(4)}</td>}
                          <td className="py-2 px-2 text-zinc-300">
                            {isMainnetJupiter ? (c.unitPx > 0 ? `$${formatPrice(c.unitPx)}` : '—') : formatUsd(c.raw)}
                          </td>
                          {!isMainnetJupiter && <td className="py-2 px-2 text-zinc-400">{c.w}</td>}
                          <td className="py-2 px-2 font-semibold text-zinc-100">
                            {formatUsd(isMainnetJupiter ? c.raw : c.weighted)}
                          </td>
                          <td className="py-2 px-2 text-right">
                            <button
                              type="button"
                              onClick={() => (isMainnetJupiter ? refreshMainnetState() : openDepositModal('deposit'))}
                              className="px-2 py-1 rounded bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 cursor-pointer"
                            >
                              {isMainnetJupiter ? 'Refresh Wallet' : isMainnetDrift ? 'Deposit / Swap' : 'Deposit / Withdraw'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()
        )}

        {tab === 'history' && (
          visibleHistory.length === 0 ? (
            <div className="h-full flex items-center justify-center text-zinc-500 text-xs">
              {currentMarketOnly && tradeHistory.length > 0 ? 'No fills for current pair.' : 'No fills yet.'}
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden space-y-2">
                {visibleHistory.map((tr) => (
                  <div key={`${tr.id}-m`} className="bitmae-surface rounded-xl p-2.5 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-white"><MarketPairLabel market={tr.pair || tr.marketId} /></span>
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold ${tr.isLong ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'}`}>
                          {tr.isLong ? 'LONG' : 'SHORT'}
                        </span>
                      </div>
                      <span className="text-[10px] text-zinc-500 shrink-0">
                        {tr.ts ? new Date(tr.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                      <div>
                        <span className="block text-zinc-500">Exec Price</span>
                        <span className="text-zinc-200 font-semibold">${formatPrice(Number(tr.price || 0))}</span>
                      </div>
                      <div>
                        <span className="block text-zinc-500">Size</span>
                        <span className="text-zinc-200 font-semibold">{Number(tr.sizeBase || 0).toFixed(3)}</span>
                      </div>
                      <div className="text-right">
                        <span className="block text-zinc-500">Fee</span>
                        <span className="text-zinc-300 font-semibold">{formatUsd(Number(tr.feeUsd || 0))}</span>
                      </div>
                    </div>
                    {tr.explorerUrl && (
                      <div className="flex justify-end pt-0.5">
                        <a
                          href={tr.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] text-zinc-300 hover:text-white"
                        >
                          <span>{truncatePubkey(tr.txSig, 4, 4)}</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="text-zinc-500 font-medium">
                      <th className="py-1.5 px-2">Time</th>
                      <th className="py-1.5 px-2">Market</th>
                      <th className="py-1.5 px-2">Side</th>
                      <th className="py-1.5 px-2">Size</th>
                      <th className="py-1.5 px-2">Exec Price</th>
                      <th className="py-1.5 px-2">Fee</th>
                      <th className="py-1.5 px-2">Lane</th>
                      <th className="py-1.5 px-2 text-right">Tx</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {visibleHistory.map((tr) => (
                      <tr key={tr.id} className="hover:bg-white/[0.02]">
                        <td className="py-1.5 px-2 text-zinc-500">
                          {tr.ts ? new Date(tr.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                        </td>
                        <td className="py-1.5 px-2 font-bold text-white"><MarketPairLabel market={tr.pair || tr.marketId} /></td>
                        <td className={`py-1.5 px-2 font-semibold ${tr.isLong ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {tr.isLong ? 'Long' : 'Short'}
                        </td>
                        <td className="py-1.5 px-2 text-zinc-200">{Number(tr.sizeBase || 0).toFixed(3)}</td>
                        <td className="py-1.5 px-2 text-zinc-200">${formatPrice(Number(tr.price || 0))}</td>
                        <td className="py-1.5 px-2 text-zinc-400">{formatUsd(Number(tr.feeUsd || 0))}</td>
                        <td className="py-1.5 px-2 text-zinc-400">{tr.lane || tr.role || 'Mainnet'}</td>
                        <td className="py-1.5 px-2 text-right">
                          {tr.explorerUrl ? (
                            <a
                              href={tr.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                            >
                              <span>{truncatePubkey(tr.txSig, 4, 4)}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-zinc-500">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        )}

        {tab === 'funding' && (
          visibleFunding.length === 0 ? (
            <div className="h-full flex items-center justify-center text-zinc-500 text-xs">
              {currentMarketOnly && mainnetFundingHistory?.length > 0
                ? 'No funding payments for current pair.'
                : 'No funding payments recorded yet.'}
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden space-y-2">
                {visibleFunding.map((fp) => (
                  <div key={`${fp.id}-m`} className="bitmae-surface rounded-xl p-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white"><MarketPairLabel market={fp.pair || fp.marketId} /></span>
                      <span className={`font-bold ${fp.fundingPaymentUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {formatSignedUsd(fp.fundingPaymentUsd)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>
                        Rate {Number.isFinite(fp.marketFundingRate) ? `${(fp.marketFundingRate * 100).toFixed(4)}%` : '—'}
                      </span>
                      <span>
                        {fp.ts ? new Date(fp.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                      </span>
                    </div>
                    {fp.explorerUrl && (
                      <div className="flex justify-end">
                        <a
                          href={fp.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] text-zinc-300 hover:text-white"
                        >
                          <span>{truncatePubkey(fp.txSig, 4, 4)}</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="text-zinc-500 font-medium">
                      <th className="py-1.5 px-2">Time</th>
                      <th className="py-1.5 px-2">Market</th>
                      <th className="py-1.5 px-2">Payment (USD)</th>
                      <th className="py-1.5 px-2">Rate</th>
                      <th className="py-1.5 px-2 text-right">Tx</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {visibleFunding.map((fp) => (
                      <tr key={fp.id} className="hover:bg-white/[0.02]">
                        <td className="py-1.5 px-2 text-zinc-500">
                          {fp.ts ? new Date(fp.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                        </td>
                        <td className="py-1.5 px-2 font-bold text-white"><MarketPairLabel market={fp.pair || fp.marketId} /></td>
                        <td className={`py-1.5 px-2 font-semibold ${fp.fundingPaymentUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {formatSignedUsd(fp.fundingPaymentUsd)}
                        </td>
                        <td className="py-1.5 px-2 text-zinc-400">
                          {Number.isFinite(fp.marketFundingRate) ? `${(fp.marketFundingRate * 100).toFixed(4)}%` : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {fp.explorerUrl ? (
                            <a
                              href={fp.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                            >
                              <span>{truncatePubkey(fp.txSig, 4, 4)}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-zinc-500">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        )}

        {tab === 'onchain' && isAdmin && (
          executionLog.length === 0 ? (
            <div className="h-full flex items-center justify-center text-zinc-500 text-xs">
              {isMainnetJupiter || isMainnetDrift
                ? 'Execute a trade, deposit, or withdrawal to inspect execution history.'
                : 'Execute an order, deposit, or SessionKey authorization to inspect Pinocchio instruction logs.'}
            </div>
          ) : (
            <table className="w-full text-left text-[11px]">
              <thead>
                <tr className="text-zinc-500 font-medium">
                  <th className="py-1.5 px-2">Instruction</th>
                  <th className="py-1.5 px-2">Target</th>
                  <th className="py-1.5 px-2">Lane</th>
                  <th className="py-1.5 px-2">Mode</th>
                  <th className="py-1.5 px-2">Compute</th>
                  <th className="py-1.5 px-2">RTT</th>
                  <th className="py-1.5 px-2">Slot</th>
                  <th className="py-1.5 px-2 text-right">Signature</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {executionLog.map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02]">
                    <td className="py-1.5 px-2 font-bold text-zinc-100">{log.instruction}</td>
                    <td className="py-1.5 px-2 text-zinc-300">{log.market} · {log.side}</td>
                    <td className="py-1.5 px-2 text-zinc-400">{log.lane}</td>
                    <td className={`py-1.5 px-2 font-medium ${log.mode?.startsWith('Confirmed') || log.mode?.startsWith('Gasless') || log.mode?.startsWith('0-Gas') ? 'text-emerald-400' : 'text-zinc-400'}`}>
                      {log.mode || (isMainnetJupiter || isMainnetDrift ? 'Mainnet Execution' : 'Local Pinocchio Dry-Run')}
                    </td>
                    <td className="py-1.5 px-2 text-zinc-200">
                      {log.cu > 0 ? `${log.cu.toLocaleString()} CU (${log.bytes}B)` : `${log.bytes}B v0 tx`}
                    </td>
                    <td className="py-1.5 px-2 text-zinc-300">{log.latencyMs}ms</td>
                    <td className="py-1.5 px-2 text-zinc-400">{log.slot.toLocaleString()}</td>
                    <td className="py-1.5 px-2 text-right">
                      {log.mode?.startsWith('Confirmed') && log.explorerUrl ? (
                        <a
                          href={log.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                        >
                          <span>{truncatePubkey(log.signature, 6, 4)}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span
                          title="Local SHA-256 instruction digest (set deployed Program ID in Settings to broadcast live Devnet txs)"
                          className="text-zinc-500"
                        >
                          {truncatePubkey(log.signature, 6, 4)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </div>

      {/* Edit Limit Order Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => !savingEdit && setEditTarget(null)}>
          <div className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bitmae-panel rounded-t-2xl sm:rounded-2xl p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="font-bold text-white text-sm">Edit Limit · {formatPairText(editTarget.pair || editTarget.marketId)}</span>
              <button type="button" disabled={savingEdit} onClick={() => setEditTarget(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-zinc-400">
              Cancels &amp; replaces this resting order with Post-Only (ALO) protection.
            </p>
            <div className="space-y-2">
              <div className="space-y-1">
                <label className="text-[10px] text-zinc-400">New Limit Price ($)</label>
                <input
                  type="number"
                  step="any"
                  value={editPriceInput}
                  onChange={(e) => setEditPriceInput(e.target.value)}
                  placeholder="Limit Price ($)"
                  className="w-full bitmae-input px-3 py-2 rounded-lg text-white text-xs tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] text-zinc-400">Size (Base Units)</label>
                <input
                  type="number"
                  step="any"
                  value={editSizeInput}
                  onChange={(e) => setEditSizeInput(e.target.value)}
                  placeholder="Keep remaining size"
                  className="w-full bitmae-input px-3 py-2 rounded-lg text-white text-xs tabular-nums"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={savingEdit || !(Number(editPriceInput) > 0)}
              onClick={async () => {
                setSavingEdit(true);
                try {
                  const ok = await editOrder({
                    order: editTarget,
                    price: Number(editPriceInput),
                    sizeBase: Number(editSizeInput) > 0 ? Number(editSizeInput) : null
                  });
                  if (ok) setEditTarget(null);
                } finally {
                  setSavingEdit(false);
                }
              }}
              className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              {savingEdit ? 'Updating Order...' : 'Save Order Edit'}
            </button>
          </div>
        </div>
      )}

      {/* TP/SL Editor Modal */}
      {tpslTarget && (() => {
        const entryPx = Number(tpslTarget.entryPrice || 0);
        const markPx = Number(tpslTarget.markPrice || 0);
        const levNum = Math.max(1, Number(tpslTarget.leverage || 1));
        const szBase = Number(tpslTarget.sizeBase || tpslTarget.size || 0);
        const tpOut = estimateTpslOutcome({
          entryPrice: entryPx,
          targetPrice: Number(tpInput || 0),
          sizeBase: szBase,
          leverage: levNum,
          isLong: Boolean(tpslTarget.isLong)
        });
        const slOut = estimateTpslOutcome({
          entryPrice: entryPx,
          targetPrice: Number(slInput || 0),
          sizeBase: szBase,
          leverage: levNum,
          isLong: Boolean(tpslTarget.isLong)
        });
        return (
          <div className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setTpslTarget(null)}>
            <div className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bitmae-panel rounded-t-2xl sm:rounded-2xl p-4 space-y-3 tabular-nums" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-bold text-white text-sm flex items-center gap-1.5">
                    <span>Set TP / SL · {formatPairText(tpslTarget.pair || tpslTarget.marketId)}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold ${tpslTarget.isLong ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'}`}>
                      {tpslTarget.isLong ? 'LONG' : 'SHORT'} {levNum.toFixed(1).replace(/\.0$/, '')}x
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    Entry ${formatPrice(entryPx)} · Mark {markPx > 0 ? `$${formatPrice(markPx)}` : '—'}
                  </div>
                </div>
                <button type="button" onClick={() => setTpslTarget(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3">
                <div className="bitmae-surface rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-semibold text-zinc-300">Take Profit</span>
                    <div className="flex items-center gap-1">
                      {[25, 50, 100].map((roe) => (
                        <button
                          key={roe}
                          type="button"
                          onClick={() => {
                            const px = calcPriceFromRoePct({
                              entryPrice: entryPx,
                              roePct: roe,
                              leverage: levNum,
                              isLong: Boolean(tpslTarget.isLong)
                            });
                            if (px > 0) setTpInput(String(px));
                          }}
                          className="px-1.5 py-0.5 rounded bg-white/[0.06] hover:bg-emerald-500/20 text-[10px] font-bold text-emerald-400 cursor-pointer"
                        >
                          +{roe}%
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={tpInput}
                    onChange={(e) => setTpInput(e.target.value)}
                    placeholder="Take Profit Price ($)"
                    className="w-full bitmae-input px-3 py-2 rounded-lg text-white text-xs tabular-nums"
                  />
                  {tpOut && (
                    <div className="flex items-center justify-between text-[10px] px-0.5">
                      <span className="text-zinc-500">Est. Profit</span>
                      <span className={tpOut.pnlUsd >= 0 && tpOut.roePct >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {formatSignedUsd(tpOut.pnlUsd)} ({tpOut.roePct >= 0 ? '+' : ''}{tpOut.roePct.toFixed(1)}% ROE)
                      </span>
                    </div>
                  )}
                </div>

                <div className="bitmae-surface rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-semibold text-zinc-300">Stop Loss</span>
                    <div className="flex items-center gap-1">
                      {[-10, -25, -50].map((roe) => (
                        <button
                          key={roe}
                          type="button"
                          onClick={() => {
                            const px = calcPriceFromRoePct({
                              entryPrice: entryPx,
                              roePct: roe,
                              leverage: levNum,
                              isLong: Boolean(tpslTarget.isLong)
                            });
                            if (px > 0) setSlInput(String(px));
                          }}
                          className="px-1.5 py-0.5 rounded bg-white/[0.06] hover:bg-rose-500/20 text-[10px] font-bold text-rose-400 cursor-pointer"
                        >
                          {roe}%
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={slInput}
                    onChange={(e) => setSlInput(e.target.value)}
                    placeholder="Stop Loss Price ($)"
                    className="w-full bitmae-input px-3 py-2 rounded-lg text-white text-xs tabular-nums"
                  />
                  {slOut && (
                    <div className="flex items-center justify-between text-[10px] px-0.5">
                      <span className="text-zinc-500">Est. Loss</span>
                      <span className={slOut.roePct >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                        {formatSignedUsd(slOut.pnlUsd)} ({slOut.roePct >= 0 ? '+' : ''}{slOut.roePct.toFixed(1)}% ROE)
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  updatePositionTpsl(tpslTarget.marketId, tpInput, slInput);
                  setTpslTarget(null);
                }}
                className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs cursor-pointer"
              >
                Confirm TP / SL
              </button>
            </div>
          </div>
        );
      })()}

      {/* PnL Share Card Modal */}
      {pnlTarget && pnlDataUrl && (
        <div className="fixed inset-0 z-[105] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setPnlTarget(null)}>
          <div className="w-full max-w-xl max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="font-bold text-white text-sm">Share PnL Card · {formatPairText(pnlTarget.pair || pnlTarget.marketId)}</span>
              <button type="button" onClick={() => setPnlTarget(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={pnlDataUrl}
              alt={`${formatPairText(pnlTarget.pair || pnlTarget.marketId)} PnL Share Card`}
              className="w-full rounded-xl border border-white/[0.08]"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadPnlCardPng(pnlDataUrl, `bitmae-${(pnlTarget.pair || 'perp').toLowerCase()}-pnl.png`);
                  pushToast('PnL Card Downloaded', `${formatPairText(pnlTarget.pair || pnlTarget.marketId)} PNG saved`, 'success');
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
              <button
                type="button"
                onClick={() => copyPositionBlink(pnlTarget)}
                className="py-2.5 px-3 rounded-xl bitmae-surface text-zinc-100 hover:text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Copy Blink</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Partial / Limit Close Modal */}
      {closeTarget && (
        <div
          className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCloseTarget(null)}
        >
          <div
            className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bitmae-panel rounded-t-2xl sm:rounded-2xl p-4 space-y-3 text-xs tabular-nums"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-white text-sm">
                Close {formatPairText(closeTarget.pair || closeTarget.marketId)}
              </span>
              <button type="button" onClick={() => setCloseTarget(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isMainnetJupiter && (
              <div className="grid grid-cols-2 p-0.5 rounded-xl bg-[#0e1017] font-bold">
                {['Market', 'Limit'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCloseMode(m)}
                    className={`py-1.5 rounded-lg cursor-pointer transition-colors ${
                      closeMode === m ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {m} Close
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Close Amount</span>
                <span className="text-white font-bold">
                  {closePct}% ({((Number(closeTarget.sizeBase || closeTarget.size || 0) * closePct) / 100).toFixed(3)})
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setClosePct(pct)}
                    className={`py-1.5 rounded-lg font-bold cursor-pointer ${
                      closePct === pct ? 'bg-zinc-100 text-zinc-950' : 'bitmae-surface text-zinc-300 hover:text-white'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            {closeMode === 'Limit' && !isMainnetJupiter && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between bitmae-input px-3 py-2 rounded-xl">
                  <span className="text-zinc-400 shrink-0">Limit Price</span>
                  <input
                    type="number"
                    step="any"
                    value={closeLimitInput}
                    onChange={(e) => setCloseLimitInput(e.target.value)}
                    className="bg-transparent text-white font-bold text-right w-full px-2 focus:outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setCloseLimitInput(String(closeTarget.markPrice || closeTarget.entryPrice || ''))}
                    className="text-zinc-300 hover:text-white font-semibold cursor-pointer shrink-0"
                  >
                    Mark
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                  {[-0.5, 0.5, 1.5].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => {
                        const base = Number(closeTarget.markPrice || closeTarget.entryPrice || 0);
                        if (base > 0) setCloseLimitInput((base * (1 + pct / 100)).toPrecision(6));
                      }}
                      className="py-1 rounded-lg bitmae-surface text-zinc-300 hover:text-white font-semibold cursor-pointer"
                    >
                      {pct > 0 ? `+${pct}%` : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(() => {
              const targetPx =
                closeMode === 'Limit' && Number(closeLimitInput) > 0
                  ? Number(closeLimitInput)
                  : Number(closeTarget.markPrice || closeTarget.entryPrice || 0);
              const entryPx = Number(closeTarget.entryPrice || 0);
              const sz = (Number(closeTarget.sizeBase || closeTarget.size || 0) * closePct) / 100;
              const estPnl =
                targetPx > 0 && entryPx > 0
                  ? (closeTarget.isLong ? targetPx - entryPx : entryPx - targetPx) * sz
                  : Number(closeTarget.unrealizedPnl || 0) * (closePct / 100);
              return (
                <div className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between text-[11px]">
                  <span className="text-zinc-400">Est. Realized PnL</span>
                  <span className={`font-extrabold ${estPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatSignedUsd(estPnl)}
                  </span>
                </div>
              );
            })()}

            <button
              type="button"
              disabled={closingSubmit || (closeMode === 'Limit' && !(Number(closeLimitInput) > 0))}
              onClick={async () => {
                setClosingSubmit(true);
                try {
                  const ok = await closePosition(
                    closeTarget,
                    closePct / 100,
                    closeMode === 'Limit' ? { limitPrice: Number(closeLimitInput) } : {}
                  );
                  if (ok) setCloseTarget(null);
                } finally {
                  setClosingSubmit(false);
                }
              }}
              className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer disabled:opacity-50"
            >
              {closingSubmit
                ? 'Submitting...'
                : closeMode === 'Limit'
                  ? `Place ${closePct}% Limit Close`
                  : `Close ${closePct}% at Market`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
