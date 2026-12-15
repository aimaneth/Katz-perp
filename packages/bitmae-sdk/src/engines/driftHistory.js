import { address, getAddressEncoder, getProgramDerivedAddress } from '@solana/addresses';
import { BITMAE_MARKETS, getDriftMarketByIndex } from '../markets.js';

export const DRIFT_PROGRAM_ID = 'dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH';
export const DRIFT_DATA_API_URL = 'https://data.api.drift.trade';
export const DRIFT_SWIFT_URL = 'https://swift.drift.trade';

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const detail = json?.message || json?.error || json?.code || text || `HTTP ${res.status}`;
      const err = new Error(`Request error (${res.status}): ${detail}`);
      err.status = res.status;
      err.payload = json;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Workerd-compatible Drift user account PDA derivation (`["user", authority, subAccountIdLe16]`).
 */
export async function deriveDriftUserAccountPda(ownerAddress, subAccountId = 0) {
  const clean = String(ownerAddress || '').trim();
  if (!clean) {
    throw new Error('Wallet owner address is required to derive subaccount PDA.');
  }
  const owner = address(clean);
  const encoder = getAddressEncoder();
  const subBytes = new Uint8Array(2);
  new DataView(subBytes.buffer).setUint16(0, Number(subAccountId) & 0xffff, true);
  const [pda] = await getProgramDerivedAddress({
    programAddress: address(DRIFT_PROGRAM_ID),
    seeds: ['user', encoder.encode(owner), subBytes]
  });
  return String(pda);
}

function resolveMarketMeta(record) {
  const idx = record?.marketIndex !== undefined && record?.marketIndex !== null
    ? Number(record.marketIndex)
    : -1;
  if (Number.isInteger(idx) && idx >= 0) {
    const byIdx = getDriftMarketByIndex(idx);
    if (byIdx) return byIdx;
  }
  const nameRaw = String(record?.marketName || record?.symbol || record?.pair || '').toUpperCase().trim();
  if (nameRaw) {
    const byId = BITMAE_MARKETS.find((m) => m.id === nameRaw || `${m.symbol}-PERP` === nameRaw || m.symbol === nameRaw);
    if (byId) return byId;
  }
  return null;
}

function normalizeTs(rawTs) {
  if (!rawTs) return Date.now();
  const num = Number(rawTs);
  if (Number.isFinite(num) && num > 0) {
    return num > 1e12 ? Math.round(num) : Math.round(num * 1000);
  }
  const parsed = Date.parse(String(rawTs));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function normalizeDriftTradeRecord(record, userAccount) {
  const meta = resolveMarketMeta(record);
  const marketId = meta?.id || String(record?.marketName || `PERP-${record?.marketIndex ?? 0}`).toUpperCase();
  const isMakerOnly =
    Boolean(record?.maker) &&
    record.maker === userAccount &&
    record.taker !== userAccount;

  const rawDir = String(
    isMakerOnly
      ? (record?.makerOrderDirection || record?.direction || record?.side || '')
      : (record?.takerOrderDirection || record?.direction || record?.side || '')
  ).toLowerCase();
  const isLong = rawDir.includes('long') || rawDir === 'buy' || rawDir === 'bid';

  const sizeBase = Math.abs(
    Number(
      record?.baseAssetAmountFilled ??
        record?.baseAmount ??
        record?.sizeBase ??
        record?.size ??
        0
    )
  );
  const quoteAmount = Math.abs(
    Number(
      record?.quoteAssetAmountFilled ??
        record?.quoteAmount ??
        record?.notionalUsd ??
        0
    )
  );
  const explicitPrice = Number(record?.fillPrice ?? record?.price ?? record?.oraclePrice ?? 0);
  const price = explicitPrice > 0 ? explicitPrice : (sizeBase > 0 && quoteAmount > 0 ? quoteAmount / sizeBase : 0);
  const rawFee = Number(
    isMakerOnly
      ? (record?.makerFee ?? record?.fee ?? 0)
      : (record?.takerFee ?? record?.fee ?? 0)
  );
  const txSig = String(record?.txSig || record?.signature || record?.txSignature || '').trim();
  const recordId = String(record?.fillRecordId ?? record?.recordId ?? record?.id ?? '');

  return {
    id: recordId || `${txSig || 'fill'}-${record?.marketIndex ?? marketId}-${record?.ts ?? ''}`,
    marketId,
    pair: meta?.pair || marketId,
    marketIndex: Number.isFinite(Number(record?.marketIndex)) ? Number(record.marketIndex) : (meta?.driftMarketIndex ?? null),
    isLong,
    sizeBase,
    notionalUsd: quoteAmount > 0 ? quoteAmount : sizeBase * price,
    price,
    feeUsd: Math.abs(rawFee),
    feeSignedUsd: rawFee,
    role: isMakerOnly ? 'Maker' : 'Taker',
    lane: 'Mainnet Cross-Margin',
    txSig,
    explorerUrl: txSig ? `https://solscan.io/tx/${txSig}` : '',
    ts: normalizeTs(record?.ts ?? record?.blockTime ?? record?.createdAt)
  };
}

function normalizeDriftFundingRecord(record) {
  const meta = resolveMarketMeta(record);
  const marketId = meta?.id || String(record?.marketName || `PERP-${record?.marketIndex ?? 0}`).toUpperCase();
  const txSig = String(record?.txSig || record?.signature || '').trim();
  const paymentUsd = Number(record?.fundingPayment ?? record?.paymentUsd ?? record?.amountUsd ?? 0);
  return {
    id: String(record?.recordId ?? record?.id ?? `${txSig || 'fund'}-${marketId}-${record?.ts ?? ''}`),
    marketId,
    pair: meta?.pair || marketId,
    marketIndex: Number.isFinite(Number(record?.marketIndex)) ? Number(record.marketIndex) : (meta?.driftMarketIndex ?? null),
    fundingPaymentUsd: Number.isFinite(paymentUsd) ? paymentUsd : 0,
    marketFundingRate: Number(record?.marketFundingRate ?? record?.fundingRate ?? 0),
    baseAssetAmount: Number(record?.baseAssetAmount ?? 0),
    oraclePrice: Number(record?.oraclePrice ?? 0),
    txSig,
    explorerUrl: txSig ? `https://solscan.io/tx/${txSig}` : '',
    ts: normalizeTs(record?.ts ?? record?.blockTime ?? record?.createdAt)
  };
}

function extractRecords(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.records)) return payload.records;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.trades)) return payload.trades;
  if (Array.isArray(payload?.fundingPayments)) return payload.fundingPayments;
  return [];
}

