export const STOCK_REGIONS = [
  { id: 'ALL', label: 'All Stocks', shortLabel: 'All' },
  { id: 'US', label: 'US', shortLabel: 'US' },
  { id: 'PRE_IPO', label: 'Pre-IPO', shortLabel: 'Pre-IPO' },
  { id: 'HK', label: 'HK Stocks', shortLabel: 'HK' },
  { id: 'GLOBAL', label: 'Global (UK/EU)', shortLabel: 'Global' }
];

export function getStockRegionBadge(tok) {
  if (!tok || tok.assetClass !== 'stock') return '';
  if (tok.stockRegion === 'PRE_IPO' || String(tok.exchangeCode || '').toUpperCase() === 'PRE-IPO') {
    return 'Pre-IPO';
  }
  if (tok.stockRegion === 'HK' || String(tok.exchangeCode || '').toUpperCase() === 'HKEX') {
    return 'HKEX';
  }
  if (tok.stockRegion === 'GLOBAL') {
    const ex = String(tok.exchangeCode || '').toUpperCase();
    return ex && ex !== 'GLOBAL' ? ex : 'Global';
  }
  return 'US';
}

export function isLowLiquidityStockToken(tok) {
  return Boolean(
    tok?.assetClass === 'stock' &&
    Number(tok?.liquidity || 0) > 0 &&
    Number(tok?.liquidity || 0) < 5000
  );
}

export function isPreLaunchStockToken(tok) {
  return Boolean(
    tok?.isPreLaunch ||
    (tok?.assetClass === 'stock' &&
      tok?.isVerified &&
      !(Number(tok?.liquidity || 0) > 0) &&
      (Boolean(tok?.hasStockOraclePrice) || !(Number(tok?.usdPrice || 0) > 0)))
  );
}
