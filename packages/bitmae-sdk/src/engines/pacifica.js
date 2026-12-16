import { address, getAddressEncoder, getProgramDerivedAddress } from '@solana/addresses';
import { AccountRole } from '@solana/instructions';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  SYSTEM_PROGRAM_ID
} from '../clusters.js';
import { BITMAE_MARKETS, getPacificaMarketBySymbol, resolveDynamicMarket } from '../markets.js';
import { MAINNET_USDC_MINT } from './jupiterPerps.js';

export const PACIFICA_API_URL = 'https://api.pacifica.fi/api/v1';
export const PACIFICA_WS_URL = 'wss://ws.pacifica.fi/ws';

export const PACIFICA_PROGRAM_ID = 'PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH';
export const PACIFICA_CENTRAL_STATE = '9Gdmhq4Gv1LnNMp7aiS1HSVd7pNnXNMsbuXALCQRmGjY';
export const PACIFICA_VAULT = '72R843XwZxqWhsJceARQQTTbYtWy6Zw9et2YV4FpRHTa';

export const PACIFICA_ALLOWED_ACTIONS = new Set([
  '/orders/create_market',
  '/orders/create',
  '/orders/edit',
  '/orders/cancel',
  '/orders/cancel_all',
  '/orders/stop/create',
  '/orders/stop/cancel',
  '/orders/twap/create',
  '/orders/twap/cancel',
  '/positions/tpsl',
  '/account/leverage',
  '/account/margin',
  '/account/withdraw',
  '/agent/bind',
  '/agent/revoke',
  '/account/builder_codes/approve',
  '/account/builder_codes/revoke'
]);

const INTERVAL_MAP = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1D': '1d',
  '1d': '1d'
};

const INTERVAL_SEC = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400
};

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6500) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller?.signal
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const detail = json?.error || json?.message || json?.code || text || `HTTP ${res.status}`;
      const err = new Error(String(detail));
      err.status = res.status;
      err.payload = json;
      throw err;
    }
    return json;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Recursively sorts object keys alphabetically (exact parity with Pacifica Python/TS SDK canonical signing).
 */
export function sortJsonKeysRecursive(value) {
  if (Array.isArray(value)) {
    return value.map(sortJsonKeysRecursive);
  }
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const val = value[key];
      if (val !== undefined) {
        out[key] = sortJsonKeysRecursive(val);
      }
    }
    return out;
  }
  return value;
}

/**
 * Constructs canonical compact JSON string to sign for any Pacifica state-changing POST operation.
 */
export function preparePacificaMessage(header, payload = {}) {
  if (!header || !header.type || !header.timestamp || !header.expiry_window) {
    throw new Error('Pacifica signing header requires type, timestamp, and expiry_window.');
  }
  const combined = {
    type: String(header.type),
    timestamp: Number(header.timestamp),
    expiry_window: Number(header.expiry_window),
    data: payload || {}
  };
  return JSON.stringify(sortJsonKeysRecursive(combined));
}

/**
 * Snaps a floating value to a clean Pacifica tick_size or lot_size string without binary float artifacts.
 */
