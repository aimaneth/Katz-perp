import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { resolveSwapToken } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { formatUsd } from '../../lib/format';
import { ArrowDownUp, RefreshCw, X } from 'lucide-react';
import { CoinIcon } from '../ui/BitmaeMark';

export const DepositWithdrawModal = ({ isOpen, onClose, initialTab = 'deposit' }) => {
  const {
    collateral,
    collateralValuation,
    mainnetBalances,
    driftAccount,
    prices,
    depositCollateral,
    withdrawCollateral,
    fetchSwapQuote,
    executeCollateralSwap,
    sessionKey,
    wallet,
    setIsConnectModalOpen,
    isMainnetDrift,
    isMainnetJupiter,
    setMainnetVenue,
    refreshMainnetState
  } = useBitmae();

  const [tab, setTab] = useState(initialTab);
  const [asset, setAsset] = useState('USDC');
  const [amount, setAmount] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Swap state
  const [swapFrom, setSwapFrom] = useState('SOL');
  const [swapTo, setSwapTo] = useState('USDC');
  const [swapAmount, setSwapAmount] = useState('0.5');
  const [swapSlippageBps, setSwapSlippageBps] = useState(50);
  const [swapQuote, setSwapQuote] = useState(null);
  const [swapQuoteLoading, setSwapQuoteLoading] = useState(false);
  const [swapQuoteError, setSwapQuoteError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (isMainnetJupiter && initialTab === 'deposit') {
      setTab('balances');
    } else {
      setTab(initialTab || 'deposit');
    }
    if (isMainnetDrift) {
      setAsset('USDC');
    }
    setAmount('');
  }, [isOpen, initialTab, isMainnetJupiter, isMainnetDrift]);

  useEffect(() => {
    setSwapQuoteLoading(false);
    setSwapQuote(null);
    setSwapQuoteError('');
    if (!isOpen || tab !== 'swap') return undefined;
    const clean = Number(swapAmount || 0);
    if (!Number.isFinite(clean) || clean <= 0 || swapFrom === swapTo) {
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setSwapQuoteLoading(true);
      setSwapQuoteError('');
      try {
        const q = await fetchSwapQuote({
          fromAsset: swapFrom,
          toAsset: swapTo,
          amount: swapAmount,
          slippageBps: swapSlippageBps
        });
        if (!cancelled) {
          setSwapQuote(q);
          setSwapQuoteError('');
        }
      } catch (err) {
        if (!cancelled) {
          setSwapQuote(null);
          setSwapQuoteError(err?.message || 'Unable to fetch swap route');
        }
      } finally {
        if (!cancelled) setSwapQuoteLoading(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, tab, swapFrom, swapTo, swapAmount, swapSlippageBps, fetchSwapQuote]);

  if (!isOpen || typeof document === 'undefined') return null;

  const solPx = Number(prices['SOL-PERP']?.price || 0);
  const jitoPx = solPx * 1.08;
  const weights = { USDC: '100%', SOL: '85%', jitoSOL: '80%' };

  const walletBalanceFor = (sym) =>
    sym === 'USDC' ? mainnetBalances.usdc : sym === 'SOL' ? mainnetBalances.sol : mainnetBalances.jitosol;

  const depositedBalanceFor = (sym) =>
    sym === 'USDC' ? collateral.usdc : sym === 'SOL' ? collateral.sol : collateral.jitosol;

  const availableForCurrentTab = isMainnetDrift
    ? tab === 'deposit'
      ? mainnetBalances.usdc
      : Number(driftAccount.margin?.availableToWithdraw ?? collateral.usdc ?? 0)
    : depositedBalanceFor(asset);

  const numAmount = Number(amount || 0);
  const isBelowMinDeposit = isMainnetDrift && tab === 'deposit' && numAmount > 0 && numAmount < 10;
  const isBelowMinWithdraw = isMainnetDrift && tab === 'withdraw' && numAmount > 0 && numAmount <= 1;
  const isOverAvailable = isMainnetDrift && numAmount > availableForCurrentTab + 1e-6;
  const canConvertSolToMin =
    isMainnetDrift &&
    tab === 'deposit' &&
    availableForCurrentTab < 10 &&
    mainnetBalances.sol >= 0.05 &&
    solPx > 0;
  const crossMarginInvalid =
    isMainnetDrift &&
    (tab === 'deposit'
      ? !Number.isFinite(numAmount) || numAmount < 10 || isOverAvailable
      : !Number.isFinite(numAmount) || numAmount <= 1 || isOverAvailable);

  const prefillSolConvertForMin = () => {
    const safeMaxSol = Math.max(0, mainnetBalances.sol - 0.025);
    const neededUsd = Math.max(2, 12 - availableForCurrentTab);
    const estSol = (neededUsd / Math.max(1, solPx)) * 1.03;
    const solAmt = Math.min(safeMaxSol, Math.max(0.05, estSol));
    setSwapFrom('SOL');
    setSwapTo('USDC');
    setSwapAmount(solAmt > 0 ? solAmt.toFixed(4) : '0.1');
    setTab('swap');
  };

  const flipSwapPair = () => {
    setSwapFrom(swapTo);
    setSwapTo(swapFrom);
    setSwapQuote(null);
  };

  const outToken = resolveSwapToken(swapTo);
  const outReadable = swapQuote && outToken
    ? Number(swapQuote.outAmount || 0) / Math.pow(10, outToken.decimals)
    : 0;

  const submitMainForm = async (e) => {
    e.preventDefault();
    if (!wallet.isConnected && isMainnetDrift) {
      setIsConnectModalOpen(true);
      return;
    }
    setSubmitting(true);
    try {
      if (tab === 'swap') {
        const ok = await executeCollateralSwap({
          fromAsset: swapFrom,
          toAsset: swapTo,
          amount: swapAmount,
          quote: swapQuote,
          slippageBps: swapSlippageBps
        });
        if (ok) onClose();
        return;
      }
      const ok = tab === 'deposit'
        ? await depositCollateral(asset, amount)
        : await withdrawCollateral(asset, amount);
      if (ok) onClose();
    } finally {
      setSubmitting(false);
    }
  };

  if (isMainnetJupiter) {
    return createPortal(
      <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-extrabold text-white">Connected Mainnet Wallet</span>
            <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 p-1 rounded-xl bg-[#0e1017]">
            {[
              { id: 'balances', label: 'Wallet' },
              { id: 'swap', label: 'Swap Collateral' }
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`py-1.5 rounded-lg font-bold cursor-pointer ${
                  tab === item.id ? 'bg-white/[0.1] text-white' : 'text-zinc-500'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'swap' ? (
            <form onSubmit={submitMainForm} className="space-y-3">
              <div className="bitmae-surface rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                  <span>Pay Asset</span>
                  <button
                    type="button"
                    onClick={() => {
                      const bal = walletBalanceFor(swapFrom);
                      const safe = swapFrom === 'SOL' ? Math.max(0, bal - 0.025) : bal;
                      setSwapAmount(safe > 0 ? safe.toFixed(4) : '0');
                    }}
                    className="hover:text-white cursor-pointer"
                  >
                    Max: {walletBalanceFor(swapFrom).toFixed(4)} {swapFrom}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={swapFrom}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === swapTo) setSwapTo(swapFrom);
                      setSwapFrom(val);
                    }}
                    className="bitmae-input px-2.5 py-2 rounded-lg text-white font-bold text-xs cursor-pointer"
                  >
                    {['SOL', 'USDC', 'jitoSOL'].map((sym) => (
                      <option key={sym} value={sym} className="bg-[#0e1017] text-white">{sym}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="any"
                    required
                    value={swapAmount}
                    onChange={(e) => setSwapAmount(e.target.value)}
                    className="bitmae-input px-3 py-2 rounded-lg text-white font-bold text-sm text-right w-full tabular-nums"
                  />
                </div>
              </div>

              <div className="flex justify-center -my-1">
                <button
                  type="button"
                  onClick={flipSwapPair}
                  className="p-1.5 rounded-lg bitmae-surface text-zinc-300 hover:text-white cursor-pointer"
                  title="Flip swap assets"
                >
                  <ArrowDownUp className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="bitmae-surface rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Receive Estimate</span>
                  <span>Wallet: {walletBalanceFor(swapTo).toFixed(4)} {swapTo}</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={swapTo}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === swapFrom) setSwapFrom(swapTo);
                      setSwapTo(val);
                    }}
                    className="bitmae-input px-2.5 py-2 rounded-lg text-white font-bold text-xs cursor-pointer"
                  >
                    {['USDC', 'SOL', 'jitoSOL'].map((sym) => (
                      <option key={sym} value={sym} className="bg-[#0e1017] text-white">{sym}</option>
                    ))}
                  </select>
                  <div className="bitmae-input px-3 py-2 rounded-lg text-zinc-100 font-bold text-sm text-right w-full tabular-nums">
                    {swapQuoteLoading ? 'Quoting...' : outReadable > 0 ? outReadable.toFixed(swapTo === 'USDC' ? 2 : 5) : '—'}
                  </div>
                </div>
              </div>

              {swapQuoteError && (
                <div className="text-[11px] text-rose-400">{swapQuoteError}</div>
              )}

              <button
                type="submit"
                disabled={submitting || swapQuoteLoading || !swapQuote}
                className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Swapping on Solana...' : `Swap ${swapFrom} → ${swapTo}`}
              </button>
            </form>
          ) : (
            <>
              <div className="space-y-2 tabular-nums">
                {[
                  { sym: 'USDC', amt: collateral.usdc, usd: collateral.usdc },
                  { sym: 'SOL', amt: collateral.sol, usd: collateral.sol * solPx },
                  { sym: 'jitoSOL', amt: collateral.jitosol, usd: collateral.jitosol * jitoPx }
                ].map((row) => (
                  <div key={row.sym} className="bitmae-surface rounded-xl p-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CoinIcon symbol={row.sym} size="w-5 h-5" />
                      <span className="font-bold text-white">{row.sym}</span>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-zinc-100">{row.amt.toFixed(4)} {row.sym}</div>
                      <div className="text-[11px] text-zinc-400">{solPx > 0 || row.sym === 'USDC' ? formatUsd(row.usd) : '—'}</div>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => refreshMainnetState()}
                className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer"
              >
                Refresh Mainnet Balances
              </button>
            </>
          )}
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <form
        onSubmit={submitMainForm}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <span className="text-sm font-extrabold text-white">
            {isMainnetDrift ? 'Mainnet Cross-Margin & Swap' : 'Multi-Collateral Margin'}
          </span>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className={`grid ${isMainnetDrift ? 'grid-cols-3' : 'grid-cols-2'} p-1 rounded-xl bg-[#0e1017]`}>
          {(isMainnetDrift ? ['deposit', 'withdraw', 'swap'] : ['deposit', 'withdraw']).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setAmount('');
              }}
              className={`py-1.5 rounded-lg font-bold capitalize cursor-pointer ${
                tab === t ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === 'swap' && isMainnetDrift ? (
          <div className="space-y-3">
            <div className="bitmae-surface rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                <span>Pay From Wallet</span>
                <button
                  type="button"
                  onClick={() => {
                    const bal = walletBalanceFor(swapFrom);
                    const safe = swapFrom === 'SOL' ? Math.max(0, bal - 0.025) : bal;
                    setSwapAmount(safe > 0 ? safe.toFixed(4) : '0');
                  }}
                  className="text-zinc-300 hover:text-white cursor-pointer"
                >
                  Max: {walletBalanceFor(swapFrom).toFixed(4)} {swapFrom}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={swapFrom}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === swapTo) setSwapTo(swapFrom);
                    setSwapFrom(val);
                  }}
                  className="bitmae-input px-2.5 py-2 rounded-lg text-white font-bold text-xs cursor-pointer"
                >
                  {['SOL', 'USDC', 'jitoSOL'].map((sym) => (
                    <option key={sym} value={sym} className="bg-[#0e1017] text-white">{sym}</option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  required
                  value={swapAmount}
                  onChange={(e) => setSwapAmount(e.target.value)}
                  placeholder="0.00"
                  className="bitmae-input px-3 py-2 rounded-lg text-white font-bold text-sm text-right w-full tabular-nums"
                />
              </div>
            </div>

            <div className="flex justify-center -my-1.5">
              <button
                type="button"
                onClick={flipSwapPair}
                className="p-1.5 rounded-lg bitmae-surface text-zinc-300 hover:text-white cursor-pointer"
                title="Flip assets"
              >
                <ArrowDownUp className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="bitmae-surface rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                <span>Receive Into Wallet</span>
                <span>Wallet: {walletBalanceFor(swapTo).toFixed(4)} {swapTo}</span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={swapTo}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === swapFrom) setSwapFrom(swapTo);
                    setSwapTo(val);
                  }}
                  className="bitmae-input px-2.5 py-2 rounded-lg text-white font-bold text-xs cursor-pointer"
                >
                  {['USDC', 'SOL', 'jitoSOL'].map((sym) => (
                    <option key={sym} value={sym} className="bg-[#0e1017] text-white">{sym}</option>
                  ))}
                </select>
                <div className="bitmae-input px-3 py-2 rounded-lg text-zinc-100 font-bold text-sm text-right w-full tabular-nums flex items-center justify-end gap-1.5">
                  {swapQuoteLoading && <RefreshCw className="w-3 h-3 animate-spin text-zinc-400" />}
                  <span>
                    {swapQuoteLoading
                      ? 'Quoting...'
                      : outReadable > 0
                        ? outReadable.toFixed(swapTo === 'USDC' ? 2 : 5)
                        : '—'}
                  </span>
                </div>
              </div>
            </div>

            <div className="bitmae-surface rounded-xl p-3 space-y-1.5 text-[11px] text-zinc-400 tabular-nums">
              <div className="flex items-center justify-between">
                <span>Max Slippage</span>
                <div className="flex items-center gap-1">
                  {[25, 50, 100].map((bps) => (
                    <button
                      key={bps}
                      type="button"
                      onClick={() => setSwapSlippageBps(bps)}
                      className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                        swapSlippageBps === bps ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      {(bps / 100).toFixed(2)}%
                    </button>
                  ))}
                </div>
              </div>
              {swapQuote && (
                <>
                  <div className="flex justify-between">
                    <span>Price Impact</span>
                    <span className="text-zinc-200 font-semibold">
                      {(Number(swapQuote.priceImpactPct || 0) * 100).toFixed(3)}%
                    </span>
                  </div>
                  {Array.isArray(swapQuote.routeLabels) && swapQuote.routeLabels.length > 0 && (
                    <div className="flex justify-between gap-3">
                      <span className="shrink-0">Best Route</span>
                      <span className="text-zinc-300 truncate">{swapQuote.routeLabels.join(' → ')}</span>
                    </div>
                  )}
                </>
              )}
              {swapQuoteError && (
                <div className="text-rose-400 pt-0.5">{swapQuoteError}</div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || swapQuoteLoading || !swapQuote}
              className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Confirming Swap...' : `Swap ${swapFrom} → ${swapTo}`}
            </button>
          </div>
        ) : (
          <>
            {isMainnetDrift ? (
              <div className="bitmae-surface rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CoinIcon symbol="USDC" size="w-6 h-6" />
                  <div>
                    <div className="font-bold text-white">USD Coin (USDC)</div>
                    <div className="text-[10px] text-zinc-400">Cross-Margin Vault · 100% Weight</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('swap')}
                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[11px] font-semibold text-zinc-100 cursor-pointer shrink-0"
                >
                  Swap SOL → USDC
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {['USDC', 'SOL', 'jitoSOL'].map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setAsset(sym)}
                    className={`py-2 px-2 rounded-xl font-bold cursor-pointer ${
                      asset === sym ? 'bg-zinc-100 text-zinc-950' : 'bitmae-surface text-zinc-300'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <CoinIcon symbol={sym} size="w-4 h-4" />
                      <span>{sym}</span>
                    </div>
                    <div className={`text-[10px] ${asset === sym ? 'text-zinc-600' : 'text-zinc-500'}`}>
                      Weight {weights[sym]}
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex justify-between text-zinc-400 tabular-nums">
                <span>Amount ({asset})</span>
                <button
                  type="button"
                  onClick={() => {
                    const max = isMainnetDrift && tab === 'deposit' && asset === 'SOL'
                      ? Math.max(0, availableForCurrentTab - 0.025)
                      : availableForCurrentTab;
                    setAmount(max > 0 ? String(Number(max.toFixed(asset === 'USDC' ? 2 : 4))) : '0');
                  }}
                  className="hover:text-white cursor-pointer"
                >
                  {isMainnetDrift ? (tab === 'deposit' ? 'Wallet:' : 'Withdrawable:') : 'Available:'}{' '}
                  {availableForCurrentTab.toFixed(asset === 'USDC' ? 2 : 4)} {asset}
                </button>
              </div>
              <input
                type="number"
                step="any"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={isMainnetDrift ? (tab === 'deposit' ? 'Min 10.00 USDC' : 'Over 1.00 USDC') : asset === 'USDC' ? '100.00' : '0.50'}
                className="w-full bitmae-input px-3 py-2.5 rounded-xl text-white font-bold text-sm tabular-nums"
              />
              {isMainnetDrift && (
                tab === 'deposit' ? (
                  <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                    {[10, 25, 100].map((usd) => (
                      <button
                        key={usd}
                        type="button"
                        onClick={() => setAmount(usd.toFixed(2))}
                        className="py-1 rounded-lg bitmae-surface text-[10px] font-semibold text-zinc-300 hover:text-white cursor-pointer"
                      >
                        ${usd}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAmount(availableForCurrentTab > 0 ? String(Number(availableForCurrentTab.toFixed(2))) : '0')}
                      className="py-1 rounded-lg bitmae-surface text-[10px] font-semibold text-zinc-300 hover:text-white cursor-pointer"
                    >
                      Max
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                    {[25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => {
                          const val = (availableForCurrentTab * pct) / 100;
                          setAmount(val > 0 ? String(Number(val.toFixed(2))) : '0');
                        }}
                        className="py-1 rounded-lg bitmae-surface text-[10px] font-semibold text-zinc-300 hover:text-white cursor-pointer"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                )
              )}

              {isBelowMinDeposit && (
                <div className="px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-300 flex items-center justify-between gap-2">
                  <span>Cross-Margin minimum deposit is $10.00 USDC.</span>
                  <button
                    type="button"
                    onClick={() => setAmount('10.00')}
                    className="px-2 py-0.5 rounded bg-amber-400 text-zinc-950 font-bold shrink-0 cursor-pointer"
                  >
                    Set $10
                  </button>
                </div>
              )}

              {isBelowMinWithdraw && (
                <div className="px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-300 font-semibold">
                  Withdraw more than $1.00 USDC to cover the $1.00 network settlement fee.
                </div>
              )}

              {isOverAvailable && (
                <div className="px-2.5 py-2 rounded-lg bg-rose-500/10 border border-rose-500/20 text-[10px] text-rose-300 font-semibold">
                  Insufficient {tab === 'deposit' ? 'wallet USDC' : 'withdrawable USDC'} balance.
                </div>
              )}

              {isMainnetDrift && tab === 'deposit' && availableForCurrentTab < 10 && (
                <div className="bitmae-surface rounded-xl p-2.5 space-y-1.5 text-[10px]">
                  <div className="text-zinc-400">
                    Wallet has <strong className="text-zinc-200">{availableForCurrentTab.toFixed(2)} USDC</strong> (minimum $10.00 for Cross-Margin).
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {canConvertSolToMin && (
                      <button
                        type="button"
                        onClick={prefillSolConvertForMin}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold cursor-pointer"
                      >
                        Convert SOL → ~$12 USDC
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMainnetVenue('jupiter-perps');
                        onClose();
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 font-semibold cursor-pointer"
                    >
                      Trade &lt;$10 on 100x Pool (No Deposit) →
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="bitmae-surface rounded-xl p-3 space-y-1 text-[11px] text-zinc-400 tabular-nums">
              {isMainnetDrift ? (
                <>
                  <div className="flex justify-between">
                    <span>Cross-Margin Equity</span>
                    <span className="text-zinc-100 font-bold">{formatUsd(collateralValuation.weightedUsd)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Deposited USDC</span>
                    <span className="text-zinc-300">{depositedBalanceFor('USDC').toFixed(2)} USDC</span>
                  </div>
                  {tab === 'withdraw' && (
                    <>
                      <div className="flex justify-between">
                        <span>Network Settlement Fee</span>
                        <span className="text-zinc-300">-$1.00 USDC</span>
                      </div>
                      <div className="flex justify-between font-bold text-white pt-0.5 border-t border-white/[0.06]">
                        <span>Net to Wallet</span>
                        <span>{numAmount > 1 ? (numAmount - 1).toFixed(2) : '0.00'} USDC</span>
                      </div>
                      {depositedBalanceFor('USDC') > availableForCurrentTab + 0.01 && (
                        <div className="text-[10px] text-amber-300/90 pt-0.5">
                          {(depositedBalanceFor('USDC') - availableForCurrentTab).toFixed(2)} USDC reserved in open positions/orders.
                        </div>
                      )}
                    </>
                  )}
                  {tab === 'deposit' ? (
                    <div className="text-zinc-300 pt-1">
                      Minimum deposit: $10.00 USDC. Settled directly on Solana Mainnet (~0.00001 SOL network fee).
                    </div>
                  ) : (
                    <div className="text-zinc-300 pt-1">
                      Must exceed $1.00 USDC ($1.00 network fee applies). Withdrawals require your main wallet signature.
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex justify-between">
                    <span>Total Weighted Buying Power</span>
                    <span className="text-zinc-100 font-bold">{formatUsd(collateralValuation.weightedUsd)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>SOL / jitoSOL Mark Valuation</span>
                    <span className="text-zinc-300">
                      {solPx > 0 ? `$${solPx.toFixed(2)} / $${jitoPx.toFixed(2)}` : '—'}
                    </span>
                  </div>
                  {tab === 'withdraw' && sessionKey.active && (
                    <div className="text-zinc-300 pt-1">
                      Note: Withdrawals bypass SessionKeys and require root owner signature.
                    </div>
                  )}
                </>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || crossMarginInvalid}
              className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Confirming Transaction...'
                : isMainnetDrift
                  ? tab === 'deposit'
                    ? `Deposit ${asset} to Cross-Margin`
                    : `Withdraw ${asset} to Wallet`
                  : tab === 'deposit'
                    ? `Deposit / Mint Devnet ${asset}`
                    : `Withdraw ${asset} (Root Owner)`}
            </button>
          </>
        )}
      </form>
    </div>,
    document.body
  );
};
