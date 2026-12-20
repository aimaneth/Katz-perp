const QUOTE_SYMBOLS = new Set(['USDC', 'USDT', 'USDG', 'PYUSD']);
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const DEFAULT_LEV_STEPS = [1, 2, 5, 10, 20, 50, 100];

function roundPriceByMagnitude(price) {
  const n = Number(price || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  let decimals = 2;
  if (n < 0.01) decimals = 6;
  else if (n < 1) decimals = 5;
  else if (n < 100) decimals = 3;
  return Number(n.toFixed(decimals));
}

export function calcPriceFromRoePct({ entryPrice, roePct, leverage = 1, isLong = true } = {}) {
  const entry = Number(entryPrice || 0);
  const roe = Number(roePct);
  const lev = Math.max(1, Number(leverage || 1));
  if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(roe)) return 0;
  const priceDeltaPct = roe / (lev * 100);
  const raw = isLong ? entry * (1 + priceDeltaPct) : entry * (1 - priceDeltaPct);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return roundPriceByMagnitude(raw);
}

export function estimateTpslOutcome({ entryPrice, targetPrice, sizeBase = 0, leverage = 1, isLong = true } = {}) {
  const entry = Number(entryPrice || 0);
  const target = Number(targetPrice || 0);
  const sz = Math.max(0, Number(sizeBase || 0));
  const lev = Math.max(1, Number(leverage || 1));
  if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(target) || target <= 0) return null;
  const signedDiff = isLong ? target - entry : entry - target;
  const pricePct = (signedDiff / entry) * 100;
  const roePct = pricePct * lev;
  const pnlUsd = sz > 0 ? signedDiff * sz : 0;
  return { pnlUsd, roePct, pricePct };
}

export function buildLeveragePresets(maxLev = 20) {
  const cap = Math.max(1, Math.floor(Number(maxLev || 1)));
  const set = new Set();
  for (const step of DEFAULT_LEV_STEPS) {
    if (step <= cap) set.add(step);
  }
  set.add(cap);
  const sorted = Array.from(set).sort((a, b) => a - b);
  if (sorted.length <= 6) return sorted;

  // Keep first (1) and last (cap), pick up to 4 evenly spaced intermediate values
  const middle = sorted.slice(1, -1);
  const keepCount = 4;
  const picked = [];
  for (let i = 0; i < keepCount; i++) {
    const idx = Math.round((i * (middle.length - 1)) / (keepCount - 1));
    picked.push(middle[idx]);
  }
  return [sorted[0], ...picked, sorted[sorted.length - 1]];
}

function getRowUsd(row) {
  if (!row) return 0;
  const sizeUsd = Number(row.sizeUsd);
  if (Number.isFinite(sizeUsd) && sizeUsd >= 0) return sizeUsd;
  return Number(row.price || 0) * Number(row.size || 0);
}

export function computeOrderBookStats(asks = [], bids = [], hovered = null) {
  const askList = Array.isArray(asks) ? asks : [];
  const bidList = Array.isArray(bids) ? bids : [];

  let askTotalUsd = 0;
  for (const row of askList) askTotalUsd += getRowUsd(row);
  let bidTotalUsd = 0;
  for (const row of bidList) bidTotalUsd += getRowUsd(row);

  const combined = askTotalUsd + bidTotalUsd;
  const bidPct = combined > 0 ? (bidTotalUsd / combined) * 100 : 50;
  const askPct = 100 - bidPct;

  let hoverSummary = null;
  if (hovered && Number.isInteger(hovered.index)) {
    const side = hovered.side === 'ask' ? 'ask' : hovered.side === 'bid' ? 'bid' : null;
    if (side === 'ask' && hovered.index >= 0 && hovered.index < askList.length) {
      const slice = askList.slice(hovered.index);
      let sumSize = 0;
      let sumUsd = 0;
      for (const row of slice) {
        const sz = Number(row?.size || 0);
        sumSize += sz;
        sumUsd += getRowUsd(row);
      }
      hoverSummary = {
        side: 'ask',
        levels: slice.length,
        sumSize,
        sumUsd,
        avgPrice: sumSize > 0 ? sumUsd / sumSize : 0
      };
    } else if (side === 'bid' && hovered.index >= 0 && hovered.index < bidList.length) {
      const slice = bidList.slice(0, hovered.index + 1);
      let sumSize = 0;
      let sumUsd = 0;
      for (const row of slice) {
        const sz = Number(row?.size || 0);
        sumSize += sz;
        sumUsd += getRowUsd(row);
      }
      hoverSummary = {
        side: 'bid',
        levels: slice.length,
        sumSize,
        sumUsd,
        avgPrice: sumSize > 0 ? sumUsd / sumSize : 0
      };
    }
  }

  return { bidTotalUsd, askTotalUsd, bidPct, askPct, hoverSummary };
}

function findTokenInCatalog(catalog, mint) {
  if (!mint || !Array.isArray(catalog)) return null;
  return catalog.find((t) => t && t.mint === mint) || null;
}

function isStableSymbol(sym) {
  return QUOTE_SYMBOLS.has(String(sym || '').toUpperCase());
}