export function formatPacificaStep(value, stepSize, floorMode = false) {
  const num = Number(value);
  const step = Number(stepSize || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (!Number.isFinite(step) || step <= 0) return String(num);
  const stepStr = step.toFixed(12).replace(/\.?0+$/, '');
  const decimals = stepStr.includes('.') ? stepStr.split('.')[1].length : 0;
  const scaled = floorMode
    ? Math.floor((num + 1e-12) / step) * step
    : Math.round(num / step) * step;
  return scaled.toFixed(decimals).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

/**
 * Builds the Solana Mainnet USDC deposit instruction (`global:deposit`, min $10 USDC) in pure WebCrypto + @solana/addresses.
 */
export async function buildPacificaDepositIx({
  depositorAddress,
  amountUsdc,
  usdcMint = MAINNET_USDC_MINT,
  programId = PACIFICA_PROGRAM_ID,
  centralState = PACIFICA_CENTRAL_STATE,
  vault = PACIFICA_VAULT
}) {
  const cleanAddr = String(depositorAddress || '').trim();
  if (!cleanAddr) throw new Error('Depositor wallet address is required.');
  const amt = Number(amountUsdc);
  if (!Number.isFinite(amt) || amt < 10) {
    throw new Error('Minimum Mainnet Cross-Margin USDC deposit is $10.00 USDC.');
  }

  const owner = address(cleanAddr);
  const mintAddr = address(usdcMint);
  const tokenPid = address(SPL_TOKEN_PROGRAM_ID);
  const ataPid = address(ASSOCIATED_TOKEN_PROGRAM_ID);
  const progAddr = address(programId);
  const enc = getAddressEncoder();

  const [[userUsdcAta], [eventAuthority]] = await Promise.all([
    getProgramDerivedAddress({
      programAddress: ataPid,
      seeds: [enc.encode(owner), enc.encode(tokenPid), enc.encode(mintAddr)]
    }),
    getProgramDerivedAddress({
      programAddress: progAddr,
      seeds: [new TextEncoder().encode('__event_authority')]
    })
  ]);

  const discDigest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode('global:deposit'))
  );
  const data = new Uint8Array(16);
  data.set(discDigest.subarray(0, 8), 0);
  const rawUnits = BigInt(Math.round(amt * 1_000_000));
  new DataView(data.buffer).setBigUint64(8, rawUnits, true);

  return {
    programAddress: progAddr,
    accounts: [
      { address: owner, role: AccountRole.WRITABLE_SIGNER },
      { address: userUsdcAta, role: AccountRole.WRITABLE },
      { address: address(centralState), role: AccountRole.WRITABLE },
      { address: address(vault), role: AccountRole.WRITABLE },
      { address: tokenPid, role: AccountRole.READONLY },
      { address: ataPid, role: AccountRole.READONLY },
      { address: mintAddr, role: AccountRole.READONLY },
      { address: address(SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
      { address: eventAuthority, role: AccountRole.READONLY },
      { address: progAddr, role: AccountRole.READONLY }
    ],
    data
  };
}

export async function fetchPacificaInfo(opts = {}) {
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const json = await fetchJsonWithTimeout(`${baseUrl}/info`, {}, opts.timeoutMs || 5000);
  return Array.isArray(json?.data) ? json.data : [];
}

export async function fetchPacificaPrices(opts = {}) {
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const json = await fetchJsonWithTimeout(`${baseUrl}/info/prices`, {}, opts.timeoutMs || 5000);
  return Array.isArray(json?.data) ? json.data : [];
}

export async function fetchPacificaBook(symbol, opts = {}) {
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const sym = encodeURIComponent(String(symbol || 'SOL').trim());
  const json = await fetchJsonWithTimeout(`${baseUrl}/book?symbol=${sym}`, {}, opts.timeoutMs || 4000);
  return json?.data || null;
}

export async function fetchPacificaTrades(symbol, opts = {}) {
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const sym = encodeURIComponent(String(symbol || 'SOL').trim());
  const json = await fetchJsonWithTimeout(`${baseUrl}/trades?symbol=${sym}`, {}, opts.timeoutMs || 4000);
  return Array.isArray(json?.data) ? json.data : [];
}

export async function fetchPacificaKlines(symbol, interval = '1h', limit = 300, opts = {}) {
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const iv = INTERVAL_MAP[interval] || '1h';
  const sec = INTERVAL_SEC[iv] || 3600;
  const count = Math.min(500, Math.max(20, Number(limit || 300)));
  const beforeSec = Number(opts?.before || 0) > 0 ? Math.floor(Number(opts.before)) : 0;
  const endTimeMs = Number(opts?.endTime || 0) > 0
    ? Math.floor(Number(opts.endTime))
    : beforeSec > 0
      ? beforeSec * 1000 - 1
      : Date.now();
  const startTime = Math.max(0, endTimeMs - count * sec * 1000);
  const sym = encodeURIComponent(String(symbol || 'SOL').trim());
  const endParam = beforeSec > 0 || Number(opts?.endTime || 0) > 0 ? `&end_time=${endTimeMs}` : '';
  const json = await fetchJsonWithTimeout(
    `${baseUrl}/kline?symbol=${sym}&interval=${encodeURIComponent(iv)}&start_time=${startTime}${endParam}`,
    {},
    opts.timeoutMs || 4500
  );
  const rows = Array.isArray(json?.data) ? json.data : [];
  return beforeSec > 0 ? rows.filter((r) => Math.floor(Number(r?.t) / 1000) < beforeSec) : rows;
}

function classifyPacificaOrderType(ord) {
  const rawType = String(ord?.order_type || '').toLowerCase();
  if (rawType.includes('take_profit')) return 'TP';
  if (rawType.includes('stop_loss')) return 'SL';
  if (rawType.includes('stop_limit')) return 'STOP_LIMIT';
  if (rawType.includes('stop')) return 'STOP';
  return 'LIMIT';
}

/**
 * Fetches live account equity, collateral, positions, open orders, TWAPs, and builder approvals from Pacifica.
 */
export async function fetchPacificaAccountSnapshot(accountAddress, opts = {}) {
  const cleanAddr = String(accountAddress || '').trim();
  if (!cleanAddr) {
    throw new Error('Wallet address is required.');
  }
  address(cleanAddr);
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const qs = `account=${encodeURIComponent(cleanAddr)}`;
  const timeoutMs = opts.timeoutMs || 6000;

  const [accRes, posRes, ordRes, bldRes, twapRes] = await Promise.allSettled([
    fetchJsonWithTimeout(`${baseUrl}/account?${qs}`, {}, timeoutMs),
    fetchJsonWithTimeout(`${baseUrl}/positions?${qs}`, {}, timeoutMs),
    fetchJsonWithTimeout(`${baseUrl}/orders?${qs}`, {}, timeoutMs),
    fetchJsonWithTimeout(`${baseUrl}/account/builder_codes/approvals?${qs}`, {}, timeoutMs),
    fetchJsonWithTimeout(`${baseUrl}/orders/twap?${qs}`, {}, timeoutMs)
  ]);

  const accountMissing =
    accRes.status === 'rejected' && accRes.reason?.status === 404;
  const accRaw = accRes.status === 'fulfilled'
    ? (Array.isArray(accRes.value?.data) ? accRes.value.data[0] : accRes.value?.data)
    : null;

  const userExists = Boolean(accRaw && !accountMissing);
  const balanceUsd = Number(accRaw?.balance || 0);
  const equity = Number(accRaw?.account_equity ?? accRaw?.total_account_equity ?? balanceUsd);
  const availableToSpend = Number(accRaw?.available_to_spend ?? accRaw?.available_to_withdraw ?? equity);
  const availableToWithdraw = Number(accRaw?.available_to_withdraw ?? availableToSpend);
  const marginUsed = Number(accRaw?.total_margin_used || 0);
  const mmrUsd = Number(accRaw?.cross_mmr || 0);

  const rawPositions = posRes.status === 'fulfilled' && Array.isArray(posRes.value?.data)
    ? posRes.value.data
    : [];
  const positions = [];
  for (const pos of rawPositions) {
    const rawSym = String(pos?.symbol || '').trim();
    const m = getPacificaMarketBySymbol(rawSym) || resolveDynamicMarket(rawSym);
    const marketId = m?.id || `${rawSym.toUpperCase().replace(/^K/, '')}-PERP`;
    const div = Number(m?.pacificaPriceDivisor || 1);
    const rawAmount = Math.abs(Number(pos?.amount || 0));
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) continue;

    const rawEntry = Number(pos?.entry_price || 0);
    const rawLiq = Number(pos?.liquidation_price || 0);
    const isLong = String(pos?.side || '').toLowerCase() !== 'ask';
    const sizeBase = rawAmount * div;
    const entryPrice = rawEntry > 0 ? rawEntry / div : 0;
    const liqPrice = rawLiq > 0 ? rawLiq / div : 0;
    const notionalUsd = sizeBase * entryPrice;
    const marginUsd = Number(pos?.margin || 0) > 0
      ? Number(pos.margin)
      : notionalUsd / Math.max(1, Number(m?.pacificaMaxLeverage || 10));

    positions.push({
      id: `pac-${rawSym}-${isLong ? 'long' : 'short'}`,
      marketId,
      pair: m?.pair || marketId,
      pacificaSymbol: rawSym,
      side: isLong ? 'LONG' : 'SHORT',
      size: sizeBase,
      entryPrice,
      markPrice: entryPrice,
      liqPrice,
      leverage: marginUsd > 0 ? Number((notionalUsd / marginUsd).toFixed(2)) : (m?.pacificaMaxLeverage || 10),
      notionalUsd,
      marginUsd,
      unrealizedPnl: 0,
      fundingPaidUsd: Number(pos?.funding || 0),
      isolated: Boolean(pos?.isolated),
      openedAt: Number(pos?.created_at || Date.now())
    });
  }

  const rawOrders = ordRes.status === 'fulfilled' && Array.isArray(ordRes.value?.data)
    ? ordRes.value.data
    : [];
  const openOrders = [];
  for (const ord of rawOrders) {
    const rawSym = String(ord?.symbol || '').trim();
    const m = getPacificaMarketBySymbol(rawSym) || resolveDynamicMarket(rawSym);
    const marketId = m?.id || `${rawSym.toUpperCase().replace(/^K/, '')}-PERP`;
    const div = Number(m?.pacificaPriceDivisor || 1);
    const remainingRaw = Math.max(
      0,
      Number(ord?.initial_amount || 0) - Number(ord?.filled_amount || 0) - Number(ord?.cancelled_amount || 0)
    );
    const displaySize = (remainingRaw || Number(ord?.initial_amount || 0)) * div;
    const px = Number(ord?.price || 0);
    const stopPx = Number(ord?.stop_price || 0);
    const rawType = String(ord?.order_type || 'limit').toLowerCase();
    const isStopOrder =
      rawType.includes('stop') && !rawType.includes('take_profit') && !rawType.includes('stop_loss');

    openOrders.push({
      id: String(ord?.order_id ?? ord?.client_order_id ?? `${rawSym}-${ord?.created_at}`),
      orderId: ord?.order_id ?? null,
      clientOrderId: ord?.client_order_id || null,
      marketId,
      pair: m?.pair || marketId,
      pacificaSymbol: rawSym,
      side: String(ord?.side || '').toLowerCase() === 'bid' ? 'LONG' : 'SHORT',
      type: classifyPacificaOrderType(ord),
      rawOrderType: String(ord?.order_type || 'limit'),
      isStopOrder,
      isTwap: false,
      size: displaySize,
      price: px > 0 ? px / div : 0,
      triggerPrice: stopPx > 0 ? stopPx / div : 0,
      reduceOnly: Boolean(ord?.reduce_only),
      tif: String(ord?.tif || 'GTC').toUpperCase(),
      status: 'OPEN',
      createdAt: Number(ord?.created_at || Date.now())
    });
  }

  const rawTwaps = twapRes.status === 'fulfilled' && Array.isArray(twapRes.value?.data)
    ? twapRes.value.data
    : [];
  for (const ord of rawTwaps) {
    const rawSym = String(ord?.symbol || '').trim();
    const m = getPacificaMarketBySymbol(rawSym) || resolveDynamicMarket(rawSym);
    const marketId = m?.id || `${rawSym.toUpperCase().replace(/^K/, '')}-PERP`;
    const div = Number(m?.pacificaPriceDivisor || 1);
    const initialAmt = Number(ord?.initial_amount || 0) * div;
    const filledAmt = Number(ord?.filled_amount || 0) * div;
    const remainingAmt = Math.max(0, initialAmt - filledAmt);

    openOrders.push({
      id: String(ord?.order_id ?? ord?.client_order_id ?? `twap-${rawSym}-${ord?.created_at}`),
      orderId: ord?.order_id ?? null,
      clientOrderId: ord?.client_order_id || null,
      marketId,
      pair: m?.pair || marketId,
      pacificaSymbol: rawSym,
      side: String(ord?.side || '').toLowerCase() === 'bid' ? 'LONG' : 'SHORT',
      type: 'TWAP',
      rawOrderType: 'twap',
      isStopOrder: false,
      isTwap: true,
      size: remainingAmt || initialAmt,
      initialSize: initialAmt,
      filledSize: filledAmt,
      plannedSlices: Number(ord?.planned_sub_order_count || 0),
      executedSlices: Number(ord?.past_sub_order_count || 0),
      expiration: Number(ord?.expiration || 0),
      price: 0,
      triggerPrice: 0,
      reduceOnly: Boolean(ord?.reduce_only),
      tif: 'TWAP',
      status: 'OPEN',
      createdAt: Number(ord?.created_at || Date.now())
    });
  }

  const builderApprovals = bldRes.status === 'fulfilled' && Array.isArray(bldRes.value?.data)
    ? bldRes.value.data
    : [];

  return {
    ok: true,
    userExists,
    account: cleanAddr,
    collateral: {
      USDC: Math.max(0, Number(balanceUsd.toFixed(6))),
      SOL: 0,
      jitoSOL: 0
    },
    margin: {
      equity: Math.max(0, equity),
      availableBalance: Math.max(0, availableToSpend),
      availableToWithdraw: Math.max(0, availableToWithdraw),
      initialMarginRequirement: Math.max(0, marginUsed),
      maintenanceMarginRequirement: Math.max(0, mmrUsd),
      unrealizedPnl: equity - balanceUsd,
      leverage: equity > 0 ? Number(((positions.reduce((s, p) => s + p.notionalUsd, 0)) / equity).toFixed(2)) : 0,
      marginRatio: equity > 0 ? Math.max(0, (equity - mmrUsd) / equity) : 1
    },
    positions,
    openOrders,
    builderApprovals,
    warning: accRes.status === 'rejected' && !accountMissing ? accRes.reason?.message : null
  };
}

/**
 * Fetches live trade fills and hourly funding history for a wallet on Pacifica.
 */
export async function fetchPacificaUserHistory(accountAddress, opts = {}) {
  const cleanAddr = String(accountAddress || '').trim();
  if (!cleanAddr) {
    throw new Error('Wallet address is required.');
  }
  address(cleanAddr);
  const limit = Math.min(100, Math.max(1, Number(opts.limit ?? 50) || 50));
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const timeoutMs = opts.timeoutMs || 6500;

  const [trRes, fpRes] = await Promise.allSettled([
    fetchJsonWithTimeout(`${baseUrl}/trades/history?account=${encodeURIComponent(cleanAddr)}&limit=${limit}`, {}, timeoutMs),
    fetchJsonWithTimeout(`${baseUrl}/funding/history?account=${encodeURIComponent(cleanAddr)}&limit=${limit}`, {}, timeoutMs)
  ]);

  const rawTrades = trRes.status === 'fulfilled' && Array.isArray(trRes.value?.data) ? trRes.value.data : [];
  const rawFunding = fpRes.status === 'fulfilled' && Array.isArray(fpRes.value?.data) ? fpRes.value.data : [];

  const trades = rawTrades
    .map((r) => {
      const m = getPacificaMarketBySymbol(r?.symbol) || resolveDynamicMarket(r?.symbol);
      const div = Number(m?.pacificaPriceDivisor || 1);
      const rawSide = String(r?.side || '').toLowerCase();
      const isLong = rawSide.includes('long') || rawSide === 'bid';
      const sizeBase = Math.abs(Number(r?.amount || 0)) * div;
      const price = Number(r?.price || 0) / div;
      const feeUsd = Math.abs(Number(r?.fee || 0));
      const pnlUsd = Number(r?.pnl || 0);
      return {
        id: String(r?.history_id ?? r?.order_id ?? `${r?.symbol}-${r?.created_at}`),
        marketId: m?.id || `${String(r?.symbol || 'SOL').toUpperCase()}-PERP`,
        pair: m?.pair || `${String(r?.symbol || 'SOL').toUpperCase()}-PERP`,
        isLong,
        sizeBase,
        notionalUsd: sizeBase * price,
        price,
        feeUsd,
        pnlUsd,
        role: String(r?.event_type || '').includes('maker') ? 'Maker' : 'Taker',
        lane: 'Cross-Margin Book',
        txSig: '',
        explorerUrl: '',
        ts: Number(r?.created_at || Date.now())
      };
    })
    .sort((a, b) => b.ts - a.ts);

  const fundingPayments = rawFunding
    .map((r) => {
      const m = getPacificaMarketBySymbol(r?.symbol) || resolveDynamicMarket(r?.symbol);
      const div = Number(m?.pacificaPriceDivisor || 1);
      return {
        id: String(r?.history_id ?? `${r?.symbol}-${r?.created_at}`),
        marketId: m?.id || `${String(r?.symbol || 'SOL').toUpperCase()}-PERP`,
        pair: m?.pair || `${String(r?.symbol || 'SOL').toUpperCase()}-PERP`,
        fundingPaymentUsd: Number(r?.payout || 0),
        marketFundingRate: Number(r?.rate || 0),
        baseAssetAmount: Number(r?.amount || 0) * div,
        txSig: '',
        explorerUrl: '',
        ts: Number(r?.created_at || Date.now())
      };
    })
    .sort((a, b) => b.ts - a.ts);

  return {
    ok: true,
    owner: cleanAddr,
    trades,
    fundingPayments,
    degraded: trRes.status === 'rejected' && fpRes.status === 'rejected',
    warning:
      (trRes.status === 'rejected' && trRes.reason?.status !== 404 ? trRes.reason?.message : null) ||
      (fpRes.status === 'rejected' && fpRes.reason?.status !== 404 ? fpRes.reason?.message : null) ||
      null
  };
}

/**
 * Fetches & summarizes attributed perpetual trade history for a registered Pacifica builder_code.
 */
export async function fetchPacificaBuilderHistory(builderCode, opts = {}) {
  const cleanCode = String(builderCode || '').trim();
  if (!cleanCode) {
    return {
      ok: true,
      builderCode: '',
      tradesCount: 0,
      uniqueTraders: 0,
      volumeUsd: 0,
      feesUsd: 0,
      recentTrades: [],
      degraded: false,
      warning: null
    };
  }

  const limit = Math.min(100, Math.max(1, Number(opts.limit ?? 100) || 100));
  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const timeoutMs = opts.timeoutMs || 5000;

  try {
    const qs = new URLSearchParams({
      builder_code: cleanCode,
      limit: String(limit)
    });
    const res = await fetchJsonWithTimeout(
      `${baseUrl}/trades/history?${qs.toString()}`,
      {
        headers: {
          ...(opts.apiKey ? { 'PF-API-KEY': String(opts.apiKey) } : {})
        }
      },
      timeoutMs
    );
    const rawTrades = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
    const traders = new Set();
    let volumeUsd = 0;
    let feesUsd = 0;

    const recentTrades = rawTrades
      .map((r) => {
        const m = getPacificaMarketBySymbol(r?.symbol) || resolveDynamicMarket(r?.symbol);
        const div = Number(m?.pacificaPriceDivisor || 1);
        const sizeBase = Math.abs(Number(r?.amount || 0)) * div;
        const price = Number(r?.price || 0) / div;
        const notionalUsd = Number.isFinite(sizeBase * price) ? sizeBase * price : 0;
        const feeUsd = Math.abs(Number(r?.builder_fee ?? r?.fee ?? 0));
        const acct = String(r?.account || r?.user || '').trim();
        if (acct) traders.add(acct);
        volumeUsd += notionalUsd;
        if (Number.isFinite(feeUsd)) feesUsd += feeUsd;
        return {
          id: String(r?.history_id ?? r?.order_id ?? `${r?.symbol}-${r?.created_at}`),
          account: acct,
          symbol: String(r?.symbol || '').toUpperCase(),
          marketId: m?.id || `${String(r?.symbol || 'SOL').toUpperCase()}-PERP`,
          notionalUsd,
          feeUsd,
          ts: Number(r?.created_at || Date.now())
        };
      })
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 10);

    return {
      ok: true,
      builderCode: cleanCode,
      tradesCount: rawTrades.length,
      uniqueTraders: traders.size,
      volumeUsd: Number(volumeUsd.toFixed(2)),
      feesUsd: Number(feesUsd.toFixed(4)),
      recentTrades,
      degraded: false,
      warning: null
    };
  } catch (err) {
    return {
      ok: false,
      builderCode: cleanCode,
      tradesCount: 0,
      uniqueTraders: 0,
      volumeUsd: 0,
      feesUsd: 0,
      recentTrades: [],
      degraded: true,
      warning: String(err?.message || 'Builder history unavailable')
    };
  }
}

