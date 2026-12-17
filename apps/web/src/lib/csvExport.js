/**
 * Escapes a single CSV cell per RFC 4180 while neutralizing spreadsheet formula prefixes
 * on non-numeric strings (`=`, `@`, tab, CR, or non-numeric `+` / `-`).
 */
export function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : '';
  }
  let s = String(val);
  const first = s.charAt(0);
  const isSignedNumeric =
    (first === '-' || first === '+') && /^-?\+?(\d+\.?\d*|\.\d+)$/.test(s.trim());
  if (!isSignedNumeric && (first === '=' || first === '@' || first === '\t' || first === '\r' || first === '+' || first === '-')) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsvLines(headers, rows) {
  const headLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headLine, ...dataLines].join('\r\n');
}

export function buildPerpTradesCsv(trades = []) {
  const headers = [
    'Timestamp_ISO',
    'Market',
    'Side',
    'Order_Type',
    'Size_Base',
    'Price_USD',
    'Notional_USD',
    'Fee_USD',
    'Realized_PnL_USD',
    'Mode'
  ];
  const rows = (Array.isArray(trades) ? trades : []).filter(Boolean).map((t) => [
    new Date(Number(t.ts || Date.now())).toISOString(),
    String(t.pair || t.marketId || ''),
    String(t.side || (t.isLong ? 'LONG' : 'SHORT')),
    String(t.orderType || 'MARKET'),
    Number(t.sizeBase || 0),
    Number(t.price || 0),
    Number(t.notionalUsd ?? (Number(t.sizeBase || 0) * Number(t.price || 0))),
    Number(t.feeUsd ?? t.fee ?? 0),
    Number(t.pnlUsd ?? t.realizedPnl ?? t.pnl ?? 0),
    String(t.lane || t.mode || '')
  ]);
  return toCsvLines(headers, rows);
}

export function buildFundingCsv(funding = []) {
  const headers = ['Timestamp_ISO', 'Market', 'Side', 'Funding_Rate_Pct', 'Payment_USD'];
  const rows = (Array.isArray(funding) ? funding : []).filter(Boolean).map((fp) => [
    new Date(Number(fp.ts || Date.now())).toISOString(),
    String(fp.pair || fp.marketId || ''),
    String(fp.side || ''),
    Number(fp.fundingRatePct ?? fp.ratePct ?? 0),
    Number(fp.fundingPaymentUsd ?? fp.paymentUsd ?? fp.payout ?? 0)
  ]);
  return toCsvLines(headers, rows);
}

export function buildSpotSwapsCsv(swaps = []) {
  const headers = [
    'Timestamp_ISO',
    'Side',
    'Input_Symbol',
    'Input_Amount',
    'Output_Symbol',
    'Output_Amount',
    'Notional_USD',
    'Fee_Bps',
    'Fee_USD',
    'Verified',
    'Tx_Signature'
  ];
  const rows = (Array.isArray(swaps) ? swaps : []).filter(Boolean).map((s) => [
    new Date(Number(s.ts || s.createdAt || Date.now())).toISOString(),
    String(s.side || ''),
    String(s.inputSymbol || s.inputMint || ''),
    Number(s.inputAmountUi || 0),
    String(s.outputSymbol || s.outputMint || ''),
    Number(s.outputAmountUi || 0),
    Number(s.notionalUsd || 0),
    Number(s.feeBps || 0),
    Number(s.feeUsd || 0),
    s.verified ? 'true' : 'false',
    String(s.txSignature || '')
  ]);
  return toCsvLines(headers, rows);
}

export function buildWaitlistCsv(applicants = []) {
  const headers = [
    'Position',
    'Email',
    'Twitter_Handle',
    'Wallet',
    'Role',
    'Monthly_Volume_Band',
    'Primary_Venue',
    'Priority_Score',
    'Referrals_Count',
    'Referral_Code',
    'Referred_By',
    'Status',
    'Assigned_Invite_Code',
    'Joined_UTC'
  ];
  const rows = (Array.isArray(applicants) ? applicants : []).filter(Boolean).map((a, idx) => [
    Number(a.position ?? idx + 1),
    String(a.email || ''),
    String(a.twitterHandle || ''),
    String(a.wallet || ''),
    String(a.role || ''),
    String(a.monthlyVolumeBand || ''),
    String(a.primaryVenue || ''),
    Number(a.priorityScore || 0),
    Number(a.referralsCount || 0),
    String(a.referralCode || ''),
    String(a.referredByCode || ''),
    String(a.status || ''),
    String(a.assignedInviteCode || ''),
    a.createdAt ? new Date(Number(a.createdAt)).toISOString() : ''
  ]);
  return toCsvLines(headers, rows);
}

export function downloadCsvFile(csvText, filename = 'bitmae-export.csv') {
  if (!csvText || typeof document === 'undefined' || typeof Blob === 'undefined') return false;
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