/**
 * Fetches persisted Mainnet trade fills & hourly funding payments for a trader.
 */
export async function fetchDriftUserHistory(ownerOrUserPda, opts = {}) {
  const subAccountId = Number(opts.subAccountId ?? 0) || 0;
  const limit = Math.min(100, Math.max(1, Number(opts.limit ?? 50) || 50));
  const dataApiUrl = String(opts.dataApiUrl || DRIFT_DATA_API_URL).replace(/\/$/, '');

  const userAccount = opts.userAccount
    ? String(address(String(opts.userAccount).trim()))
    : await deriveDriftUserAccountPda(ownerOrUserPda, subAccountId);

  const [tradesRes, fundingRes] = await Promise.allSettled([
    fetchJsonWithTimeout(`${dataApiUrl}/user/${encodeURIComponent(userAccount)}/trades?limit=${limit}`, {}, opts.timeoutMs || 6500),
    fetchJsonWithTimeout(`${dataApiUrl}/user/${encodeURIComponent(userAccount)}/fundingPayments?limit=${limit}`, {}, opts.timeoutMs || 6500)
  ]);

  const trades = tradesRes.status === 'fulfilled'
    ? extractRecords(tradesRes.value)
        .map((r) => normalizeDriftTradeRecord(r, userAccount))
        .sort((a, b) => b.ts - a.ts)
    : [];

  const fundingPayments = fundingRes.status === 'fulfilled'
    ? extractRecords(fundingRes.value)
        .map((r) => normalizeDriftFundingRecord(r))
        .sort((a, b) => b.ts - a.ts)
    : [];

  const tradesErr = tradesRes.status === 'rejected' && tradesRes.reason?.status !== 404
    ? tradesRes.reason?.message || 'Trades history unavailable'
    : null;
  const fundingErr = fundingRes.status === 'rejected' && fundingRes.reason?.status !== 404
    ? fundingRes.reason?.message || 'Funding history unavailable'
    : null;

  return {
    ok: true,
    owner: String(ownerOrUserPda || '').trim() || null,
    userAccount,
    subAccountId,
    trades,
    fundingPayments,
    degraded: Boolean(tradesErr && fundingErr),
    warning: tradesErr || fundingErr || null
  };
}

/**
 * Proxies a signed Swift gasless Mainnet order payload to Drift Swift API.
 */
export async function submitSwiftOrderPayload(payload = {}, opts = {}) {
  const message = String(payload?.message || '').trim();
  const signature = String(payload?.signature || '').trim();
  const takerAuthority = String(payload?.taker_authority || payload?.takerAuthority || '').trim();
  const signingAuthority = String(payload?.signing_authority || payload?.signingAuthority || '').trim();
  const marketIndex = Number(payload?.market_index ?? payload?.marketIndex);
  const marketType = String(payload?.market_type || payload?.marketType || 'perp').trim() || 'perp';

  if (!message || !signature || !takerAuthority || !Number.isInteger(marketIndex) || marketIndex < 0) {
    const err = new Error('Missing required Swift order fields (market_index, message, signature, taker_authority).');
    err.status = 400;
    throw err;
  }

  const swiftUrl = String(opts.swiftUrl || DRIFT_SWIFT_URL).replace(/\/$/, '');
  const forwardBody = {
    market_type: marketType,
    market_index: marketIndex,
    message,
    signature,
    taker_authority: takerAuthority,
    ...(signingAuthority ? { signing_authority: signingAuthority } : {}),
    ...(payload?.uuid ? { uuid: String(payload.uuid) } : {}),
    ...(payload?.referrer ? { referrer: String(payload.referrer) } : {})
  };

  const response = await fetchJsonWithTimeout(
    `${swiftUrl}/orders`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(forwardBody)
    },
    opts.timeoutMs || 7000
  );

  return {
    ok: true,
    orderId: response?.uuid || response?.orderId || forwardBody.uuid || null,
    response
  };
}
