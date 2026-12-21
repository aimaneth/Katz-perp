import React, { useEffect, useMemo, useState } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { formatUserError } from '../../lib/errors';
import { formatPrice, formatUsd } from '../../lib/format';
import { createSpotDcaTx, createSpotLimitOrderTx, recordSpotSwapFillApi } from '../../lib/platformApi';
import { saveLocalSpotSwap } from '../../lib/spotHistory';
import { isLowLiquidityStockToken, isPreLaunchStockToken } from '../../lib/spotStocksUi';
import { CoinIcon } from '../ui/BitmaeMark';
import { Clock, RefreshCw, ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_MINT = 'So11111111111111111111111111111111111111112';

const DCA_INTERVALS = [
  { label: 'Hourly', sec: 3600 },
  { label: 'Every 4h', sec: 14_400 },
  { label: 'Daily', sec: 86_400 },
  { label: 'Weekly', sec: 604_800 }
];

const LIMIT_EXPIRIES = [
  { label: '24 Hours', sec: 86_400 },
  { label: '7 Days', sec: 7 * 86_400 },
  { label: '30 Days', sec: 30 * 86_400 },
  { label: 'No Expiry', sec: 0 }
];

function toBaseUnitsStr(uiAmount, decimals = 6) {
  const raw = String(uiAmount ?? '').trim();
  if (!raw || !/^\d+(\.\d+)?$/.test(raw)) return '0';
  const [whole, frac = ''] = raw.split('.');
  const dec = Math.max(0, Math.min(18, Number(decimals || 0)));
  const padded = (frac + '0'.repeat(dec)).slice(0, dec);
  try {
    const val = BigInt(whole || '0') * (10n ** BigInt(dec)) + BigInt(padded || '0');
    return val.toString();
  } catch {
    return '0';
  }
}

function fromBaseUnits(rawStr, decimals = 6) {
  try {
    const n = Number(rawStr || 0);
    if (!Number.isFinite(n)) return 0;
    return n / Math.pow(10, decimals);
  } catch {
    return 0;
  }
}

function formatLimitDraft(px) {
  const n = Number(px || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 0.001) return n.toFixed(8);
  if (n < 1) return n.toFixed(6);
  if (n < 10) return n.toFixed(4);
  return n.toFixed(2);
}

export const SpotOrderEntry = ({
  selectedToken,
  quoteToken,
  quoteSym,
  setQuoteSym,
  solToken,
  getBalanceUi,
  selectedBalanceUi,
  initialSide = 'BUY',
  isSheet = false,
  embedded = false,
  onClose = null,
  onOrderSuccess = null,
  onSwapRecorded = null,
  onSwitchBottomTab = null
}) => {
  const {
    wallet,
    setIsConnectModalOpen,
    cluster,
    switchClusterMode,
    platformConfig,
    refreshPlatformConfig,
    refreshReferralStats,
    accountProfile,
    setActiveView,
    refreshSpotBalances,
    signAndSendRawBase64Tx,
    priorityTier,
    setPriorityTier,
    notifyFillChime,
    pushToast
  } = useBitmae();

  const [orderTab, setOrderTab] = useState('market'); // 'market' | 'limit' | 'dca'
  const [side, setSide] = useState(initialSide === 'SELL' ? 'SELL' : 'BUY');
  const [amountInput, setAmountInput] = useState('');
  const [slippageBps, setSlippageBps] = useState(50);
  const [quoteData, setQuoteData] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const [quoteRefreshTick, setQuoteRefreshTick] = useState(0);
  const [quoteCountdown, setQuoteCountdown] = useState(15);
  const [submitting, setSubmitting] = useState(false);
  const [confirmHighImpact, setConfirmHighImpact] = useState(false);
  const [mevShield, setMevShield] = useState(() => {
    if (typeof localStorage === 'undefined') return true;
    try {
      const saved = localStorage.getItem('bitmae_mev_shield_v1');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });

  const toggleMevShield = () => {
    setMevShield((prev) => {
      const next = !prev;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('bitmae_mev_shield_v1', next ? '1' : '0');
        } catch {}
      }
      return next;
    });
  };

  // Limit & DCA params
  const [limitPriceInput, setLimitPriceInput] = useState('');
  const [limitExpirySec, setLimitExpirySec] = useState(7 * 86_400);
  const [dcaCount, setDcaCount] = useState('5');
  const [dcaIntervalSec, setDcaIntervalSec] = useState(86_400);
  const [dcaMinPrice, setDcaMinPrice] = useState('');
  const [dcaMaxPrice, setDcaMaxPrice] = useState('');

  const isMainnet = cluster === 'mainnet-beta';
  const isPreLaunch = isPreLaunchStockToken(selectedToken);
  const isLowLiquidityStock = !isPreLaunch && isLowLiquidityStockToken(selectedToken);
  const priceImpactPct = Number(quoteData?.priceImpactPct || 0);
  const isHighImpact = orderTab === 'market' && Boolean(quoteData) && priceImpactPct >= 0.05;
  const isSevereImpact = orderTab === 'market' && Boolean(quoteData) && priceImpactPct >= 0.15;
  const inputToken = side === 'BUY' ? quoteToken : selectedToken;
  const outputToken = side === 'BUY' ? selectedToken : quoteToken;
  const inputBalanceUi = getBalanceUi(inputToken.mint);
  const inputUnitUsdPx =
    inputToken.mint === USDC_MINT
      ? 1
      : inputToken.mint === SOL_MINT
        ? Number(solToken?.usdPrice || inputToken?.usdPrice || 0)
        : Number(selectedToken?.usdPrice || inputToken?.usdPrice || 0);
  const parsedAmt = Number(amountInput || 0);
  const inputUsdValue = parsedAmt > 0 && inputUnitUsdPx > 0 ? parsedAmt * inputUnitUsdPx : 0;
  const maxSpendable = inputToken.mint === SOL_MINT ? Math.max(0, inputBalanceUi - 0.005) : inputBalanceUi;
  const isInsufficientBalance =
    wallet.isConnected && isMainnet && parsedAmt > 0 && parsedAmt > inputBalanceUi + 1e-9;
  const isSolGasTight =
    wallet.isConnected &&
    isMainnet &&
    inputToken.mint === SOL_MINT &&
    parsedAmt > 0 &&
    !isInsufficientBalance &&
    parsedAmt > maxSpendable;

  const safetyWarnings = useMemo(() => {
    const warnings = [];
    if (selectedToken?.isVerified === false) warnings.push('Unverified token mint');
    if (selectedToken?.audit?.mintAuthorityDisabled === false) warnings.push('Mint authority enabled');
    if (selectedToken?.audit?.freezeAuthorityDisabled === false) warnings.push('Freeze authority enabled');
    if (Number(selectedToken?.liquidity || 0) > 0 && Number(selectedToken.liquidity) < 25_000) {
      warnings.push('Low DEX liquidity (<$25K)');
    }
    return warnings;
  }, [selectedToken]);

  useEffect(() => {
    if (isSheet) {
      setSide(initialSide === 'SELL' ? 'SELL' : 'BUY');
    }
  }, [isSheet, initialSide]);

  useEffect(() => {
    const px = Number(selectedToken?.usdPrice || 0);
    if (px > 0) {
      setLimitPriceInput(formatLimitDraft(px));
    }
    setAmountInput('');
    setQuoteData(null);
    setQuoteError('');
    setConfirmHighImpact(false);
  }, [selectedToken?.mint]);

  useEffect(() => {
    setConfirmHighImpact(false);
  }, [amountInput, side, orderTab]);

  // Compliance gating check
  const complianceBlockReason = useMemo(() => {
    const policy = platformConfig?.compliancePolicy;
    if (!policy) return '';
    const productKey = selectedToken?.assetClass === 'stock' ? 'stock_spot' : 'crypto_spot';
    const requiredTier = Number(policy.products?.[productKey]?.minKycTier || 0);
    const currentTier =
      accountProfile?.account?.kycStatus === 'approved' ? Number(accountProfile.account.kycTier || 0) : 0;
    if (requiredTier > 0 && currentTier < requiredTier) {
      return `${selectedToken.symbol} requires Verification Tier ${requiredTier}. Complete onboarding in Portfolio before trading.`;
    }
    return '';
  }, [platformConfig?.compliancePolicy, accountProfile, selectedToken?.assetClass, selectedToken?.symbol]);

  // Debounced live quote for Market swaps (synchronously clears stale quote & loading flag on param change)
  useEffect(() => {
    setQuoteLoading(false);
    setQuoteData(null);
    setQuoteError('');
    if (orderTab !== 'market' || isPreLaunch) return undefined;
    const rawAmt = toBaseUnitsStr(amountInput, inputToken.decimals);
    if (rawAmt === '0' || BigInt(rawAmt) <= 0n || inputToken.mint === outputToken.mint) {
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setQuoteLoading(true);
      setQuoteError('');
      try {
        const qs = new URLSearchParams({
          inputMint: inputToken.mint,
          outputMint: outputToken.mint,
          amount: rawAmt,
          slippageBps: String(slippageBps)
        });
        if (wallet.address) qs.set('taker', wallet.address);
        const res = await fetch(`/api/mainnet/swap-quote?${qs.toString()}`);
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || json?.ok === false) {
          throw new Error(json?.error || 'No liquid Mainnet route found');
        }
        setQuoteData(json);
        setQuoteCountdown(15);
      } catch (err) {
        if (!cancelled) {
          setQuoteData(null);
          setQuoteError(formatUserError(err));
        }
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [orderTab, isPreLaunch, amountInput, inputToken.mint, inputToken.decimals, outputToken.mint, slippageBps, wallet.address, quoteRefreshTick]);

  // 15s quote auto-refresh countdown for active Market quotes
  useEffect(() => {
    if (orderTab !== 'market' || !quoteData || submitting) return undefined;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setQuoteCountdown((prev) => {
        if (prev <= 1) {
          setQuoteRefreshTick((t) => t + 1);
          return 15;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [orderTab, quoteData, submitting]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!wallet.isConnected || !wallet.address) {
      setIsConnectModalOpen(true);
      return;
    }
    if (!isMainnet) {
      switchClusterMode('mainnet-beta');
      pushToast('Switched to Mainnet', 'Spot swaps, tokenized stocks & limit orders execute on Mainnet.', 'info');
      return;
    }
    if (complianceBlockReason) {
      pushToast('Verification Required', complianceBlockReason, 'error');
      setActiveView('portfolio');
      return;
    }

    setSubmitting(true);
    try {
      if (orderTab === 'market') {
        const rawAmt = toBaseUnitsStr(amountInput, inputToken.decimals);
        if (rawAmt === '0' || BigInt(rawAmt) <= 0n) {
          throw new Error('Enter a valid amount greater than 0.');
        }
        const matchingQuote =
          quoteData?.rawQuote &&
          quoteData.rawQuote.inputMint === inputToken.mint &&
          quoteData.rawQuote.outputMint === outputToken.mint &&
          String(quoteData.rawQuote.inAmount || '') === rawAmt
            ? quoteData.rawQuote
            : null;
        const buildMarketSwapTx = async ({ existingQuote = null, bumpPriority = false } = {}) => {
          let useQuote = existingQuote;
          if (!useQuote) {
            const qParams = new URLSearchParams({
              inputMint: inputToken.mint,
              outputMint: outputToken.mint,
              amount: rawAmt,
              slippageBps: String(slippageBps)
            });
            if (wallet.address) qParams.set('taker', wallet.address);
            const qRes = await fetch(`/api/mainnet/swap-quote?${qParams.toString()}`);
            const qJson = await qRes.json();
            if (qRes.ok && qJson?.ok !== false && qJson?.rawQuote) {
              useQuote = qJson.rawQuote;
            }
          }
          const txRes = await fetch('/api/mainnet/swap-tx', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              quoteResponse: useQuote,
              userPublicKey: wallet.address,
              inputMint: inputToken.mint,
              outputMint: outputToken.mint,
              amountRaw: rawAmt,
              slippageBps,
              priorityTier: mevShield ? 'VeryHigh' : priorityTier,
              bumpPriority
            })
          });
          const txJson = await txRes.json();
          if (!txRes.ok || txJson?.ok === false || !txJson?.swapTransaction) {
            throw new Error(txJson?.error || 'Failed to construct swap transaction');
          }
          return txJson;
        };

        const txJson = await buildMarketSwapTx({ existingQuote: matchingQuote, bumpPriority: false });
        const sent = await signAndSendRawBase64Tx(txJson.swapTransaction, {
          lastValidBlockHeight: txJson.lastValidBlockHeight ?? null,
          useJito: Boolean(txJson.usedJitoTip || mevShield),
          rebuildTx: ({ bumpPriority }) => buildMarketSwapTx({ bumpPriority }),
          onRetry: (attemptNum) =>
            pushToast('Refreshing Order', `Blockhash expired — resending with higher priority (retry ${attemptNum})...`, 'info')
        });
        const uiAmt = Number(amountInput || 0);
        const inUsdPx =
          inputToken.mint === USDC_MINT
            ? 1
            : Number(inputToken?.usdPrice || (inputToken.mint === SOL_MINT ? solToken?.usdPrice : selectedToken?.usdPrice) || 0);
        const computedNotionalUsd = Number(quoteData?.inUsdValue || (uiAmt * inUsdPx) || 0);
        const appliedFeeBps = Number(quoteData?.feeBps || 0);
        if (sent?.signature) {
          const outUi = fromBaseUnits(matchingQuote?.outAmount || quoteData?.outAmount || 0, outputToken.decimals);
          const execPx =
            side === 'BUY' && outUi > 0 && computedNotionalUsd > 0
              ? computedNotionalUsd / outUi
              : side === 'SELL' && uiAmt > 0 && computedNotionalUsd > 0
                ? computedNotionalUsd / uiAmt
                : Number(selectedToken?.usdPrice || 0);
          saveLocalSpotSwap(wallet.address, {
            txSignature: sent.signature,
            side,
            inputMint: inputToken.mint,
            inputSymbol: inputToken.symbol,
            inputAmountUi: uiAmt,
            outputMint: outputToken.mint,
            outputSymbol: outputToken.symbol,
            outputAmountUi: outUi,
            notionalUsd: computedNotionalUsd,
            feeBps: appliedFeeBps,
            executionPriceUsd: execPx,
            ts: Date.now()
          });
          onSwapRecorded?.();
        }
        if (sent?.signature && computedNotionalUsd > 0) {
          recordSpotSwapFillApi({
            wallet: wallet.address,
            txSignature: sent.signature,
            inputMint: inputToken.mint,
            outputMint: outputToken.mint,
            notionalUsd: computedNotionalUsd,
            feeBps: appliedFeeBps
          })
            .then(() => {
              refreshPlatformConfig?.();
              refreshReferralStats?.();
            })
            .catch(() => {});
        }
        pushToast(
          `Spot ${side === 'BUY' ? 'Buy' : 'Sell'} Filled`,
          `${side === 'BUY' ? outputToken.symbol : inputToken.symbol} · Tx ${sent.signature?.slice(0, 8)}...`,
          'success'
        );
        notifyFillChime?.();
        await refreshSpotBalances();
        onOrderSuccess?.();
        if (isSheet && onClose) onClose();
      } else if (orderTab === 'limit') {
        const tgtPx = Number(limitPriceInput || 0);
        const uiAmt = Number(amountInput || 0);
        if (!Number.isFinite(uiAmt) || uiAmt <= 0 || !Number.isFinite(tgtPx) || tgtPx <= 0) {
          throw new Error('Enter a valid limit price and amount.');
        }
        const quoteUsd = quoteToken.symbol === 'USDC' ? 1 : Number(solToken?.usdPrice || 60);
        const makingAmount = toBaseUnitsStr(amountInput, inputToken.decimals);
        const expectedOutUi =
          side === 'BUY' ? (uiAmt * quoteUsd) / tgtPx : (uiAmt * tgtPx) / Math.max(0.0001, quoteUsd);
        const takingAmount = toBaseUnitsStr(expectedOutUi.toFixed(outputToken.decimals), outputToken.decimals);
        if (makingAmount === '0' || takingAmount === '0') {
          throw new Error('Order size too small for token precision.');
        }
        const expiredAt = limitExpirySec > 0 ? Math.floor(Date.now() / 1000) + limitExpirySec : null;
        const created = await createSpotLimitOrderTx({
          maker: wallet.address,
          inputMint: inputToken.mint,
          outputMint: outputToken.mint,
          makingAmount,
          takingAmount,
          expiredAt
        });
        const sent = await signAndSendRawBase64Tx(created.transaction);
        pushToast(
          'Spot Limit Order Placed',
          `${side} ${selectedToken.symbol} @ $${formatPrice(tgtPx)} · Tx ${sent.signature?.slice(0, 8)}...`,
          'success'
        );
        notifyFillChime?.();
        await refreshSpotBalances();
        onOrderSuccess?.();
        onSwitchBottomTab?.('limit');
        if (isSheet && onClose) onClose();
      } else {
        const uiAmt = Number(amountInput || 0);
        const ordersNum = Math.round(Number(dcaCount || 0));
        if (!Number.isFinite(uiAmt) || uiAmt <= 0 || ordersNum < 2) {
          throw new Error('Recurring DCA requires a positive total amount and >= 2 orders.');
        }
        const inAmount = Number(toBaseUnitsStr(amountInput, inputToken.decimals));
        const created = await createSpotDcaTx({
          user: wallet.address,
          inputMint: inputToken.mint,
          outputMint: outputToken.mint,
          inAmount,
          numberOfOrders: ordersNum,
          intervalSec: dcaIntervalSec,
          minPrice: dcaMinPrice ? Number(dcaMinPrice) : null,
          maxPrice: dcaMaxPrice ? Number(dcaMaxPrice) : null
        });
        const sent = await signAndSendRawBase64Tx(created.transaction);
        pushToast(
          'Recurring DCA Started',
          `${ordersNum} orders into ${outputToken.symbol} · Tx ${sent.signature?.slice(0, 8)}...`,
          'success'
        );
        notifyFillChime?.();
        await refreshSpotBalances();
        onOrderSuccess?.();
        onSwitchBottomTab?.('dca');
        if (isSheet && onClose) onClose();
      }
    } catch (err) {
      pushToast('Spot Execution Failed', formatUserError(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const estMarketOutUi = quoteData ? fromBaseUnits(quoteData.outAmount, outputToken.decimals) : 0;
  const estLimitOutUi = useMemo(() => {
    const uiAmt = Number(amountInput || 0);
    const tgtPx = Number(limitPriceInput || 0);
    if (!uiAmt || !tgtPx) return 0;
    const quoteUsd = quoteToken.symbol === 'USDC' ? 1 : Number(solToken?.usdPrice || 60);
    return side === 'BUY' ? (uiAmt * quoteUsd) / tgtPx : (uiAmt * tgtPx) / Math.max(0.0001, quoteUsd);
  }, [amountInput, limitPriceInput, side, quoteToken.symbol, solToken?.usdPrice]);

  return (
    <aside
      className={`${
        embedded || isSheet ? 'w-full' : 'w-[310px] xl:w-[324px] shrink-0 h-full bitmae-card rounded-xl'
      } flex flex-col select-none overflow-hidden text-xs`}
    >
      <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto thin-scrollbar p-3 space-y-3">
        {!isMainnet && (
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-200 flex items-center justify-between gap-2 text-[11px]">
            <span>Switch to Mainnet for Spot &amp; Stocks.</span>
            <button
              type="button"
              onClick={() => switchClusterMode('mainnet-beta')}
              className="px-2 py-1 rounded-lg bg-amber-400 text-zinc-950 font-bold shrink-0 cursor-pointer"
            >
              Go Mainnet
            </button>
          </div>
        )}

        {complianceBlockReason && (
          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-200 space-y-1.5 text-[11px]">
            <div className="flex items-center gap-1.5 font-bold">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Verification Required</span>
            </div>
            <p>{complianceBlockReason}</p>
            <button
              type="button"
              onClick={() => {
                setActiveView('portfolio');
                onClose?.();
              }}
              className="px-2.5 py-1 rounded-lg bg-rose-400 text-zinc-950 font-bold cursor-pointer"
            >
              Open Account Verification →
            </button>
          </div>
        )}

        {/* Mode Switcher */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0e1017]">
          {[
            { id: 'market', label: 'Market' },
            { id: 'limit', label: 'Limit' },
            { id: 'dca', label: 'DCA' }
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setOrderTab(m.id)}
              className={`py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
                orderTab === m.id ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Buy / Sell Toggle matching OrderEntry */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (side !== 'BUY') {
                setSide('BUY');
                setAmountInput('');
                setQuoteData(null);
                setQuoteError('');
              }
            }}
            className={`py-2.5 rounded-xl font-extrabold uppercase tracking-wider cursor-pointer transition-colors ${
              side === 'BUY' ? 'bg-emerald-500 text-zinc-950' : 'bitmae-surface text-zinc-400 hover:text-white'
            }`}
          >
            Buy {selectedToken.symbol}
          </button>
          <button
            type="button"
            onClick={() => {
              if (side !== 'SELL') {
                setSide('SELL');
                setAmountInput('');
                setQuoteData(null);
                setQuoteError('');
              }
            }}
            className={`py-2.5 rounded-xl font-extrabold uppercase tracking-wider cursor-pointer transition-colors ${
              side === 'SELL' ? 'bg-rose-500 text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
            }`}
          >
            Sell {selectedToken.symbol}
          </button>
        </div>

        {/* Quote Currency */}
        {selectedToken.mint !== USDC_MINT && selectedToken.mint !== SOL_MINT && (
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{side === 'BUY' ? 'Pay With' : 'Receive In'}</span>
            <div className="flex items-center gap-1">
              {['USDC', 'SOL'].map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setQuoteSym(sym)}
                  className={`px-2 py-0.5 rounded-md font-bold cursor-pointer ${
                    quoteSym === sym ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-500'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Amount Input */}
        <div className="bitmae-surface rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{orderTab === 'dca' ? `Total Deposit (${inputToken.symbol})` : `You Pay (${inputToken.symbol})`}</span>
            <span className="tabular-nums">
              Bal: {inputBalanceUi.toFixed(inputToken.decimals >= 8 ? 4 : 2)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              step="any"
              min="0"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="flex-1 bg-transparent text-lg font-extrabold text-white focus:outline-none tabular-nums min-w-0"
              placeholder="0.00"
            />
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.06] shrink-0">
              <CoinIcon symbol={inputToken.symbol} size="w-4 h-4" logoUrl={inputToken.logoUrl} />
              <span className="font-bold text-white">{inputToken.symbol}</span>
            </div>
          </div>
          {parsedAmt > 0 && inputUsdValue > 0 && (
            <div className="flex items-center justify-between text-[10px] text-zinc-500 tabular-nums">
              <span>≈ {formatUsd(inputUsdValue)}</span>
              {side === 'BUY' && inputToken.mint === USDC_MINT && Number(selectedToken?.usdPrice || 0) > 0 && (
                <span>≈ {(parsedAmt / Number(selectedToken.usdPrice)).toFixed(selectedToken.decimals >= 8 ? 4 : 2)} {selectedToken.symbol}</span>
              )}
            </div>
          )}
          {isInsufficientBalance && (
            <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-rose-500/10 text-[10px] text-rose-300 font-semibold">
              <span>
                Available: {inputBalanceUi.toFixed(inputToken.decimals >= 8 ? 4 : 2)} {inputToken.symbol}
              </span>
              {inputBalanceUi > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setAmountInput(maxSpendable > 0 ? maxSpendable.toFixed(inputToken.decimals >= 8 ? 4 : 2) : '0')
                  }
                  className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-bold cursor-pointer"
                >
                  Use Max
                </button>
              )}
            </div>
          )}
          {isSolGasTight && (
            <div className="px-2 py-1 rounded-lg bg-amber-500/10 text-[10px] text-amber-300 font-semibold">
              Leave ~0.005 SOL for network fees.
            </div>
          )}
          {side === 'BUY' && (inputToken.symbol === 'USDC' || inputToken.symbol === 'SOL') && (
            <div className="grid grid-cols-4 gap-1">
              {(inputToken.symbol === 'USDC'
                ? [
                    { val: '25', label: '$25' },
                    { val: '100', label: '$100' },
                    { val: '250', label: '$250' },
                    { val: '1000', label: '$1K' }
                  ]
                : [
                    { val: '0.1', label: '0.1 SOL' },
                    { val: '0.5', label: '0.5 SOL' },
                    { val: '1', label: '1 SOL' },
                    { val: '5', label: '5 SOL' }
                  ]
              ).map((preset) => (
                <button
                  key={preset.val}
                  type="button"
                  onClick={() => setAmountInput(preset.val)}
                  className={`py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                    amountInput === preset.val
                      ? 'bg-white/[0.12] text-white'
                      : 'bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-4 gap-1">
            {[0.25, 0.5, 0.75, 1].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => {
                  if (inputBalanceUi > 0) {
                    const raw = inputBalanceUi * pct;
                    const safe = inputToken.mint === SOL_MINT && pct === 1 ? Math.max(0, raw - 0.01) : raw;
                    setAmountInput(safe > 0 ? safe.toFixed(inputToken.decimals >= 8 ? 4 : 2) : '0');
                  } else if (inputToken.symbol === 'USDC') {
                    setAmountInput(String(Math.round(pct * 100)));
                  }
                }}
                className="py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-[10px] font-bold text-zinc-300 cursor-pointer"
              >
                {pct === 1 ? 'MAX' : `${pct * 100}%`}
              </button>
            ))}
          </div>
        </div>

        {/* Limit Controls */}
        {orderTab === 'limit' && (
          <div className="bitmae-surface rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Target Price (USD per {selectedToken.symbol})</span>
              <button
                type="button"
                onClick={() => {
                  const px = Number(selectedToken.usdPrice || 0);
                  if (px > 0) setLimitPriceInput(formatLimitDraft(px));
                }}
                className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
              >
                Use Market
              </button>
            </div>
            <input
              type="number"
              step="any"
              min="0"
              value={limitPriceInput}
              onChange={(e) => setLimitPriceInput(e.target.value)}
              className="w-full bitmae-input px-3 py-2 rounded-xl text-white font-bold tabular-nums"
            />
            <div className="grid grid-cols-5 gap-1">
              {[-5, -2, 2, 5, 10].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => {
                    const base = Number(selectedToken.usdPrice || limitPriceInput || 1);
                    const next = base * (1 + pct / 100);
                    setLimitPriceInput(formatLimitDraft(next));
                  }}
                  className="py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-[10px] font-semibold text-zinc-300 cursor-pointer"
                >
                  {pct > 0 ? `+${pct}%` : `${pct}%`}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-zinc-400">Order Expiry</span>
              <select
                value={limitExpirySec}
                onChange={(e) => setLimitExpirySec(Number(e.target.value))}
                className="bitmae-input px-2.5 py-1 rounded-lg text-[11px] text-white"
              >
                {LIMIT_EXPIRIES.map((ex) => (
                  <option key={ex.label} value={ex.sec} className="bg-[#0b0d12]">
                    {ex.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* DCA Controls */}
        {orderTab === 'dca' && (
          <div className="bitmae-surface rounded-2xl p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Total Orders (≥ 2)</label>
                <input
                  type="number"
                  min="2"
                  max="100"
                  value={dcaCount}
                  onChange={(e) => setDcaCount(e.target.value)}
                  className="w-full bitmae-input px-2.5 py-1.5 rounded-xl text-white font-bold tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  <span>Frequency</span>
                </label>
                <select
                  value={dcaIntervalSec}
                  onChange={(e) => setDcaIntervalSec(Number(e.target.value))}
                  className="w-full bitmae-input px-2.5 py-1.5 rounded-xl text-white text-xs"
                >
                  {DCA_INTERVALS.map((iv) => (
                    <option key={iv.sec} value={iv.sec} className="bg-[#0b0d12]">
                      {iv.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-500">Min Price (opt)</label>
                <input
                  type="number"
                  step="any"
                  value={dcaMinPrice}
                  onChange={(e) => setDcaMinPrice(e.target.value)}
                  placeholder="Any"
                  className="w-full bitmae-input px-2.5 py-1.5 rounded-xl text-white tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-500">Max Price (opt)</label>
                <input
                  type="number"
                  step="any"
                  value={dcaMaxPrice}
                  onChange={(e) => setDcaMaxPrice(e.target.value)}
                  placeholder="Any"
                  className="w-full bitmae-input px-2.5 py-1.5 rounded-xl text-white tabular-nums"
                />
              </div>
            </div>

            <div className="text-[10px] text-zinc-500">
              Each cycle executes ~{(Number(amountInput || 0) / Math.max(2, Number(dcaCount || 2))).toFixed(4)} {inputToken.symbol} automatically (~$50 total minimum).
            </div>
          </div>
        )}

        {safetyWarnings.length > 0 && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-200">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <div className="leading-snug">
              <span className="font-bold text-amber-300">Token Caution: </span>
              <span>{safetyWarnings.join(' · ')}</span>
            </div>
          </div>
        )}

        {/* Quote & Fee Summary */}
        <div className="bitmae-surface rounded-2xl p-3 space-y-2 tabular-nums">
          <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span>Estimated Receive ({outputToken.symbol})</span>
              {orderTab === 'market' && quoteData && (
                <button
                  type="button"
                  onClick={() => {
                    setQuoteRefreshTick((t) => t + 1);
                    setQuoteCountdown(15);
                  }}
                  title="Refresh quote now"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[9px] font-bold text-zinc-400 hover:text-white cursor-pointer"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${quoteLoading ? 'animate-spin' : ''}`} />
                  <span>{quoteCountdown}s</span>
                </button>
              )}
            </span>
            <span className="font-bold text-white">
              {orderTab === 'market'
                ? quoteLoading
                  ? 'Quoting...'
                  : estMarketOutUi > 0
                    ? `${estMarketOutUi.toFixed(outputToken.decimals >= 8 ? 5 : 4)} ${outputToken.symbol}`
                    : '—'
                : orderTab === 'limit'
                  ? `${estLimitOutUi > 0 ? estLimitOutUi.toFixed(outputToken.decimals >= 8 ? 5 : 4) : '—'} ${outputToken.symbol}`
                  : `Avg over ${dcaCount} fills`}
            </span>
          </div>

          {orderTab === 'market' && (
            <>
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>Slippage</span>
                <div className="flex items-center gap-1">
                  {[30, 50, 100].map((bps) => (
                    <button
                      key={bps}
                      type="button"
                      onClick={() => setSlippageBps(bps)}
                      className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                        slippageBps === bps ? 'bg-white/[0.1] text-white' : 'text-zinc-500'
                      }`}
                    >
                      {(bps / 100).toFixed(1)}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span title="Priority fee + fast landing for volatile launches">Execution Speed</span>
                <div className="flex items-center gap-1">
                  {[
                    { id: 'Medium', label: 'Std' },
                    { id: 'High', label: 'Fast' },
                    { id: 'VeryHigh', label: 'Turbo' }
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPriorityTier?.(opt.id)}
                      title={opt.id === 'VeryHigh' ? 'Priority tip landing for volatile launches' : `Priority tier: ${opt.id}`}
                      className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                        priorityTier === opt.id ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span className="inline-flex items-center gap-1" title="Anti-sandwich priority routing">
                  <ShieldCheck className="w-3 h-3 text-emerald-400" />
                  <span>MEV Shield</span>
                </span>
                <button
                  type="button"
                  onClick={toggleMevShield}
                  className={`px-2 py-0.5 rounded font-bold cursor-pointer transition-colors ${
                    mevShield ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.06] text-zinc-400'
                  }`}
                >
                  {mevShield ? 'Protected' : 'Standard'}
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>Platform Fee ({platformConfig?.userFeeProfile?.tier || 'Bronze'})</span>
                <span className="text-zinc-300 font-semibold">
                  {quoteData?.feeBps ?? platformConfig?.userFeeProfile?.effectiveSwapFeeBps ?? platformConfig?.swapFeeBps ?? 0} bps
                </span>
              </div>
              {quoteData?.priceImpactPct !== undefined && (
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>Price Impact</span>
                  <span
                    className={
                      priceImpactPct >= 0.05
                        ? 'text-rose-400 font-bold'
                        : priceImpactPct > 0.01
                          ? 'text-amber-300 font-semibold'
                          : 'text-emerald-400'
                    }
                  >
                    {(priceImpactPct * 100).toFixed(2)}%
                  </span>
                </div>
              )}
            </>
          )}

          {quoteError && orderTab === 'market' && (
            <div className="text-[11px] text-rose-400">{quoteError}</div>
          )}
        </div>

        {selectedToken?.exchangeCode === 'HKEX' && selectedToken?.marketOpenNow === false && !isPreLaunch && (
          <div className="px-2.5 py-2 rounded-xl bitmae-surface text-zinc-400 text-[11px]">
            HKEX regular session is currently closed. On-chain liquidity may be thinner until market open.
          </div>
        )}

        {isLowLiquidityStock && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-200">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <div className="leading-snug">
              <span className="font-bold text-amber-300">
                Thin DEX Pool (${Math.round(Number(selectedToken.liquidity || 0)).toLocaleString('en-US')} LP)
              </span>
              <span> — swaps may experience high slippage.</span>
            </div>
          </div>
        )}

        {isSevereImpact && (
          <label className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2.5 flex items-start gap-2 text-[11px] text-rose-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={confirmHighImpact}
              onChange={(e) => setConfirmHighImpact(e.target.checked)}
              className="mt-0.5 accent-rose-500 cursor-pointer shrink-0"
            />
            <span className="leading-snug">
              I understand this swap has <strong className="text-rose-300">{(priceImpactPct * 100).toFixed(1)}% price impact</strong> due to limited on-chain liquidity.
            </span>
          </label>
        )}

        {isPreLaunch && (
          <div className="p-2.5 rounded-xl bitmae-surface text-zinc-300 space-y-1 text-[11px]">
            <div className="font-bold text-white">Pre-Launch Tokenized Stock</div>
            <p className="text-zinc-400 leading-relaxed">
              This mint is verified on-chain and awaiting its initial Solana DEX liquidity pool before swaps open.
            </p>
          </div>
        )}

        {/* Submit Button */}
        <button
          type="submit"
          disabled={
            submitting ||
            isPreLaunch ||
            isInsufficientBalance ||
            (isSevereImpact && !confirmHighImpact) ||
            (orderTab === 'market' && (!quoteData || quoteLoading) && isMainnet && wallet.isConnected)
          }
          className={`w-full py-3 rounded-xl font-extrabold text-xs uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50 flex items-center justify-center gap-2 ${
            isPreLaunch
              ? 'bg-white/[0.08] text-zinc-400 cursor-not-allowed'
              : !wallet.isConnected
                ? 'bg-zinc-100 hover:bg-white text-zinc-950'
                : isInsufficientBalance || (isSevereImpact && !confirmHighImpact)
                  ? 'bg-white/[0.08] text-zinc-400 cursor-not-allowed'
                  : side === 'BUY'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
                    : 'bg-rose-500 hover:bg-rose-400 text-white'
          }`}
        >
          {isPreLaunch ? (
            <span>Awaiting DEX Liquidity</span>
          ) : !wallet.isConnected ? (
            <>
              <Wallet className="w-3.5 h-3.5" />
              <span>Connect Wallet to Trade Spot</span>
            </>
          ) : isInsufficientBalance ? (
            <span>Insufficient {inputToken.symbol} Balance</span>
          ) : isSevereImpact && !confirmHighImpact ? (
            <span>Confirm High Impact ({(priceImpactPct * 100).toFixed(1)}%)</span>
          ) : submitting ? (
            <span>Confirm in Wallet...</span>
          ) : (
            <span>
              {orderTab === 'market'
                ? `${side === 'BUY' ? 'Buy' : 'Sell'} ${selectedToken.symbol}`
                : orderTab === 'limit'
                  ? `Place ${side === 'BUY' ? 'Buy' : 'Sell'} Limit Order`
                  : `Start ${dcaCount}x Recurring DCA`}
            </span>
          )}
        </button>

        <div className="text-[10px] text-zinc-500 text-center tabular-nums">
          Wallet holds <strong className="text-zinc-300">{selectedBalanceUi.toFixed(selectedToken.decimals >= 8 ? 4 : 2)} {selectedToken.symbol}</strong> · Non-custodial Solana settlement.
        </div>
      </form>
    </aside>
  );
};
