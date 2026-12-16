function roundToTick(price, tickSize = 0) {
  const px = Number(price || 0);
  if (!Number.isFinite(px) || px <= 0) return 0;
  const tick = Number(tickSize || 0);
  if (Number.isFinite(tick) && tick > 0) {
    const decimals = (String(tick).split('.')[1] || '').length;
    return Number((Math.round(px / tick) * tick).toFixed(Math.min(8, decimals)));
  }
  const decimals = px < 0.01 ? 6 : px < 1 ? 4 : px < 100 ? 3 : 2;
  return Number(px.toFixed(decimals));
}

function roundSize(size, decimals = 3) {
  const dec = Math.max(0, Math.min(8, Number(decimals || 0)));
  const factor = Math.pow(10, dec);
  return Math.round(Number(size || 0) * factor) / factor;
}

/**
 * Builds an N-rung scaled limit order ladder across [lowerPrice, upperPrice].
 */
export function buildScaledOrderLadder({
  totalSizeBase = 0,
  lowerPrice = 0,
  upperPrice = 0,
  count = 4,
  skew = 'flat',
  isLong = true,
  szDecimals = 3,
  tickSize = 0
} = {}) {
  const size = Number(totalSizeBase || 0);
  const low = Number(lowerPrice || 0);
  const high = Number(upperPrice || 0);
  const n = Math.max(2, Math.min(10, Math.round(Number(count || 4))));

  if (!Number.isFinite(size) || size <= 0) {
    return { rungs: [], avgPrice: 0, totalSizeBase: 0, totalNotionalUsd: 0, error: 'Positive total order size required.' };
  }
  if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high <= 0 || low >= high) {
    return { rungs: [], avgPrice: 0, totalSizeBase: 0, totalNotionalUsd: 0, error: 'Lower price must be positive and strictly below upper price.' };
  }

  const cleanSkew = skew === 'asc' || skew === 'desc' ? skew : 'flat';
  const rawRungs = [];
  let weightSum = 0;

  for (let i = 0; i < n; i++) {
    const ratio = n > 1 ? i / (n - 1) : 0;
    const rawPx = low + (high - low) * ratio;
    const price = roundToTick(rawPx, tickSize);
    const weight =
      cleanSkew === 'asc'
        ? 1 + i * 0.5
        : cleanSkew === 'desc'
          ? 1 + (n - 1 - i) * 0.5
          : 1;
    weightSum += weight;
    rawRungs.push({ idx: i, price, weight });
  }

  let runningSize = 0;
  const dec = Math.max(0, Math.min(8, Number(szDecimals || 0)));
  const minStep = Math.pow(10, -dec);

  const sized = rawRungs.map((r, idx) => {
    let rungSize;
    if (idx === rawRungs.length - 1) {
      rungSize = roundSize(Math.max(0, size - runningSize), dec);
    } else {
      rungSize = roundSize((size * r.weight) / weightSum, dec);
      runningSize += rungSize;
    }
    return {
      index: idx + 1,
      price: r.price,
      sizeBase: rungSize,
      notionalUsd: rungSize * r.price
    };
  });

  // Ensure last rung never collapses negative or misses target sum cleanly
  const valid = sized.filter((r) => r.sizeBase >= minStep * 0.5 && r.price > 0);
  const sumSize = valid.reduce((s, r) => s + r.sizeBase, 0);
  const sumNotional = valid.reduce((s, r) => s + r.notionalUsd, 0);
  const avgPrice = sumSize > 0 ? sumNotional / sumSize : 0;

  // Order rungs closest to market first (Long -> high to low; Short -> low to high)
  const ordered = [...valid].sort((a, b) => (isLong ? b.price - a.price : a.price - b.price));

  return {
    rungs: ordered,
    avgPrice,
    totalSizeBase: roundSize(sumSize, dec),
    totalNotionalUsd: sumNotional,
    error: ordered.length < 2 ? 'Increase order size so every ladder rung is tradable.' : ''
  };
}
