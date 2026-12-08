export function formatPrice(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return '0.00';
  if (n < 0.00001) return n.toFixed(7);
  if (n < 0.0001) return n.toFixed(6);
  if (n < 0.01) return n.toFixed(5);
  if (n < 1.5) return n.toFixed(4);
  if (n < 100) return n.toFixed(3);
  if (n < 10_000) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatUsd(val, decimals = 2) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '$0.00';
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;
}

export function formatSignedUsd(val, decimals = 2) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '$0.00';
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;
}

export function formatCompactUsd(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '$0';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

export function formatPercent(val, digits = 2) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return '0.00%';
  return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

export function truncatePubkey(key, left = 4, right = 4) {
  const s = String(key || '').trim();
  if (!s || s.length <= left + right + 2) return s || '—';
  return `${s.slice(0, left)}...${s.slice(-right)}`;
}

export function floorToDecimals(num, decimals = 2) {
  const f = Math.pow(10, decimals);
  return Math.floor(Number(num || 0) * f) / f;
}

/**
 * Formats an internal perp identifier (`SOL-PERP`) into user-facing `SOL/USDC` + `PERP` badge,
 * while preserving bounded outcome market IDs (`SOL-300-DEC`, `FED-CUT-DEC`) as `OUTCOME`.
 */
export function formatMarketDisplayPair(marketOrPair) {
  const raw =
    typeof marketOrPair === 'object' && marketOrPair
      ? String(marketOrPair.pair || marketOrPair.id || '').trim()
      : String(marketOrPair || '').trim();
  if (!raw) return { basePair: '—', badge: 'PERP' };
  if (raw.toUpperCase().endsWith('-SPOT')) {
    const base = raw.slice(0, -5);
    return { basePair: `${base}/USDC`, badge: 'SPOT' };
  }
  const isOutcome =
    (typeof marketOrPair === 'object' && marketOrPair?.marketKind === 1) ||
    (!raw.toUpperCase().endsWith('-PERP') && raw.includes('-'));

  if (isOutcome) {
    return { basePair: raw, badge: 'OUTCOME' };
  }
  const base = raw.toUpperCase().endsWith('-PERP') ? raw.slice(0, -5) : raw;
  const upperBase = base.toUpperCase();
  if (upperBase === 'EURUSD') {
    return { basePair: 'EUR/USD', badge: 'PERP' };
  }
  if (upperBase === 'USDJPY') {
    return { basePair: 'USD/JPY', badge: 'PERP' };
  }
  return { basePair: `${base}/USDC`, badge: 'PERP' };
}

export function formatPairText(marketOrPair) {
  const { basePair, badge } = formatMarketDisplayPair(marketOrPair);
  return badge === 'OUTCOME' ? basePair : `${basePair} ${badge}`;
}
