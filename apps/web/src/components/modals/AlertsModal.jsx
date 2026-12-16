import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBitmae } from '../../context/BitmaeContext';
import { formatPairText, formatPrice } from '../../lib/format';
import { playAlertChime, requestNotificationPermission } from '../../lib/soundAlerts';
import { Bell, BellRing, Trash2, Volume2, VolumeX, X } from 'lucide-react';

function formatDraftTarget(px) {
  const n = Number(px || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 0.0001) return n.toFixed(8);
  if (n < 0.01) return n.toFixed(6);
  if (n < 1) return n.toFixed(5);
  if (n < 10) return n.toFixed(4);
  return n.toFixed(2);
}

export const AlertsModal = ({ isOpen, onClose }) => {
  const {
    alertsModalContext,
    activeMarket,
    prices,
    priceAlerts,
    addPriceAlert,
    removePriceAlert,
    clearTriggeredAlerts,
    soundEnabled,
    toggleSound,
    setActiveMarketId,
    setActiveView,
    openSpotMarket
  } = useBitmae();

  const ctx = alertsModalContext?.assetId
    ? alertsModalContext
    : {
        kind: 'perp',
        assetId: activeMarket?.id || 'SOL-PERP',
        symbol: activeMarket?.symbol || 'SOL',
        pair: activeMarket ? formatPairText(activeMarket) : 'SOL/USDC',
        currentPrice: Number(prices[activeMarket?.id]?.price || 0)
      };

  const currentPrice =
    ctx.kind === 'perp'
      ? Number(prices[ctx.assetId]?.price || ctx.currentPrice || 0)
      : Number(ctx.currentPrice || 0);

  const [targetInput, setTargetInput] = useState('');
  const [direction, setDirection] = useState('above');
  const [notifPermission, setNotifPermission] = useState(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  useEffect(() => {
    if (!isOpen) return;
    if (currentPrice > 0) {
      setTargetInput(formatDraftTarget(currentPrice * 1.02));
      setDirection('above');
    } else {
      setTargetInput('');
      setDirection('above');
    }
    if (typeof Notification !== 'undefined') {
      setNotifPermission(Notification.permission);
    }
  }, [isOpen, ctx.assetId]);

  if (!isOpen || typeof document === 'undefined') return null;

  const activeAlerts = (priceAlerts || []).filter((a) => a.active);
  const triggeredAlerts = (priceAlerts || []).filter((a) => !a.active);

  const handleSubmit = (e) => {
    e.preventDefault();
    const created = addPriceAlert({
      kind: ctx.kind,
      assetId: ctx.assetId,
      symbol: ctx.symbol,
      pair: ctx.pair,
      targetPrice: Number(targetInput),
      currentPrice,
      direction
    });
    if (created && currentPrice > 0) {
      setTargetInput(formatDraftTarget(currentPrice * 1.02));
    }
  };

  const applyPctPreset = (pct) => {
    if (!(currentPrice > 0)) return;
    const next = currentPrice * (1 + pct / 100);
    setTargetInput(formatDraftTarget(next));
    setDirection(pct >= 0 ? 'above' : 'below');
  };

  const handleEnableBrowserNotif = async () => {
    const res = await requestNotificationPermission();
    setNotifPermission(res);
  };

  const jumpToAlertMarket = (a) => {
    if (a.kind === 'spot') {
      openSpotMarket(a.assetId);
    } else {
      setActiveMarketId(a.assetId);
      setActiveView('trade');
    }
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-zinc-200" />
            <span className="text-sm font-extrabold text-white">Price Alerts &amp; Fill Chimes</span>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sound & Notification Controls */}
        <div className="bitmae-surface rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleSound}
            className="inline-flex items-center gap-2 font-semibold text-zinc-200 hover:text-white cursor-pointer"
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <VolumeX className="w-4 h-4 text-zinc-500" />
            )}
            <span>Order &amp; Alert Chimes: {soundEnabled ? 'On' : 'Muted'}</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => playAlertChime()}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-zinc-200 cursor-pointer"
            >
              Test Sound
            </button>
            {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={handleEnableBrowserNotif}
                className="px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[10px] font-bold text-zinc-100 cursor-pointer"
              >
                Enable Push
              </button>
            )}
          </div>
        </div>

        {/* Create Alert Form */}
        <form onSubmit={handleSubmit} className="bitmae-surface rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-bold text-white flex items-center gap-1.5">
                <span>{ctx.pair}</span>
                <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[9px] font-bold uppercase text-zinc-300">
                  {ctx.kind}
                </span>
              </div>
              <div className="text-[11px] text-zinc-400 tabular-nums">
                Live Price: {currentPrice > 0 ? `$${formatPrice(currentPrice)}` : '—'}
              </div>
            </div>
            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#0b0d12] text-[11px] font-bold">
              {[
                { id: 'above', label: '≥ Above' },
                { id: 'below', label: '≤ Below' }
              ].map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDirection(d.id)}
                  className={`px-2 py-1 rounded-md cursor-pointer ${
                    direction === d.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {[-5, -2, 2, 5].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => applyPctPreset(pct)}
                disabled={!(currentPrice > 0)}
                className="py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-[10px] font-bold text-zinc-300 cursor-pointer"
              >
                {pct > 0 ? `+${pct}%` : `${pct}%`}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="number"
              step="any"
              min="0"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              placeholder="Target price ($)"
              className="flex-1 bitmae-input px-3 py-2 rounded-xl text-white font-bold tabular-nums"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer shrink-0"
            >
              Set Alert
            </button>
          </div>
        </form>

        {/* Active Alerts */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-zinc-400 font-semibold">
            <span>Active Alerts ({activeAlerts.length})</span>
          </div>
          {activeAlerts.length === 0 ? (
            <div className="bitmae-surface rounded-xl py-4 px-3 text-center text-[11px] text-zinc-500">
              No active price alerts. Set a target above or click the bell icon on any market bar.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-44 overflow-y-auto thin-scrollbar">
              {activeAlerts.map((a) => (
                <div
                  key={a.id}
                  className="bitmae-surface rounded-xl px-3 py-2 flex items-center justify-between gap-2 tabular-nums"
                >
                  <button
                    type="button"
                    onClick={() => jumpToAlertMarket(a)}
                    className="flex items-center gap-2 text-left cursor-pointer min-w-0 flex-1"
                  >
                    <Bell className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                    <span className="font-bold text-white truncate">{a.pair}</span>
                    <span className="text-[10px] uppercase text-zinc-500">{a.kind}</span>
                    <span className="font-semibold text-zinc-200 ml-auto">
                      {a.direction === 'below' ? '≤' : '≥'} ${formatPrice(a.targetPrice)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removePriceAlert(a.id)}
                    className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer shrink-0"
                    title="Delete alert"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Triggered Alerts */}
        {triggeredAlerts.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-[11px] text-zinc-500 font-semibold">
              <span>Recently Triggered ({triggeredAlerts.length})</span>
              <button
                type="button"
                onClick={clearTriggeredAlerts}
                className="text-zinc-400 hover:text-white cursor-pointer text-[10px]"
              >
                Clear
              </button>
            </div>
            <div className="space-y-1 max-h-28 overflow-y-auto thin-scrollbar opacity-75">
              {triggeredAlerts.map((a) => (
                <div
                  key={a.id}
                  className="bitmae-surface rounded-lg px-3 py-1.5 flex items-center justify-between text-[11px] tabular-nums"
                >
                  <span className="text-zinc-300 font-semibold">{a.pair}</span>
                  <span className="text-zinc-400">
                    Hit {a.direction === 'below' ? '≤' : '≥'} ${formatPrice(a.targetPrice)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
