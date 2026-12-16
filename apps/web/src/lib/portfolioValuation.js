export const ALLOCATION_PALETTE_DARK = ['#f4f4f5', '#34d399', '#38bdf8', '#fbbf24', '#a1a1aa', '#52525b'];
export const ALLOCATION_PALETTE_LIGHT = ['#18181b', '#059669', '#0284c7', '#d97706', '#71717a', '#a1a1aa'];

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function inferAssetClass(symbol, tok) {
  if (tok?.assetClass) return tok.assetClass;
  const upper = String(symbol || '').toUpperCase();
  if (upper === 'USDC' || upper === 'USDT') return 'stable';
  if (/X$/.test(upper) && tok?.standard === 'Token-2022') return 'stock';
  return 'crypto';
}

function resolveTokenUsdPrice(symbol, tok, prices, jitoPx) {
  const explicit = Number(tok?.usdPrice || 0);
  if (explicit > 0) return explicit;
  const upper = String(symbol || '').toUpperCase();
  if (upper === 'USDC' || upper === 'USDT') return 1;
  if (upper === 'JITOSOL') return jitoPx;
  return Number(prices?.[`${upper}-PERP`]?.price || 0);
}

/**
 * Computes CEX-style combined portfolio balances, per-asset rows, and allocations
 * across Spot wallet holdings and Perp cross-margin collateral without double counting.
 */