export function describeSpotLimitOrder(order = {}, catalog = []) {
  const inTok = findTokenInCatalog(catalog, order.inputMint);
  const outTok = findTokenInCatalog(catalog, order.outputMint);
  const inSym = String(order.inputSymbol || inTok?.symbol || '').toUpperCase();
  const outSym = String(order.outputSymbol || outTok?.symbol || '').toUpperCase();

  const inIsStable = isStableSymbol(inSym);
  const outIsStable = isStableSymbol(outSym);
  const inIsSol = order.inputMint === SOL_MINT || inSym === 'SOL';
  const outIsSol = order.outputMint === SOL_MINT || outSym === 'SOL';

  // Spending stablecoin, or spending SOL for a non-stable token => BUY base token
  let side = 'SELL';
  if (inIsStable && !outIsStable) side = 'BUY';
  else if (!inIsStable && outIsStable) side = 'SELL';
  else if (inIsSol && !outIsStable && !outIsSol) side = 'BUY';
  else if (!inIsSol && outIsSol && !inIsStable) side = 'SELL';

  const makingUi = Number(order.makingAmountUi || 0);
  const takingUi = Number(order.takingAmountUi || 0);
  const remainingUi =
    order.remainingMakingAmountUi !== undefined && order.remainingMakingAmountUi !== null
      ? Number(order.remainingMakingAmountUi)
      : makingUi;

  const baseTok = side === 'BUY' ? outTok : inTok;
  const quoteTok = side === 'BUY' ? inTok : outTok;
  const baseSymbol = side === 'BUY' ? (order.outputSymbol || outTok?.symbol || '') : (order.inputSymbol || inTok?.symbol || '');
  const quoteSymbol = side === 'BUY' ? (order.inputSymbol || inTok?.symbol || '') : (order.outputSymbol || outTok?.symbol || '');

  const baseUi = side === 'BUY' ? takingUi : makingUi;
  const quoteUi = side === 'BUY' ? makingUi : takingUi;
  const quoteUsdPx = isStableSymbol(quoteSymbol) ? 1 : Number(quoteTok?.usdPrice || 0);
  const livePriceUsd = Number(baseTok?.usdPrice || 0);

  const targetPriceUsd = baseUi > 0 && quoteUi > 0 && quoteUsdPx > 0 ? (quoteUi * quoteUsdPx) / baseUi : 0;
  const distancePct =
    livePriceUsd > 0 && targetPriceUsd > 0 ? ((targetPriceUsd - livePriceUsd) / livePriceUsd) * 100 : null;

  let notionalUsd = 0;
  if (quoteUi > 0 && quoteUsdPx > 0) {
    notionalUsd = quoteUi * quoteUsdPx;
  } else if (baseUi > 0 && livePriceUsd > 0) {
    notionalUsd = baseUi * livePriceUsd;
  }

  const rawFilled = makingUi > 0 ? ((makingUi - remainingUi) / makingUi) * 100 : 0;
  const filledPct = Math.max(0, Math.min(100, Number.isFinite(rawFilled) ? rawFilled : 0));

  return {
    side,
    baseSymbol,
    quoteSymbol,
    targetPriceUsd,
    livePriceUsd,
    distancePct,
    notionalUsd,
    filledPct
  };
}

function formatFrequencyLabel(sec) {
  const s = Number(sec || 0);
  if (!Number.isFinite(s) || s <= 0) return '—';
  if (s >= 604_800 && s % 604_800 === 0) return `${s / 604_800}w`;
  if (s >= 86_400 && s % 86_400 === 0) return `${s / 86_400}d`;
  if (s >= 3_600) {
    const h = s / 3_600;
    return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
  }
  const m = Math.max(1, Math.round(s / 60));
  return `${m}m`;
}

function rawToUi(raw, decimals) {
  const num = Number(raw || 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const dec = Math.max(0, Math.min(18, Number(decimals ?? 6)));
  return num / Math.pow(10, dec);
}

export function describeSpotDcaOrder(order = {}, catalog = []) {
  const inTok = findTokenInCatalog(catalog, order.inputMint);
  const outTok = findTokenInCatalog(catalog, order.outputMint);
  const inDec = inTok?.decimals ?? 6;
  const outDec = outTok?.decimals ?? 6;

  const depositedUi = rawToUi(order.inDeposited, inDec);
  const usedUi = rawToUi(order.inUsed, inDec);
  const perCycleUi = rawToUi(order.inAmountPerCycle, inDec);
  const outReceivedUi = rawToUi(order.outReceived, outDec);

  const progressPct = depositedUi > 0 ? Math.min(100, Math.max(0, (usedUi / depositedUi) * 100)) : 0;
  const totalCycles = perCycleUi > 0 ? Math.max(1, Math.round(depositedUi / perCycleUi)) : 0;
  const completedCycles = perCycleUi > 0 ? Math.round(usedUi / perCycleUi) : 0;
  const frequencyLabel = formatFrequencyLabel(order.cycleFrequency);

  return {
    depositedUi,
    usedUi,
    perCycleUi,
    outReceivedUi,
    progressPct,
    totalCycles,
    completedCycles,
    frequencyLabel
  };
}