/**
 * Validates & forwards a pre-signed Pacifica state-changing POST request via allowlisted paths.
 */
export async function forwardPacificaSignedPost(actionPath, payload = {}, opts = {}) {
  const cleanPath = String(actionPath || '').trim();
  if (!PACIFICA_ALLOWED_ACTIONS.has(cleanPath)) {
    const err = new Error('Action path is not permitted.');
    err.status = 403;
    throw err;
  }
  const account = String(payload?.account || '').trim();
  const signature = String(payload?.signature || '').trim();
  const timestamp = Number(payload?.timestamp || 0);
  if (!account || !signature || !Number.isFinite(timestamp) || timestamp <= 0) {
    const err = new Error('Missing required signed payload fields (account, signature, timestamp).');
    err.status = 400;
    throw err;
  }

  const baseUrl = String(opts.apiUrl || PACIFICA_API_URL).replace(/\/$/, '');
  const data = await fetchJsonWithTimeout(
    `${baseUrl}${cleanPath}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(opts.apiKey ? { 'PF-API-KEY': String(opts.apiKey) } : {})
      },
      body: JSON.stringify(payload)
    },
    opts.timeoutMs || 8000
  );

  return {
    ok: true,
    path: cleanPath,
    data: data?.data ?? null,
    response: data
  };
}
