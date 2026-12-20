import React, { useState, useEffect, useMemo } from 'react';
import {
  comparePerpExecution,
  estimateComputeUnits,
  estimateLiquidationPrice,
  isDriftSupportedMarket,
  isJupiterSupportedMarket,
  quotePropAmm
} from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { formatCompactUsd, formatPairText, formatPrice, formatSignedUsd, formatUsd } from '../../lib/format';
import { buildScaledOrderLadder } from '../../lib/orderLadder';
import { buildLeveragePresets, calcPriceFromRoePct, estimateTpslOutcome } from '../../lib/tradingHelpers';
import { SlidersHorizontal, Zap } from 'lucide-react';

export const OrderEntry = ({ isSheet = false, embedded = false, initialSide = true, onClose = null }) => {
  const {
    markets,
    activeMarket,
    setActiveMarketId,
    prices,
    venueSnapshots,
    wallet,
    portfolioStats,
    livePositions,
    activeMarketLeverage,
    updateMarketLeverage,
    placeOrder,
    setIsConnectModalOpen,
    setIsSessionModalOpen,
    sessionKey,
    executionLane,
    setExecutionLane,
    isDelegatedEr,
    toggleEphemeralDelegation,
    networkStats,
    selectedLimitPrice,
    setSelectedLimitPrice,
    isMainnetLive,
    isMainnetDrift,
    isMainnetJupiter,
    mainnetVenue,
    setMainnetVenue,
    updateMarketMarginMode,
    driftAccount,
    mainnetDelegate,
    openDepositModal,
    switchClusterMode,
    jupiterPoolInfo,
    mainnetBalances,
    approveMainnetBuilder,
    platformConfig,
    pushToast
  } = useBitmae();

  const [isLong, setIsLong] = useState(initialSide);
  const [approvingBuilder, setApprovingBuilder] = useState(false);
  const [orderType, setOrderType] = useState('Market'); // 'Market' | 'Limit' | 'Stop' | 'TWAP'
  const [limitTif, setLimitTif] = useState('Gtc');
  const [sizeUnit, setSizeUnit] = useState('USD');
  const [sizeInput, setSizeInput] = useState('');
  const [limitPriceInput, setLimitPriceInput] = useState('');
  const [stopPriceInput, setStopPriceInput] = useState('');
  const [triggerPriceType, setTriggerPriceType] = useState('mark_price');
  const [twapMinutes, setTwapMinutes] = useState('15');
  const [scaleLowerInput, setScaleLowerInput] = useState('');
  const [scaleUpperInput, setScaleUpperInput] = useState('');
  const [scaleCount, setScaleCount] = useState('4');
  const [scaleSkew, setScaleSkew] = useState('flat');
  const [sliderPct, setSliderPct] = useState(0);
  const [reduceOnly, setReduceOnly] = useState(false);
  const [showTpSl, setShowTpSl] = useState(false);
  const [tpInput, setTpInput] = useState('');
  const [slInput, setSlInput] = useState('');
  const [showLevModal, setShowLevModal] = useState(false);
  const [draftLev, setDraftLev] = useState(activeMarketLeverage.leverage);
  const [collateralAsset, setCollateralAsset] = useState('USDC');
  const [slippageBps, setSlippageBps] = useState(100);
  const [submitting, setSubmitting] = useState(false);

  const isJupMarket = isJupiterSupportedMarket(activeMarket);
  const isDriftMarket = isDriftSupportedMarket(activeMarket);
  const isMainnetEngine = isMainnetDrift || isMainnetJupiter;
  const isMainnetSupported = isMainnetDrift ? isDriftMarket : isJupMarket;
  const mainnetCrossCount = useMemo(
    () => (markets || []).filter((m) => isDriftSupportedMarket(m)).length,
    [markets]
  );
  const maxLev = isMainnetDrift && isDriftMarket
    ? (activeMarket?.driftMaxLeverage || activeMarket?.maxLeverage || 20)
    : isMainnetJupiter && isJupMarket
      ? (activeMarket?.jupiterMaxLeverage || 100)
      : (activeMarket?.maxLeverage || 50);

  const levPresets = useMemo(() => buildLeveragePresets(maxLev), [maxLev]);
  const userFeeTier = platformConfig?.userFeeProfile?.tier || 'Bronze';
  const effectiveBuilderBps = Number(
    platformConfig?.userFeeProfile?.effectiveBuilderFeeBps ?? platformConfig?.baseBuilderFeeBps ?? 5
  );

  useEffect(() => {
    if (isSheet) setIsLong(initialSide);
  }, [isSheet, initialSide]);

  useEffect(() => {
    setDraftLev(Math.min(maxLev, activeMarketLeverage.leverage));
  }, [activeMarketLeverage.leverage, activeMarket?.id, maxLev]);

  useEffect(() => {
    setLimitPriceInput('');
    setStopPriceInput('');
    setScaleLowerInput('');
    setScaleUpperInput('');
    setTpInput('');
    setSlInput('');
    setSliderPct(0);
  }, [activeMarket?.id]);

  useEffect(() => {
    if (isMainnetJupiter && orderType !== 'Market') {
      setOrderType('Market');
    } else if (!isMainnetDrift && (orderType === 'Stop' || orderType === 'TWAP')) {
      setOrderType('Market');
    }
  }, [isMainnetJupiter, isMainnetDrift, orderType]);

  useEffect(() => {
    if (selectedLimitPrice && selectedLimitPrice > 0) {
      if (!isMainnetJupiter) setOrderType('Limit');
      setLimitPriceInput(String(selectedLimitPrice));
      setSelectedLimitPrice(null);
    }
  }, [selectedLimitPrice, setSelectedLimitPrice, isMainnetJupiter]);

  useEffect(() => {
    if (isSheet) return undefined;
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target;
      const tag = el?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      const key = String(e.key || '').toLowerCase();
      if (key === 'b') setIsLong(true);
      if (key === 's') setIsLong(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSheet]);

  const pData = prices[activeMarket?.id] || {};
  const markPrice = Number(pData.price || (activeMarket?.marketKind === 1 ? activeMarket.initialPrice : 0));
  const oraclePrice = Number(pData.oraclePrice || markPrice);
  const oracleConf = Number(pData.oracleConf || oraclePrice * 0.00025);
  const refPrice = !isMainnetJupiter && orderType === 'Limit' && Number(limitPriceInput) > 0
    ? Number(limitPriceInput)
    : !isMainnetJupiter && orderType === 'Stop' && Number(stopPriceInput) > 0
      ? Number(limitPriceInput) > 0 ? Number(limitPriceInput) : Number(stopPriceInput)
      : !isMainnetJupiter && orderType === 'Scale' && Number(scaleLowerInput) > 0 && Number(scaleUpperInput) > Number(scaleLowerInput)
        ? (Number(scaleLowerInput) + Number(scaleUpperInput)) / 2
        : markPrice;

  const rawNum = Number(sizeInput || 0);
  const sizeBase = sizeUnit === 'USD' ? (refPrice > 0 ? rawNum / refPrice : 0) : rawNum;
  const sizeUsd = sizeUnit === 'USD' ? rawNum : rawNum * refPrice;
  const lev = activeMarketLeverage.leverage;
  const marginReq = sizeUsd / Math.max(1, lev);

  const scalePreview = useMemo(() => {
    if (orderType !== 'Scale') return null;
    return buildScaledOrderLadder({
      totalSizeBase: sizeBase,
      lowerPrice: Number(scaleLowerInput || 0),
      upperPrice: Number(scaleUpperInput || 0),
      count: Number(scaleCount || 4),
      skew: scaleSkew,
      isLong,
      szDecimals: activeMarket?.szDecimals || 3,
      tickSize: activeMarket?.tickSize || 0
    });
  }, [orderType, sizeBase, scaleLowerInput, scaleUpperInput, scaleCount, scaleSkew, isLong, activeMarket?.szDecimals, activeMarket?.tickSize]);

  const propPreview = useMemo(
    () =>
      quotePropAmm({
        oraclePrice,
        oracleConf,
        netInventoryBase: pData.netInventoryBase || 0,
        maxInventoryBase: activeMarket?.maxInventoryBase || 10_000,
        baseSpreadBps: activeMarket?.baseSpreadBps || 4,
        skewKBps: activeMarket?.skewKBps || 40,
        confMultBps: activeMarket?.confMultBps || 10_000,
        isBuy: isLong,
        sizeBase: Math.max(0.01, sizeBase)
      }),
    [oraclePrice, oracleConf, pData.netInventoryBase, activeMarket, isLong, sizeBase]
  );

  const estLiqPrice = useMemo(() => {
    if (sizeBase <= 0 || refPrice <= 0) return 0;
    const col = isMainnetJupiter || (!isMainnetDrift && !activeMarketLeverage.isCross) ? marginReq : portfolioStats.availableBalance;
    return estimateLiquidationPrice({
      sizeSigned: isLong ? sizeBase : -sizeBase,
      entryPrice: refPrice,
      collateralUsd: col,
      mmrBps: activeMarket?.mmrBps || 250
    });
  }, [sizeBase, refPrice, isMainnetJupiter, isMainnetDrift, activeMarketLeverage.isCross, portfolioStats.availableBalance, marginReq, isLong, activeMarket?.mmrBps]);

  const estCu = estimateComputeUnits({
    orderType,
    usesSessionKey: sessionKey.active,
    viaEr: executionLane === 'ER' && isDelegatedEr
  });

  const venueCompare = useMemo(() => {
    if (!activeMarket || activeMarket.marketKind !== 0) return null;
    return comparePerpExecution({
      market: activeMarket,
      side: isLong ? 'LONG' : 'SHORT',
      sizeUsd: Math.max(100, sizeUsd || 1000),
      oraclePrice,
      oracleConf,
      netInventoryBase: pData.netInventoryBase || 0,
      liveVenues: venueSnapshots
    });
  }, [activeMarket, isLong, sizeUsd, oraclePrice, oracleConf, pData.netInventoryBase, venueSnapshots]);

  const handleSlider = (pct) => {
    setSliderPct(pct);
    if (pct === 0) {
      setSizeInput('');
      return;
    }
    const solPx = Number(prices['SOL-PERP']?.price || 0);
    const effectiveAvailUsd = isMainnetJupiter
      ? (collateralAsset === 'SOL' ? mainnetBalances.sol * solPx : mainnetBalances.usdc)
      : portfolioStats.availableBalance;
    const maxBuyPower = effectiveAvailUsd * Math.min(maxLev, lev) * 0.98;
    const targetUsd = (maxBuyPower * pct) / 100;
    if (sizeUnit === 'USD') {
      setSizeInput(targetUsd > 0 ? targetUsd.toFixed(2) : '');
    } else if (refPrice > 0) {
      setSizeInput((targetUsd / refPrice).toFixed(activeMarket?.szDecimals || 2));
    }
  };

  const currentPos = livePositions.find((p) => p.marketId === activeMarket?.id);

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    setSubmitting(true);
    try {
      if (orderType === 'Scale') {
        if (!scalePreview || scalePreview.rungs.length < 2) {
          pushToast('Invalid Scale Ladder', scalePreview?.error || 'Enter a valid lower/upper price range and order size.', 'error');
          return;
        }
        let placed = 0;
        for (const rung of scalePreview.rungs) {
          const ok = await placeOrder({
            marketId: activeMarket.id,
            isLong,
            orderType: 'Limit',
            tif: 'Gtc',
            sizeBase: rung.sizeBase,
            limitPrice: rung.price,
            leverage: Math.min(maxLev, lev),
            isCross: activeMarketLeverage.isCross,
            reduceOnly,
            collateralAsset,
            slippageBps
          });
          if (ok) placed++;
        }
        pushToast(
          placed === scalePreview.rungs.length ? 'Scaled Ladder Placed' : 'Partial Ladder Placed',
          `Placed ${placed}/${scalePreview.rungs.length} Limit orders · Avg $${formatPrice(scalePreview.avgPrice)}`,
          placed > 0 ? 'success' : 'error'
        );
        if (placed > 0 && isSheet && onClose) onClose();
        return;
      }

      const ok = await placeOrder({
        marketId: activeMarket.id,
        isLong,
        orderType,
        tif: limitTif,
        sizeBase,
        limitPrice: Number(limitPriceInput || 0),
        stopPrice: Number(stopPriceInput || 0),
        triggerPriceType,
        twapDurationSec: Math.max(30, Math.round(Number(twapMinutes || 15) * 60)),
        leverage: Math.min(maxLev, lev),
        isCross: activeMarketLeverage.isCross,
        reduceOnly,
        tpPrice: showTpSl && (orderType === 'Market' || orderType === 'Limit') ? Number(tpInput || 0) : 0,
        slPrice: showTpSl && (orderType === 'Market' || orderType === 'Limit') ? Number(slInput || 0) : 0,
        collateralAsset,
        slippageBps
      });
      if (ok && isSheet && onClose) onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      className={`${
        embedded || isSheet ? 'w-full' : 'w-[310px] xl:w-[324px] shrink-0 h-full bitmae-card rounded-xl'
      } flex flex-col select-none overflow-hidden text-xs`}
    >
      {/* Top Controls: Engine / Margin Mode / Leverage / Session */}
      <div className="p-3 space-y-2.5 bg-white/[0.015] relative">
        {isMainnetEngine ? (
          <div className="space-y-2">
            {isMainnetLive && (
              <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#0b0d13] text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => setMainnetVenue('pacifica-perps')}
                  className={`py-1.5 rounded-md cursor-pointer transition-colors ${
                    mainnetVenue !== 'jupiter-perps' ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  Cross-Margin · {mainnetCrossCount}
                </button>
                <button
                  type="button"
                  onClick={() => setMainnetVenue('jupiter-perps')}
                  className={`py-1.5 rounded-md cursor-pointer transition-colors ${
                    mainnetVenue === 'jupiter-perps' ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  100x Pool · 3
                </button>
              </div>
            )}
            <div className="flex items-center justify-between gap-1.5">
              {isMainnetDrift ? (
                <button
                  type="button"
                  onClick={() => updateMarketMarginMode(activeMarket.id, activeMarketLeverage.isCross)}
                  className="h-8 px-2.5 rounded-lg bitmae-surface text-[11px] font-semibold text-zinc-200 hover:text-white cursor-pointer"
                  title="Toggle Cross vs Isolated Margin"
                >
                  {activeMarketLeverage.isCross ? 'Cross' : 'Isolated'}
                </button>
              ) : (
                <div className="h-8 px-2.5 rounded-lg bitmae-surface text-[11px] font-semibold text-zinc-200 flex items-center flex-1 min-w-0">
                  <span className="truncate">Isolated Pool</span>
                </div>
              )}
              {isMainnetDrift && (
                <button
                  type="button"
                  onClick={() => setIsSessionModalOpen(true)}
                  className={`h-8 px-2.5 rounded-lg bitmae-surface font-semibold flex-1 flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    mainnetDelegate.active ? 'text-emerald-400 bg-white/[0.08]' : 'text-zinc-400 hover:text-white'
                  }`}
                  title="Zero-Gas 1-Click Agent Key"
                >
                  <Zap className="w-3 h-3" />
                  <span>{mainnetDelegate.active ? '1-Click On' : '1-Click Free'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowLevModal((v) => !v)}
                disabled={!isMainnetSupported}
                className="h-8 px-3 rounded-lg bitmae-surface text-zinc-100 hover:text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer tabular-nums disabled:opacity-50"
              >
                <SlidersHorizontal className="w-3 h-3 text-zinc-400" />
                <span>{Math.min(maxLev, lev)}x</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => updateMarketLeverage(activeMarket.id, lev, !activeMarketLeverage.isCross)}
                className="h-8 rounded-lg bitmae-surface text-zinc-200 hover:text-white font-semibold cursor-pointer"
              >
                {activeMarketLeverage.isCross ? 'Cross' : 'Isolated'}
              </button>

              <button
                type="button"
                onClick={() => setShowLevModal((v) => !v)}
                className="h-8 rounded-lg bitmae-surface text-zinc-100 hover:text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer tabular-nums"
              >
                <SlidersHorizontal className="w-3 h-3 text-zinc-400" />
                <span>{lev}x</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSessionModalOpen(true)}
                className={`h-8 rounded-lg bitmae-surface font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  sessionKey.active ? 'text-white bg-white/[0.08]' : 'text-zinc-400 hover:text-white'
                }`}
                title="1-Click Trade-Only SessionKey"
              >
                <Zap className="w-3 h-3" />
                <span>{sessionKey.active ? '1-Click On' : '1-Click'}</span>
              </button>
            </div>

            {/* Execution Lane Switcher: Solana L1 vs MagicBlock Ephemeral Rollup */}
            <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
              <span className="text-zinc-500">Execution Lane</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setExecutionLane('L1')}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    executionLane === 'L1' ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  Solana L1
                </button>
                <button
                  type="button"
                  onClick={() => (isDelegatedEr ? setExecutionLane('ER') : toggleEphemeralDelegation())}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    executionLane === 'ER' && isDelegatedEr ? 'bg-white/[0.1] text-white' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                  title="MagicBlock Ephemeral Rollup (~14ms gasless matching)"
                >
                  {isDelegatedEr ? 'MagicBlock ER' : 'Enable ER'}
                </button>
              </div>
            </div>
          </>
        )}

        {/* Inline Leverage Selector */}
        {showLevModal && (
          <div className="absolute top-12 left-3 right-3 bitmae-panel rounded-xl p-3 z-50 space-y-2.5 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">Adjust Leverage</span>
              <span className="font-extrabold text-zinc-100 tabular-nums">{draftLev}x</span>
            </div>
            <input
              type="range"
              min="1"
              max={maxLev}
              value={draftLev}
              onChange={(e) => setDraftLev(Number(e.target.value))}
              className="w-full accent-zinc-200 cursor-pointer"
            />
            <div className="flex flex-wrap gap-1 tabular-nums">
              {levPresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDraftLev(preset)}
                  className={`flex-1 min-w-[36px] py-1 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                    draftLev === preset
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'bitmae-surface text-zinc-400 hover:text-white'
                  }`}
                >
                  {preset}x
                </button>
              ))}
            </div>
            {draftLev >= 20 && (
              <p className="text-[10px] text-amber-300 leading-snug">
                High leverage tightens liquidation buffer.
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowLevModal(false)}
                className="px-2.5 py-1 rounded text-zinc-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  updateMarketLeverage(activeMarket.id, draftLev, activeMarketLeverage.isCross);
                  setShowLevModal(false);
                }}
                className="px-3 py-1 rounded bg-zinc-100 text-zinc-950 font-bold cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        )}
      </div>

      {isMainnetEngine && !isMainnetSupported ? (
        <div className="flex-1 p-3.5 flex flex-col justify-between space-y-4">
          <div className="bitmae-surface rounded-xl p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-white">
              {isMainnetJupiter && isDriftMarket
                ? `${formatPairText(activeMarket)} Trades on Cross-Margin Book`
                : `${formatPairText(activeMarket)} is on Devnet · Beta`}
            </div>
            <p className="text-[11px] leading-relaxed text-zinc-400">
              {isMainnetJupiter && isDriftMarket
                ? `${formatPairText(activeMarket)} is available live on the ${mainnetCrossCount}-market Cross-Margin Book. The 100x Instant Pool supports SOL/USDC, BTC/USDC, and ETH/USDC PERP.`
                : isMainnetDrift
                  ? `Mainnet Live supports ${mainnetCrossCount} continuous perpetual markets. Switch to Devnet · Beta to trade [0, $1.00] bounded outcome contracts.`
                  : `100x Instant Pool supports SOL/USDC, BTC/USDC, and ETH/USDC PERP. Switch to Cross-Margin for ${mainnetCrossCount} markets or Devnet for bounded outcomes.`}
            </p>
            <div className="grid grid-cols-1 gap-2 pt-1">
              {isMainnetJupiter && isDriftMarket && (
                <button
                  type="button"
                  onClick={() => setMainnetVenue('pacifica-perps')}
                  className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs cursor-pointer transition-colors"
                >
                  Trade {formatPairText(activeMarket)} on Cross-Margin
                </button>
              )}
              {!isDriftMarket && (
                <button
                  type="button"
                  onClick={() => switchClusterMode('devnet')}
                  className="w-full py-2.5 rounded-xl bitmae-surface hover:bg-white/[0.08] text-zinc-100 font-bold text-xs cursor-pointer transition-colors"
                >
                  Switch to Devnet · Beta
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveMarketId('SOL-PERP')}
                className="w-full py-2 rounded-xl bitmae-surface text-zinc-200 hover:text-white font-semibold text-xs cursor-pointer transition-colors"
              >
                Trade SOL/USDC on Mainnet
              </button>
            </div>
          </div>
        </div>
      ) : (
      /* Form Body */
      <form onSubmit={onSubmit} className="flex-1 overflow-y-auto thin-scrollbar p-3 space-y-3">
        {/* Market / Limit Tabs (or Pay With Collateral in Wallet-Pay Mode) */}
        {isMainnetJupiter ? (
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-500">Pay Collateral With</span>
            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-[#0e1017]">
              {['USDC', 'SOL'].map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    setCollateralAsset(sym);
                    setSliderPct(0);
                  }}
                  className={`px-3 py-1 rounded-md font-bold cursor-pointer transition-colors ${
                    collateralAsset === sym ? 'bg-white/[0.11] text-white' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className={`grid ${isMainnetDrift ? 'grid-cols-5 text-[11px]' : 'grid-cols-3'} p-1 rounded-xl bg-[#0e1017]`}>
            {(isMainnetDrift ? ['Market', 'Limit', 'Scale', 'Stop', 'TWAP'] : ['Market', 'Limit', 'Scale']).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setOrderType(t)}
                className={`py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
                  orderType === t ? 'bg-white/[0.09] text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        )}

        {/* Buy / Long vs Sell / Short */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setIsLong(true)}
            className={`py-2.5 rounded-xl font-extrabold uppercase tracking-wider cursor-pointer transition-colors ${
              isLong ? 'bg-emerald-500 text-zinc-950' : 'bitmae-surface text-zinc-400 hover:text-white'
            }`}
          >
            Buy / Long
          </button>
          <button
            type="button"
            onClick={() => setIsLong(false)}
            className={`py-2.5 rounded-xl font-extrabold uppercase tracking-wider cursor-pointer transition-colors ${
              !isLong ? 'bg-rose-500 text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
            }`}
          >
            Sell / Short
          </button>
        </div>

        {/* Available & Position */}
        <div className="space-y-1 text-[11px] tabular-nums">
          <div className="flex items-center justify-between text-zinc-400">
            <span>
              {isMainnetJupiter
                ? `Wallet ${collateralAsset}`
                : isMainnetDrift
                  ? 'Available Cross-Margin'
                  : 'Available Weighted Margin'}
            </span>
            <span className="font-bold text-zinc-100">
              {isMainnetJupiter
                ? collateralAsset === 'SOL'
                  ? `${mainnetBalances.sol.toFixed(4)} SOL${prices['SOL-PERP']?.price > 0 ? ` (${formatUsd(mainnetBalances.sol * Number(prices['SOL-PERP'].price))})` : ''}`
                  : formatUsd(mainnetBalances.usdc)
                : formatUsd(portfolioStats.availableBalance)}
            </span>
          </div>
          <div className="flex items-center justify-between text-zinc-400">
            <span>Current Position</span>
            <span className={`font-semibold ${currentPos ? (currentPos.isLong ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-500'}`}>
              {currentPos
                ? `${currentPos.isLong ? 'Long' : 'Short'} ${currentPos.sizeBase.toFixed(activeMarket?.szDecimals || 2)} ${activeMarket?.symbol}`
                : `0.00 ${activeMarket?.symbol}`}
            </span>
          </div>
        </div>

        {/* Limit Price + TIF */}
        {orderType === 'Limit' && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between bitmae-input px-3 py-2.5 rounded-xl">
              <span className="text-zinc-400 shrink-0">Limit Price</span>
              <input
                type="number"
                step="any"
                value={limitPriceInput}
                onChange={(e) => setLimitPriceInput(e.target.value)}
                placeholder={formatPrice(markPrice)}
                className="bg-transparent text-white font-bold text-sm text-right w-full px-2 focus:outline-none tabular-nums"
              />
              <button
                type="button"
                onClick={() => setLimitPriceInput(String(markPrice))}
                className="text-zinc-300 hover:text-white font-semibold cursor-pointer pl-1"
              >
                Mid
              </button>
            </div>
            <div className="flex items-center justify-between px-1 text-[10px] text-zinc-400">
              <span>Time In Force</span>
              <div className="flex items-center gap-1">
                {[
                  { id: 'Gtc', label: 'GTC' },
                  { id: 'Alo', label: 'ALO' },
                  { id: 'Ioc', label: 'IOC' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLimitTif(opt.id)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      limitTif === opt.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Stop Trigger + Optional Limit Price */}
        {orderType === 'Stop' && isMainnetDrift && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between bitmae-input px-3 py-2.5 rounded-xl">
              <span className="text-zinc-400 shrink-0">Trigger Price</span>
              <input
                type="number"
                step="any"
                value={stopPriceInput}
                onChange={(e) => setStopPriceInput(e.target.value)}
                placeholder={formatPrice(markPrice)}
                className="bg-transparent text-white font-bold text-sm text-right w-full px-2 focus:outline-none tabular-nums"
              />
              <button
                type="button"
                onClick={() => setStopPriceInput(String(markPrice))}
                className="text-zinc-300 hover:text-white font-semibold cursor-pointer pl-1"
              >
                Mid
              </button>
            </div>
            <div className="flex items-center justify-between px-1 text-[10px] text-zinc-400">
              <span>Trigger Price Source</span>
              <div className="flex items-center gap-1">
                {[
                  { id: 'mark_price', label: 'Mark' },
                  { id: 'last_trade_price', label: 'Last' },
                  { id: 'mid_price', label: 'Mid' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTriggerPriceType(opt.id)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      triggerPriceType === opt.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between bitmae-input px-3 py-2 rounded-xl">
              <span className="text-zinc-400 shrink-0 text-[11px]">Limit Price</span>
              <input
                type="number"
                step="any"
                value={limitPriceInput}
                onChange={(e) => setLimitPriceInput(e.target.value)}
                placeholder="Market on trigger"
                className="bg-transparent text-white font-semibold text-xs text-right w-full px-2 focus:outline-none tabular-nums placeholder-zinc-500"
              />
              <span className="text-[10px] font-semibold text-zinc-400 shrink-0">
                {Number(limitPriceInput) > 0 ? 'Stop-Limit' : 'Stop-Market'}
              </span>
            </div>
          </div>
        )}

        {/* TWAP Duration & Slippage Controls */}
        {orderType === 'TWAP' && isMainnetDrift && (
          <div className="bitmae-surface rounded-xl p-2.5 space-y-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-400">Duration (min)</span>
              <div className="flex items-center gap-1">
                {[
                  { m: '5', label: '5m' },
                  { m: '15', label: '15m' },
                  { m: '30', label: '30m' },
                  { m: '60', label: '1h' },
                  { m: '240', label: '4h' }
                ].map((opt) => (
                  <button
                    key={opt.m}
                    type="button"
                    onClick={() => setTwapMinutes(opt.m)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      twapMinutes === opt.m ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={twapMinutes}
                  onChange={(e) => setTwapMinutes(e.target.value)}
                  className="w-12 bitmae-input px-1.5 py-0.5 rounded text-right text-white font-bold tabular-nums text-[11px]"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="text-zinc-400">Sub-Order Max Slippage</span>
              <div className="flex items-center gap-1">
                {[
                  { bps: 50, label: '0.5%' },
                  { bps: 100, label: '1.0%' },
                  { bps: 200, label: '2.0%' }
                ].map((opt) => (
                  <button
                    key={opt.bps}
                    type="button"
                    onClick={() => setSlippageBps(opt.bps)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      slippageBps === opt.bps ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
              {(() => {
              const durSec = Math.max(30, Math.round(Number(twapMinutes || 15) * 60));
              const slices = Math.max(1, Math.floor(durSec / 30) + 1);
              const perSlice = sizeBase > 0 ? sizeBase / slices : 0;
              return (
                <div className="text-[10px] text-zinc-500 flex items-center justify-between tabular-nums">
                  <span>~{slices} market slices (~30s interval)</span>
                  {perSlice > 0 && (
                    <span className="text-zinc-300 font-semibold">
                      ~{perSlice.toFixed(Math.max(2, activeMarket?.szDecimals || 2))} {activeMarket?.symbol}/slice
                    </span>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* Scaled Ladder Controls */}
        {orderType === 'Scale' && (
          <div className="bitmae-surface rounded-xl p-2.5 space-y-2 text-[11px] tabular-nums">
            <div className="flex items-center justify-between">
              <span className="text-zinc-400 font-semibold">Price Range Ladder</span>
              <button
                type="button"
                onClick={() => {
                  if (!(markPrice > 0)) return;
                  const lo = isLong ? markPrice * 0.95 : markPrice * 1.005;
                  const hi = isLong ? markPrice * 0.995 : markPrice * 1.05;
                  const dec = markPrice < 1 ? 4 : markPrice < 100 ? 3 : 2;
                  setScaleLowerInput(lo.toFixed(dec));
                  setScaleUpperInput(hi.toFixed(dec));
                }}
                className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
              >
                Auto Range
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <div className="bitmae-input px-2.5 py-1.5 rounded-lg space-y-0.5">
                <div className="text-[9px] text-zinc-500 uppercase">Lower Price</div>
                <input
                  type="number"
                  step="any"
                  value={scaleLowerInput}
                  onChange={(e) => setScaleLowerInput(e.target.value)}
                  placeholder={markPrice > 0 ? formatPrice(markPrice * 0.95) : '0.00'}
                  className="w-full bg-transparent text-white font-bold focus:outline-none"
                />
              </div>
              <div className="bitmae-input px-2.5 py-1.5 rounded-lg space-y-0.5">
                <div className="text-[9px] text-zinc-500 uppercase">Upper Price</div>
                <input
                  type="number"
                  step="any"
                  value={scaleUpperInput}
                  onChange={(e) => setScaleUpperInput(e.target.value)}
                  placeholder={markPrice > 0 ? formatPrice(markPrice * 1.02) : '0.00'}
                  className="w-full bg-transparent text-white font-bold focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-zinc-400">Rungs</span>
                <input
                  type="number"
                  min="2"
                  max="10"
                  value={scaleCount}
                  onChange={(e) => setScaleCount(e.target.value)}
                  className="w-12 bitmae-input px-1.5 py-0.5 rounded text-center text-white font-bold"
                />
              </div>

              <div className="flex items-center gap-1 text-[10px]">
                {[
                  { id: 'flat', label: 'Flat' },
                  { id: 'desc', label: 'Low↑' },
                  { id: 'asc', label: 'High↑' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScaleSkew(opt.id)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      scaleSkew === opt.id ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {scalePreview?.rungs?.length >= 2 && (
              <div className="pt-1 border-t border-white/[0.06] flex items-center justify-between text-[10px] text-zinc-400">
                <span>{scalePreview.rungs.length} Limit Rungs</span>
                <span className="text-zinc-200 font-bold">Avg ${formatPrice(scalePreview.avgPrice)}</span>
              </div>
            )}
          </div>
        )}

        {/* Size Input */}
        <div className="space-y-1">
          <div className="flex items-center justify-between bitmae-input px-3 py-2.5 rounded-xl">
            <span className="text-zinc-400 shrink-0">Size</span>
            <input
              type="number"
              step="any"
              value={sizeInput}
              onChange={(e) => {
                setSizeInput(e.target.value);
                setSliderPct(0);
              }}
              placeholder="0.00"
              className="bg-transparent text-white font-bold text-base text-right w-full px-2 focus:outline-none tabular-nums"
            />
            <button
              type="button"
              onClick={() => setSizeUnit((u) => (u === 'USD' ? 'BASE' : 'USD'))}
              className="px-2 py-1 rounded-md bg-white/[0.06] text-[11px] font-bold text-zinc-200 cursor-pointer shrink-0"
            >
              {sizeUnit === 'USD' ? 'USD' : activeMarket?.symbol}
            </button>
          </div>
          {rawNum > 0 && refPrice > 0 && (
            <div className="text-right text-[10px] text-zinc-500 tabular-nums px-1">
              {sizeUnit === 'USD'
                ? `≈ ${sizeBase.toFixed(activeMarket?.szDecimals || 2)} ${activeMarket?.symbol}`
                : `≈ ${formatUsd(sizeUsd)}`}
            </div>
          )}
        </div>

        {/* Size Slider */}
        <div className="space-y-1.5">
          <input
            type="range"
            min="0"
            max="100"
            value={sliderPct}
            onChange={(e) => handleSlider(Number(e.target.value))}
            className="w-full accent-zinc-200 cursor-pointer h-1.5"
          />
          <div className="grid grid-cols-5 gap-1">
            {[0, 25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => handleSlider(pct)}
                className={`py-1 rounded-lg text-[10px] font-semibold cursor-pointer ${
                  sliderPct === pct ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>

        {/* Slippage (Mainnet) or Checkboxes (Devnet Slab) */}
        {isMainnetJupiter ? (
          <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-0.5">
            <span>Max Slippage</span>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0e1017]">
              {[
                { bps: 50, label: '0.5%' },
                { bps: 100, label: '1.0%' },
                { bps: 200, label: '2.0%' }
              ].map((opt) => (
                <button
                  key={opt.bps}
                  type="button"
                  onClick={() => setSlippageBps(opt.bps)}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    slippageBps === opt.bps ? 'bg-white/[0.11] text-white' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-zinc-400 pt-0.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={reduceOnly}
                onChange={(e) => setReduceOnly(e.target.checked)}
                className="accent-zinc-200 rounded"
              />
              <span>Reduce Only</span>
            </label>
            {(orderType === 'Market' || orderType === 'Limit') && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showTpSl}
                  onChange={(e) => setShowTpSl(e.target.checked)}
                  className="accent-zinc-200 rounded"
                />
                <span>TP / SL</span>
              </label>
            )}
          </div>
        )}

        {!isMainnetJupiter && showTpSl && (orderType === 'Market' || orderType === 'Limit') && (
          <div className="bitmae-surface rounded-xl p-2.5 space-y-2 text-[11px] tabular-nums">
            {(() => {
              const effLev = Math.min(maxLev, lev);
              const tpOut = estimateTpslOutcome({
                entryPrice: refPrice,
                targetPrice: Number(tpInput || 0),
                sizeBase,
                leverage: effLev,
                isLong
              });
              const slOut = estimateTpslOutcome({
                entryPrice: refPrice,
                targetPrice: Number(slInput || 0),
                sizeBase,
                leverage: effLev,
                isLong
              });
              return (
                <>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-semibold text-zinc-400">Take Profit</span>
                      <div className="flex items-center gap-1">
                        {[25, 50, 100].map((roe) => (
                          <button
                            key={roe}
                            type="button"
                            onClick={() => {
                              const px = calcPriceFromRoePct({ entryPrice: refPrice, roePct: roe, leverage: effLev, isLong });
                              if (px > 0) setTpInput(String(px));
                            }}
                            className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-emerald-500/20 text-[9px] font-bold text-emerald-400 cursor-pointer"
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
                      placeholder="Take Profit $"
                      className="w-full bitmae-input px-2.5 py-1.5 rounded-lg text-xs text-white placeholder-zinc-500 tabular-nums"
                    />
                    {tpOut && (
                      <div className="flex items-center justify-between text-[10px] px-0.5">
                        <span className="text-zinc-500">Est. Profit</span>
                        <span className={tpOut.pnlUsd >= 0 && tpOut.roePct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                          {sizeBase > 0 ? `${formatSignedUsd(tpOut.pnlUsd)} ` : ''}
                          ({tpOut.roePct >= 0 ? '+' : ''}{tpOut.roePct.toFixed(1)}% ROE)
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1 pt-1 border-t border-white/[0.05]">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-semibold text-zinc-400">Stop Loss</span>
                      <div className="flex items-center gap-1">
                        {[-10, -25, -50].map((roe) => (
                          <button
                            key={roe}
                            type="button"
                            onClick={() => {
                              const px = calcPriceFromRoePct({ entryPrice: refPrice, roePct: roe, leverage: effLev, isLong });
                              if (px > 0) setSlInput(String(px));
                            }}
                            className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-rose-500/20 text-[9px] font-bold text-rose-400 cursor-pointer"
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
                      placeholder="Stop Loss $"
                      className="w-full bitmae-input px-2.5 py-1.5 rounded-lg text-xs text-white placeholder-zinc-500 tabular-nums"
                    />
                    {slOut && (
                      <div className="flex items-center justify-between text-[10px] px-0.5">
                        <span className="text-zinc-500">Est. Loss</span>
                        <span className={slOut.roePct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                          {sizeBase > 0 ? `${formatSignedUsd(slOut.pnlUsd)} ` : ''}
                          ({slOut.roePct >= 0 ? '+' : ''}{slOut.roePct.toFixed(1)}% ROE)
                        </span>
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {isMainnetDrift && wallet.isConnected && (!driftAccount.userExists || portfolioStats.availableBalance <= 0) && !reduceOnly && (
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => openDepositModal('deposit')}
              className="w-full py-2.5 rounded-xl bitmae-surface border border-white/[0.1] hover:bg-white/[0.08] text-zinc-100 font-bold text-xs cursor-pointer transition-colors"
            >
              Deposit USDC ($10 Min) to Trade
            </button>
            {isJupMarket && (
              <button
                type="button"
                onClick={() => setMainnetVenue('jupiter-perps')}
                className="w-full py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-[10px] font-semibold text-emerald-300 cursor-pointer transition-colors"
              >
                Or Trade From Wallet (100x Pool · No Deposit) →
              </button>
            )}
          </div>
        )}

        {isMainnetDrift && !reduceOnly && sizeUsd > 0 && sizeUsd < 10 && (
          <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-300 font-semibold flex items-center justify-between gap-2">
            <span>Min Cross-Margin order notional is $10.00 USD.</span>
            <button
              type="button"
              onClick={() => {
                setSliderPct(0);
                if (sizeUnit === 'USD') {
                  setSizeInput('10.00');
                } else if (refPrice > 0) {
                  setSizeInput((10.1 / refPrice).toFixed(Math.max(2, activeMarket?.szDecimals || 2)));
                } else {
                  setSizeUnit('USD');
                  setSizeInput('10.00');
                }
              }}
              className="px-2 py-0.5 rounded bg-amber-400 text-zinc-950 font-bold shrink-0 cursor-pointer"
            >
              Set $10 Min
            </button>
          </div>
        )}

        {isMainnetJupiter && wallet.isConnected && mainnetBalances.sol < 0.008 && (
          <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-300 font-semibold">
            Low SOL balance ({mainnetBalances.sol.toFixed(4)} SOL). Keep at least 0.01 SOL for Mainnet tx fees.
          </div>
        )}

        {isMainnetDrift && wallet.isConnected && driftAccount.userExists && driftAccount.builderStatus?.configured && !driftAccount.builderStatus?.builderApproved && (
          <div className="px-3 py-2.5 rounded-xl bitmae-surface space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-white">
                {driftAccount.builderStatus.needsFeeUpgrade ? 'Update Routing Fee Cap' : 'Enable Platform Routing'}
              </span>
              <button
                type="button"
                disabled={approvingBuilder}
                onClick={async () => {
                  setApprovingBuilder(true);
                  try {
                    await approveMainnetBuilder();
                  } finally {
                    setApprovingBuilder(false);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-[10px] cursor-pointer disabled:opacity-50 shrink-0"
              >
                {approvingBuilder ? 'Sign in Wallet...' : 'Authorize Once'}
              </button>
            </div>
            <p className="text-[10px] text-zinc-400 leading-relaxed">
              One free signature authorizes up to{' '}
              {(Number(driftAccount.builderStatus.maxFeeRate || 0.0005) * 10000).toFixed(1)} bps max routing (your tier:{' '}
              {Number(platformConfig?.userFeeProfile?.effectiveBuilderFeeBps ?? platformConfig?.baseBuilderFeeBps ?? 5).toFixed(1)} bps).
            </p>
          </div>
        )}

        {activeMarket?.isDelisted && isMainnetDrift && (
          <div className="px-2.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 leading-snug">
            <span className="font-bold text-amber-300">Market Delisted: </span>
            This perpetual market has been delisted from active order routing. New positions are disabled; use Reduce-Only or the Positions tab to close any remaining exposure.
          </div>
        )}

        {/* Primary Submit Button */}
        <button
          type="submit"
          disabled={
            submitting ||
            (isMainnetDrift && !reduceOnly && sizeUsd > 0 && sizeUsd < 10) ||
            (isMainnetDrift && activeMarket?.isDelisted && !reduceOnly)
          }
          className={`w-full py-3 rounded-xl font-extrabold text-xs uppercase tracking-wider cursor-pointer transition-colors disabled:opacity-50 ${
            !wallet.isConnected
              ? 'bg-zinc-100 text-zinc-950 hover:bg-white'
              : isLong
                ? 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
                : 'bg-rose-500 hover:bg-rose-400 text-white'
          }`}
        >
          {!wallet.isConnected
            ? 'Connect Wallet to Trade'
            : submitting
              ? isMainnetEngine
                ? 'Submitting Mainnet Order...'
                : 'Routing via Pinocchio...'
              : `${isLong ? 'Long' : 'Short'}${orderType === 'Scale' ? ` ${scaleCount || 4}x Scale` : orderType === 'Stop' ? ' Stop' : orderType === 'TWAP' ? ' TWAP' : ''} ${formatPairText(activeMarket)}${isMainnetEngine ? ' (Mainnet)' : ''}`}
        </button>

        {/* Pre-Trade Solana Telemetry */}
        <div className="pt-2 space-y-1.5 text-[11px] text-zinc-400 tabular-nums">
          <div className="flex justify-between">
            <span>Est. Liq. Price</span>
            <span className="text-zinc-200 font-semibold">{estLiqPrice > 0 ? `$${formatPrice(estLiqPrice)}` : '—'}</span>
          </div>
          <div className="flex justify-between">
            <span>Order Value</span>
            <span className="text-zinc-200 font-semibold">{sizeUsd > 0 ? formatUsd(sizeUsd) : '—'}</span>
          </div>
          <div className="flex justify-between">
            <span>{isMainnetJupiter ? `Margin Required (${collateralAsset})` : 'Margin Required'}</span>
            <span className="text-zinc-200 font-semibold">{marginReq > 0 ? formatUsd(marginReq) : '—'}</span>
          </div>
          {isMainnetJupiter ? (
            <>
              <div className="flex justify-between">
                <span>Available Liquidity ({isLong ? 'Long' : 'Short'})</span>
                <span className="text-zinc-200 font-semibold">
                  {jupiterPoolInfo
                    ? formatCompactUsd(isLong ? jupiterPoolInfo.longAvailableLiquidity : jupiterPoolInfo.shortAvailableLiquidity)
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Open Fee</span>
                <span className="text-zinc-200 font-semibold">
                  {jupiterPoolInfo ? `${jupiterPoolInfo.openFeePercent.toFixed(3)}%` : '0.060%'}
                </span>
              </div>
            </>
          ) : isMainnetDrift ? (
            <>
              <div className="flex justify-between">
                <span>Order Routing</span>
                <span className="text-zinc-200 font-semibold">
                  {mainnetDelegate.active ? '0-Gas Agent Signature' : 'Wallet Signature'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Fee Tier ({userFeeTier})</span>
                <span className="text-zinc-200 font-semibold">
                  0.04% / 0.015% + {effectiveBuilderBps.toFixed(1)} bps
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="flex justify-between">
                <span>Prop-AMM Spread (Skew+Conf)</span>
                <span className="text-zinc-200 font-semibold">{propPreview.totalSpreadBps.toFixed(1)} bps</span>
              </div>
              <div className="flex justify-between">
                <span>Est. Compute (Pinocchio)</span>
                <span className="text-zinc-200 font-semibold">~{estCu.toLocaleString()} CU</span>
              </div>
              <div className="flex justify-between">
                <span>Priority Fee ({networkStats.feeSource.split(' ')[0]})</span>
                <span className="text-zinc-200 font-semibold">{networkStats.priorityMicroLamports} µL/CU</span>
              </div>
            </>
          )}
        </div>

        {/* Desktop Account Margin Card */}
        {!isSheet && !isMainnetJupiter && (
          <div className="bitmae-surface rounded-xl p-2.5 space-y-2 text-[11px] tabular-nums">
            {(() => {
              const eq = Number(portfolioStats.equity || 0);
              const used = Number(portfolioStats.totalMarginUsed || 0);
              const avail = Number(portfolioStats.availableBalance || 0);
              const uPnl = Number(portfolioStats.unrealizedPnl || 0);
              const usagePct = eq > 0 ? Math.min(100, Math.max(0, (used / eq) * 100)) : 0;
              const status =
                usagePct >= 80
                  ? { label: 'High Risk', cls: 'bg-rose-500/15 text-rose-400', bar: 'bg-rose-400' }
                  : usagePct >= 50
                    ? { label: 'Watch', cls: 'bg-amber-500/15 text-amber-300', bar: 'bg-amber-400' }
                    : { label: 'Safe', cls: 'bg-emerald-500/15 text-emerald-400', bar: 'bg-emerald-400' };
              return (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-zinc-200">Margin Account</span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide ${status.cls}`}>
                      {status.label}
                    </span>
                  </div>

                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between text-zinc-400">
                      <span>Account Equity</span>
                      <span className="font-semibold text-zinc-100">{formatUsd(eq)}</span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Available Margin</span>
                      <span className="font-semibold text-zinc-100">{formatUsd(avail)}</span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Unrealized PnL</span>
                      <span className={`font-semibold ${uPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {formatSignedUsd(uPnl)}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] text-zinc-500">
                      <span>Margin Usage</span>
                      <span className="text-zinc-300 font-semibold">{usagePct.toFixed(1)}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${status.bar}`}
                        style={{ width: `${usagePct}%` }}
                      />
                    </div>
                  </div>

                  {wallet.isConnected ? (
                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => openDepositModal('deposit')}
                        className="py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-[11px] cursor-pointer transition-colors"
                      >
                        Deposit
                      </button>
                      <button
                        type="button"
                        onClick={() => openDepositModal('withdraw')}
                        className="py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 font-bold text-[11px] cursor-pointer transition-colors"
                      >
                        Withdraw
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsConnectModalOpen(true)}
                      className="w-full py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 font-bold text-[11px] cursor-pointer transition-colors"
                    >
                      Connect Wallet
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* Execution Benchmark Comparison (Devnet Beta only) */}
        {!isMainnetEngine && venueCompare && (
          <div className="bitmae-surface rounded-xl p-2.5 space-y-1.5 text-[10px] tabular-nums">
            <div className="flex items-center justify-between text-zinc-400">
              <span className="font-semibold text-zinc-200">
                Execution Compare (${Math.round(venueCompare.sizeUsd).toLocaleString()})
              </span>
              <span className="text-zinc-500">{venueCompare.source}</span>
            </div>
            <div className="space-y-1">
              {venueCompare.venues
                .filter((v) => v.id !== 'jupiter' && v.id !== 'drift')
                .map((v) => (
                <div key={v.id} className="flex items-center justify-between">
                  <span className={v.venue === venueCompare.bestVenue ? 'text-white font-bold' : 'text-zinc-400'}>
                    {v.venue}
                  </span>
                  <span className="text-zinc-500">{v.funding1hPct >= 0 ? `+${v.funding1hPct.toFixed(4)}%/h` : `${v.funding1hPct.toFixed(4)}%/h`}</span>
                  <span className={v.venue === venueCompare.bestVenue ? 'text-emerald-400 font-bold' : 'text-zinc-300'}>
                    ${v.totalCostUsd.toFixed(2)} ({v.totalBps.toFixed(1)}bps)
                  </span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between pt-1 border-t border-white/[0.04] text-zinc-400">
              <span>Best Route: <strong className="text-zinc-200">{venueCompare.bestVenue === 'Bitmae Slab' ? 'Bitmae Slab' : 'Ext Benchmark'}</strong></span>
              <span className="text-zinc-300">
                {venueCompare.bitmaeVsDriftUsd > 0 ? `Bitmae saves $${venueCompare.bitmaeVsDriftUsd.toFixed(2)} vs benchmark` : 'Live quote'}
              </span>
            </div>
          </div>
        )}
      </form>
      )}
    </aside>
  );
};
