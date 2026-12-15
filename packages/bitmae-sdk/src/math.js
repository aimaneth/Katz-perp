/**
 * Deterministic JS mirror of `crates/bitmae-math` fixed-point formulas.
 * Used by SDK pre-trade calculators, <BitmaeTradeWidget />, and the Slab & Risk Inspector.
 */

export const PRICE_SCALE = 1_000_000;
export const SIZE_SCALE = 1_000_000;
export const HAIRCUT_SCALE = 1_000_000;
export const BPS_DIVISOR = 10_000;

export const WEIGHT_USDC = 1.0;
export const WEIGHT_SOL = 0.85;
export const WEIGHT_JITOSOL = 0.80;

export function evaluateCollateral({ usdc = 0, sol = 0, jitosol = 0 } = {}, { solPrice = 185, jitosolPrice = 200 } = {}) {
  const usdcUsd = Number(usdc || 0);
  const solRawUsd = Number(sol || 0) * Number(solPrice || 0);
  const jitoRawUsd = Number(jitosol || 0) * Number(jitosolPrice || 0);

  const solWeightedUsd = solRawUsd * WEIGHT_SOL;
  const jitosolWeightedUsd = jitoRawUsd * WEIGHT_JITOSOL;

  return {
    rawUsd: usdcUsd + solRawUsd + jitoRawUsd,
    weightedUsd: usdcUsd + solWeightedUsd + jitosolWeightedUsd,
    usdcUsd,
    solWeightedUsd,
    jitosolWeightedUsd
  };
}

export function computePositionPnl(sizeSigned, entryPrice, markPrice) {
  if (!sizeSigned || !entryPrice) return 0;
  return Number(sizeSigned) * (Number(markPrice) - Number(entryPrice));
}

export function computeHaircutRatio(vaultBalanceUsd, protectedPrincipalUsd, totalPositivePnlUsd) {
  const vault = Number(vaultBalanceUsd || 0);
  const principal = Number(protectedPrincipalUsd || 0);
  const posPnl = Number(totalPositivePnlUsd || 0);
  if (posPnl <= 0) return 1.0;
  const residual = Math.max(0, vault - principal);
  if (residual <= 0) return 0.0;
  return Math.min(1.0, residual / posPnl);
}

export function estimateLiquidationPrice({
  sizeSigned,
  entryPrice,
  collateralUsd,
  mmrBps = 250,
  closeFeeBps = 5
}) {
  const size = Number(sizeSigned || 0);
  const entry = Number(entryPrice || 0);
  const col = Math.max(0, Number(collateralUsd || 0));
  if (!size || !entry) return 0;
  const absSize = Math.abs(size);
  const rate = (Number(mmrBps) + Number(closeFeeBps)) / BPS_DIVISOR;
  const marginPerUnit = col / absSize;
  if (size > 0) {
    return Math.max(0, (entry - marginPerUnit) / Math.max(0.01, 1 - rate));
  }
  return Math.max(0, (entry + marginPerUnit) / (1 + rate));
}

export function quotePropAmm({
  oraclePrice,
  oracleConf = 0,
  netInventoryBase = 0,
  maxInventoryBase = 10_000,
  baseSpreadBps = 4,
  skewKBps = 40,
  confMultBps = 10_000,
  isBuy = true,
  sizeBase = 1
}) {
  const oracle = Number(oraclePrice || 0);
  if (oracle <= 0 || maxInventoryBase <= 0) {
    return { execPrice: oracle, totalSpreadBps: 0, skewBps: 0, confWideningBps: 0 };
  }
  const rawConfBps = (Number(oracleConf || 0) * BPS_DIVISOR) / oracle;
  const confWideningBps = (rawConfBps * confMultBps) / BPS_DIVISOR;

  const signedTrade = isBuy ? -Number(sizeBase || 0) : Number(sizeBase || 0);
  const midInventory = Number(netInventoryBase || 0) + signedTrade / 2;
  const util = Math.min(2.0, Math.abs(midInventory) / Number(maxInventoryBase));
  const skewMag = skewKBps * util * util;
  const skewBps = midInventory > 0 ? -skewMag : midInventory < 0 ? skewMag : 0;

  const halfSpreadBps = Number(baseSpreadBps) + confWideningBps;
  const signedOffsetBps = (isBuy ? halfSpreadBps : -halfSpreadBps) + skewBps;
  const clampedBps = Math.max(-5000, Math.min(5000, signedOffsetBps));
  const execPrice = Math.max(0.000001, oracle * (1 + clampedBps / BPS_DIVISOR));

  return {
    execPrice,
    totalSpreadBps: halfSpreadBps * 2,
    skewBps,
    confWideningBps
  };
}

export function estimateComputeUnits({ orderType = 'Market', usesSessionKey = true, viaEr = false } = {}) {
  if (viaEr) return 21_400;
  let cu = 24_800; // Pinocchio zero-copy Slab match baseline
  if (orderType === 'Market') cu += 3_600; // Prop-AMM CPI + return data
  if (usesSessionKey) cu += 1_150;
  return cu;
}

export function computeMarginHealth({
  weightedUsd = 0,
  warmingPnlUsd = 0,
  haircutRatio = 1,
  unrealizedPnl = 0,
  totalImrUsd = 0,
  totalMmrUsd = 0
} = {}) {
  const effWarming = Math.max(0, Number(warmingPnlUsd || 0)) * Math.min(1, Math.max(0, Number(haircutRatio ?? 1)));
  const equityUsd = Number(weightedUsd || 0) + effWarming + Number(unrealizedPnl || 0);
  const mmr = Math.max(0, Number(totalMmrUsd || 0));
  const imr = Math.max(0, Number(totalImrUsd || 0));
  return {
    equityUsd,
    initialMarginReqUsd: imr,
    maintenanceMarginReqUsd: mmr,
    marginRatioPct: mmr > 0 ? (equityUsd / mmr) * 100 : 100,
    isInitialHealthy: equityUsd >= imr,
    isLiquidatable: mmr > 0 && equityUsd < mmr
  };
}