export function buildPortfolioSummary(input = {}) {
  const {
    isMainnetJupiter = false,
    portfolioStats = {},
    collateral = {},
    collateralValuation = {},
    mainnetBalances = {},
    spotBalances = {},
    prices = {},
    livePositions = [],
    isLight = false
  } = input;

  const palette = isLight ? ALLOCATION_PALETTE_LIGHT : ALLOCATION_PALETTE_DARK;
  const solPx = Number(prices?.['SOL-PERP']?.price || 0);
  const jitoPx = solPx * 1.08;

  const rawSpotHoldings = [];
  const nativeSolAmt = Number(spotBalances?.sol || mainnetBalances?.sol || 0);
  if (nativeSolAmt > 0) {
    rawSpotHoldings.push({
      id: `spot:${SOL_MINT}`,
      mint: SOL_MINT,
      symbol: 'SOL',
      name: 'Solana',
      standard: 'Native',
      account: 'spot',
      accountLabel: 'Spot',
      assetClass: 'crypto',
      amount: nativeSolAmt,
      usdPrice: solPx,
      usdValue: nativeSolAmt * solPx,
      change24h: prices?.['SOL-PERP']?.change24h ?? null,
      logoUrl: '',
      riskWeight: null,
      marginPowerUsd: 0,
      rawToken: null
    });
  }

  const seenMints = new Set(nativeSolAmt > 0 ? [SOL_MINT] : []);
  for (const tok of spotBalances?.tokens || []) {
    if (!tok) continue;
    const amount = Number(tok.amountUi || 0);
    if (!(amount > 0)) continue;
    const symbol = String(tok.symbol || 'TOKEN');
    const upper = symbol.toUpperCase();
    const usdPrice = resolveTokenUsdPrice(symbol, tok, prices, jitoPx);
    const change24h = tok.priceChange24h ?? prices?.[`${upper}-PERP`]?.change24h ?? null;
    const assetClass = inferAssetClass(symbol, tok);
    if (tok.mint) seenMints.add(tok.mint);
    rawSpotHoldings.push({
      id: `spot:${tok.mint || symbol}`,
      mint: tok.mint || symbol,
      symbol,
      name: tok.name || symbol,
      standard: tok.standard || 'SPL',
      account: 'spot',
      accountLabel: 'Spot',
      assetClass,
      amount,
      usdPrice,
      usdValue: amount * usdPrice,
      change24h,
      logoUrl: tok.logoUrl || '',
      riskWeight: null,
      marginPowerUsd: 0,
      rawToken: tok
    });
  }

  const fallbackUsdc = Number(mainnetBalances?.usdc || 0);
  if (!seenMints.has(USDC_MINT) && fallbackUsdc > 0) {
    rawSpotHoldings.push({
      id: `spot:${USDC_MINT}`,
      mint: USDC_MINT,
      symbol: 'USDC',
      name: 'USD Coin',
      standard: 'SPL',
      account: 'spot',
      accountLabel: 'Spot',
      assetClass: 'stable',
      amount: fallbackUsdc,
      usdPrice: 1,
      usdValue: fallbackUsdc,
      change24h: 0,
      logoUrl: '',
      riskWeight: null,
      marginPowerUsd: 0,
      rawToken: null
    });
  }

  const spotSorted = rawSpotHoldings
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.usdValue - a.usdValue || b.amount - a.amount);

  const rawPerpHoldings = isMainnetJupiter
    ? []
    : [
        {
          id: 'perp:USDC',
          mint: 'perp-usdc',
          symbol: 'USDC',
          name: 'USD Coin Collateral',
          standard: 'Cross Margin',
          account: 'perp',
          accountLabel: 'Perp Margin',
          assetClass: 'stable',
          amount: Math.max(0, Number(collateral?.usdc || 0)),
          usdPrice: 1,
          usdValue: Math.max(0, Number(collateral?.usdc || 0)),
          change24h: 0,
          logoUrl: '',
          riskWeight: '100%',
          marginPowerUsd: Math.max(0, Number(collateralValuation?.usdcUsd || 0)),
          rawToken: null
        },
        {
          id: 'perp:SOL',
          mint: 'perp-sol',
          symbol: 'SOL',
          name: 'Solana Collateral',
          standard: 'Cross Margin',
          account: 'perp',
          accountLabel: 'Perp Margin',
          assetClass: 'crypto',
          amount: Math.max(0, Number(collateral?.sol || 0)),
          usdPrice: solPx,
          usdValue: Math.max(0, Number(collateral?.sol || 0)) * solPx,
          change24h: prices?.['SOL-PERP']?.change24h ?? null,
          logoUrl: '',
          riskWeight: '85%',
          marginPowerUsd: Math.max(0, Number(collateralValuation?.solWeightedUsd || 0)),
          rawToken: null
        },
        {
          id: 'perp:jitoSOL',
          mint: 'perp-jitosol',
          symbol: 'jitoSOL',
          name: 'Jito Staked SOL',
          standard: 'Cross Margin',
          account: 'perp',
          accountLabel: 'Perp Margin',
          assetClass: 'crypto',
          amount: Math.max(0, Number(collateral?.jitosol || 0)),
          usdPrice: jitoPx,
          usdValue: Math.max(0, Number(collateral?.jitosol || 0)) * jitoPx,
          change24h: prices?.['SOL-PERP']?.change24h ?? null,
          logoUrl: '',
          riskWeight: '80%',
          marginPowerUsd: Math.max(0, Number(collateralValuation?.jitosolWeightedUsd || 0)),
          rawToken: null
        }
      ];

  const spotTotalUsd = spotSorted.reduce((s, r) => s + r.usdValue, 0);
  const perpEquityUsd = isMainnetJupiter
    ? Math.max(0, Number(portfolioStats?.totalMarginUsed || 0) + Number(portfolioStats?.unrealizedPnl || 0))
    : Math.max(0, Number(portfolioStats?.equity || 0));
  const totalBalanceUsd = spotTotalUsd + perpEquityUsd;

  const perpSharePct = totalBalanceUsd > 0 ? (perpEquityUsd / totalBalanceUsd) * 100 : 0;
  const spotSharePct = totalBalanceUsd > 0 ? (spotTotalUsd / totalBalanceUsd) * 100 : 0;

  const stampPct = (row) => ({
    ...row,
    allocPct: totalBalanceUsd > 0 ? (row.usdValue / totalBalanceUsd) * 100 : 0
  });

  const spotHoldings = spotSorted.map(stampPct);
  const perpHoldings = rawPerpHoldings.map(stampPct);
  const allHoldings = [...spotHoldings, ...perpHoldings.filter((r) => r.amount > 0)].sort(
    (a, b) => b.usdValue - a.usdValue || b.amount - a.amount
  );

  // Symbol-level asset allocations (top 5 + Other)
  const symbolTotals = new Map();
  for (const row of spotHoldings) {
    if (row.usdValue <= 0) continue;
    const key = row.symbol;
    const prev = symbolTotals.get(key) || { key, label: row.symbol, usdValue: 0 };
    prev.usdValue += row.usdValue;
    symbolTotals.set(key, prev);
  }
  let perpCollateralUsdSum = 0;
  for (const row of perpHoldings) {
    if (row.amount <= 0 || row.usdValue <= 0) continue;
    perpCollateralUsdSum += row.usdValue;
    const key = row.symbol;
    const prev = symbolTotals.get(key) || { key, label: row.symbol, usdValue: 0 };
    prev.usdValue += row.usdValue;
    symbolTotals.set(key, prev);
  }
  const extraPerpUsd = perpEquityUsd - perpCollateralUsdSum;
  if (extraPerpUsd > 0.01) {
    const prev = symbolTotals.get('USDC') || { key: 'USDC', label: 'USDC', usdValue: 0 };
    prev.usdValue += extraPerpUsd;
    symbolTotals.set('USDC', prev);
  }

  const sortedSymbols = Array.from(symbolTotals.values())
    .filter((entry) => entry.usdValue > 0)
    .sort((a, b) => b.usdValue - a.usdValue);

  const allocTotalUsd = sortedSymbols.reduce((s, item) => s + item.usdValue, 0);
  const topFive = sortedSymbols.slice(0, 5);
  const restSymbols = sortedSymbols.slice(5);
  if (restSymbols.length > 0) {
    topFive.push({
      key: 'OTHER',
      label: 'Other',
      usdValue: restSymbols.reduce((s, item) => s + item.usdValue, 0)
    });
  }

  const allocations = topFive.map((item, idx) => ({
    ...item,
    pct: allocTotalUsd > 0 ? (item.usdValue / allocTotalUsd) * 100 : 0,
    color: palette[idx % palette.length]
  }));

  let stableSpotUsd = 0;
  let stockSpotUsd = 0;
  let cryptoSpotUsd = 0;
  for (const row of spotHoldings) {
    if (row.assetClass === 'stable') stableSpotUsd += row.usdValue;
    else if (row.assetClass === 'stock') stockSpotUsd += row.usdValue;
    else cryptoSpotUsd += row.usdValue;
  }

  const categorySplit = [
    { id: 'perp', label: 'Perp Margin', usdValue: perpEquityUsd, color: palette[0] },
    { id: 'stable', label: 'Stablecoins', usdValue: stableSpotUsd, color: palette[1] },
    { id: 'crypto', label: 'Spot Crypto', usdValue: cryptoSpotUsd, color: palette[2] },
    { id: 'stock', label: 'Tokenized Stocks', usdValue: stockSpotUsd, color: palette[3] }
  ].map((b) => ({
    ...b,
    pct: totalBalanceUsd > 0 ? (b.usdValue / totalBalanceUsd) * 100 : 0
  }));

  return {
    totalBalanceUsd,
    perpEquityUsd,
    spotTotalUsd,
    unrealizedPnlUsd: Number(portfolioStats?.unrealizedPnl || 0),
    positionsNotionalUsd: Number(portfolioStats?.totalNotional || 0),
    openPositionsCount: Array.isArray(livePositions) ? livePositions.length : 0,
    perpSharePct,
    spotSharePct,
    spotHoldings,
    perpHoldings,
    allHoldings,
    allocations,
    categorySplit
  };
}
