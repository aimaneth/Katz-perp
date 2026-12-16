import nacl from 'tweetnacl';
import {
  buildPacificaDepositIx,
  bytesToBase58,
  findMarket,
  formatPacificaStep,
  getPacificaMarketBySymbol,
  preparePacificaMessage,
  resolveDynamicMarket
} from '@bitmae/sdk';
import {
  base64ToBytes,
  bytesToBase64,
  signAndSendWithWallet,
  signOffchainMessageWithWallet
} from './walletStandard';

const AGENT_STORAGE_PREFIX = 'bitmae_pacifica_agent_v1:';
const AGENT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_EXPIRY_WINDOW = 5000;

export function resolvePacificaBuilderConfig(override = {}) {
  const overrideCode = String(override?.builderCode || '').trim();
  const builderCode = overrideCode || String(import.meta.env.VITE_PACIFICA_BUILDER_CODE || '').trim();
  const overrideRate = String(override?.maxFeeRate || '').trim();
  const maxFeeRate = overrideRate || String(import.meta.env.VITE_PACIFICA_MAX_FEE_RATE || '0.0005').trim() || '0.0005';
  return {
    configured: Boolean(builderCode),
    builderCode,
    maxFeeRate
  };
}

function readJsonFromStorage(store, key) {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearLocalPacificaAgentKey(rootAddress) {
  const clean = String(rootAddress || '').trim();
  if (!clean) return;
  const key = `${AGENT_STORAGE_PREFIX}${clean}`;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key);
  } catch {}
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {}
}

function getStoredAgentRecord(rootAddress) {
  const clean = String(rootAddress || '').trim();
  if (!clean) return null;
  const key = `${AGENT_STORAGE_PREFIX}${clean}`;
  const ss = typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  const ls = typeof localStorage !== 'undefined' ? localStorage : null;

  let parsed = readJsonFromStorage(ss, key);
  if (!parsed && ls) {
    const legacy = readJsonFromStorage(ls, key);
    if (legacy) {
      const boundAt = Number(legacy.boundAt || Date.now());
      parsed = {
        ...legacy,
        expiresAt: Number(legacy.expiresAt || boundAt + AGENT_TTL_MS)
      };
      try {
        ss?.setItem(key, JSON.stringify(parsed));
      } catch {}
      try {
        ls.removeItem(key);
      } catch {}
    }
  }

  if (!parsed?.publicKey || !parsed?.secretKeyBase64) return null;
  if (parsed.rootAddress && parsed.rootAddress !== clean) return null;

  const expiresAt = Number(parsed.expiresAt || Number(parsed.boundAt || 0) + AGENT_TTL_MS);
  if (Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() > expiresAt) {
    clearLocalPacificaAgentKey(clean);
    return null;
  }
  return { ...parsed, expiresAt };
}

export function getPacificaAgentStatus(rootAddress) {
  const rec = getStoredAgentRecord(rootAddress);
  if (!rec) {
    return { active: false, publicKey: '', boundAt: null, expiresAt: null };
  }
  return {
    active: true,
    publicKey: rec.publicKey,
    boundAt: rec.boundAt || null,
    expiresAt: rec.expiresAt || null
  };
}

export function resetPacificaState() {
  // Stateless HTTP + Wallet Standard signing engine; no sticky RPC client to tear down.
}

async function postPacificaAction(path, body) {
  const res = await fetch('/api/mainnet/pacifica/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, payload: body })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.ok === false) {
    const msg = json?.error || json?.message || `Action ${path} failed (${res.status})`;
    const err = new Error(String(msg));
    err.status = res.status;
    throw err;
  }
  return json;
}

async function signAndBuildEnvelope({
  wallet,
  opType,
  payload = {},
  useDelegate = false,
  requireRoot = false,
  expiryWindow = DEFAULT_EXPIRY_WINDOW
}) {
  if (!wallet?.address) {
    throw new Error('Connect a Solana wallet first.');
  }

  const timestamp = Date.now();
  const header = {
    type: opType,
    timestamp,
    expiry_window: expiryWindow
  };
  const messageStr = preparePacificaMessage(header, payload);
  const messageBytes = new TextEncoder().encode(messageStr);

  const agentRec = !requireRoot && useDelegate ? getStoredAgentRecord(wallet.address) : null;
  let signatureB58 = '';
  let agentWalletField = null;

  if (agentRec) {
    const secretBytes = base64ToBytes(agentRec.secretKeyBase64);
    const sigBytes = nacl.sign.detached(messageBytes, secretBytes);
    signatureB58 = bytesToBase58(sigBytes);
    agentWalletField = agentRec.publicKey;
  } else {
    const sigBytes = await signOffchainMessageWithWallet(wallet, messageBytes);
    signatureB58 = bytesToBase58(sigBytes);
  }

  return {
    account: wallet.address,
    signature: signatureB58,
    timestamp,
    expiry_window: expiryWindow,
    ...(agentWalletField ? { agent_wallet: agentWalletField } : {}),
    ...payload
  };
}

function resolvePacificaSymbolAndDivisor(marketOrId) {
  const m =
    typeof marketOrId === 'object' && marketOrId
      ? marketOrId
      : findMarket(marketOrId) || getPacificaMarketBySymbol(marketOrId) || resolveDynamicMarket(marketOrId);
  if (!m?.pacificaSupported || !m?.pacificaSymbol) {
    throw new Error(`${m?.id || marketOrId || 'Market'} is not listed on the Cross-Margin Orderbook.`);
  }
  return {
    market: m,
    symbol: m.pacificaSymbol,
    div: Number(m.pacificaPriceDivisor || 1),
    tickSize: Number(m.pacificaTickSize || m.tickSize || 0.01),
    lotSize: Number(m.pacificaLotSize || 0.01),
    minOrderUsd: Number(m.pacificaMinOrderUsd || 10)
  };
}

function makeClientOrderId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function normalizeBuilderParams(builderCode = '', builderFeeRate = '') {
  const cleanBuilder = String(builderCode || '').trim();
  const rawFeeStr =
    builderFeeRate !== '' && builderFeeRate !== null && builderFeeRate !== undefined
      ? String(builderFeeRate).trim()
      : '';
  const cleanFeeRate =
    cleanBuilder && rawFeeStr && Number.isFinite(Number(rawFeeStr)) && Number(rawFeeStr) >= 0
      ? rawFeeStr
      : '';
  return {
    ...(cleanBuilder ? { builder_code: cleanBuilder } : {}),
    ...(cleanFeeRate ? { fee_rate: cleanFeeRate } : {})
  };
}

function pickOrderIdentifier(orderId, clientOrderId) {
  const rawOid = orderId !== undefined && orderId !== null ? String(orderId).trim() : '';
  if (rawOid) {
    return { order_id: /^\d+$/.test(rawOid) ? Number(rawOid) : rawOid };
  }
  if (clientOrderId) {
    return { client_order_id: String(clientOrderId).trim() };
  }
  throw new Error('Order identifier (order_id or client_order_id) is required.');
}

export async function pacificaFetchAccountSnapshot(rootAddress, builderOverride = {}) {
  const cleanAddr = String(rootAddress || '').trim();
  const builderCfg = resolvePacificaBuilderConfig(builderOverride);
  if (!cleanAddr) {
    return {
      ok: false,
      userExists: false,
      account: '',
      collateral: { USDC: 0, SOL: 0, jitoSOL: 0 },
      margin: {
        equity: 0,
        availableBalance: 0,
        availableToWithdraw: 0,
        initialMarginRequirement: 0,
        maintenanceMarginRequirement: 0,
        unrealizedPnl: 0,
        leverage: 0,
        marginRatio: 1
      },
      positions: [],
      openOrders: [],
      builderApprovals: [],
      builderStatus: { ...builderCfg, builderApproved: false }
    };
  }

  const res = await fetch(`/api/mainnet/pacifica/snapshot?account=${encodeURIComponent(cleanAddr)}`);
  const snap = await res.json().catch(() => ({}));
  if (!res.ok || snap?.ok === false) {
    throw new Error(snap?.error || `Failed to fetch Mainnet Cross-Margin account (${res.status})`);
  }

  const approvals = Array.isArray(snap.builderApprovals) ? snap.builderApprovals : [];
  const approvalMatch = builderCfg.configured
    ? approvals.find((a) => String(a?.builder_code || '').trim() === builderCfg.builderCode) || null
    : null;
  const approvedMaxFeeRate = approvalMatch ? Number(approvalMatch.max_fee_rate || 0) : 0;
  const requiredMaxFeeRate = Number(builderCfg.maxFeeRate || 0);
  const builderApproved = Boolean(
    approvalMatch && (requiredMaxFeeRate <= 0 || approvedMaxFeeRate + 1e-9 >= requiredMaxFeeRate)
  );
  const needsFeeUpgrade = Boolean(approvalMatch && !builderApproved);

  return {
    ...snap,
    builderStatus: {
      ...builderCfg,
      builderApproved,
      approvedMaxFeeRate,
      needsFeeUpgrade
    }
  };
}

export async function pacificaBindAgentWallet({ wallet }) {
  if (!wallet?.address || wallet.type !== 'extension') {
    throw new Error('Connect a real browser wallet to authorize 1-click session trading.');
  }
  const kp = nacl.sign.keyPair();
  const agentPubkey = bytesToBase58(kp.publicKey);
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'bind_agent_wallet',
    payload: { agent_wallet: agentPubkey },
    requireRoot: true
  });
  const res = await postPacificaAction('/agent/bind', envelope);
  const now = Date.now();
  const record = {
    rootAddress: wallet.address,
    publicKey: agentPubkey,
    secretKeyBase64: bytesToBase64(kp.secretKey),
    boundAt: now,
    expiresAt: now + AGENT_TTL_MS
  };
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem(`${AGENT_STORAGE_PREFIX}${wallet.address}`, JSON.stringify(record));
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(`${AGENT_STORAGE_PREFIX}${wallet.address}`);
    } catch {}
  }
  return { ...res, agentPublicKey: agentPubkey, expiresAt: record.expiresAt };
}

export async function pacificaRevokeAgentWallet({ wallet }) {
  if (!wallet?.address) return { ok: true };
  const rec = getStoredAgentRecord(wallet.address);
  if (rec?.publicKey) {
    const envelope = await signAndBuildEnvelope({
      wallet,
      opType: 'revoke_agent_wallet',
      payload: { agent_wallet: rec.publicKey },
      requireRoot: true
    });
    await postPacificaAction('/agent/revoke', envelope);
  }
  clearLocalPacificaAgentKey(wallet.address);
  return { ok: true };
}

export async function pacificaApproveBuilderCode({ wallet, builderCode, maxFeeRate } = {}) {
  const cfg = resolvePacificaBuilderConfig();
  const code = String(builderCode || cfg.builderCode || '').trim();
  const rate = String(maxFeeRate || cfg.maxFeeRate || '0.0005').trim();
  if (!code) {
    throw new Error('Platform builder routing code is not configured.');
  }
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'approve_builder_code',
    payload: {
      builder_code: code,
      max_fee_rate: rate
    },
    requireRoot: true
  });
  return postPacificaAction('/account/builder_codes/approve', envelope);
}

export async function pacificaRevokeBuilderCode({ wallet, builderCode } = {}) {
  const cfg = resolvePacificaBuilderConfig();
  const code = String(builderCode || cfg.builderCode || '').trim();
  if (!code) {
    throw new Error('Platform builder routing code is not configured.');
  }
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'revoke_builder_code',
    payload: {
      builder_code: code
    },
    requireRoot: true
  });
  return postPacificaAction('/account/builder_codes/revoke', envelope);
}

export async function pacificaDepositUsdc({
  wallet,
  transport,
  amountUsdc,
  microLamports = 15_000
}) {
  if (!wallet?.address || wallet.type !== 'extension') {
    throw new Error('Connect a real Solana wallet to deposit Mainnet USDC.');
  }
  const amt = Number(amountUsdc);
  if (!Number.isFinite(amt) || amt < 10) {
    throw new Error('Minimum Cross-Margin USDC deposit is $10.00 USDC.');
  }
  const ix = await buildPacificaDepositIx({
    depositorAddress: wallet.address,
    amountUsdc: amt
  });
  const sent = await signAndSendWithWallet({
    wallet,
    transport,
    instructions: [ix],
    computeUnitLimit: 120_000,
    microLamports,
    useEr: false
  });
  const conf = await transport.confirmSignature(sent.signature, { timeoutMs: 25_000 });
  if (conf?.err) {
    throw new Error(`Deposit transaction reverted on-chain: ${JSON.stringify(conf.err)}`);
  }
  return sent;
}

export async function pacificaWithdrawUsdc({ wallet, amountUsdc }) {
  if (!wallet?.address || wallet.type !== 'extension') {
    throw new Error('Connect your main wallet to withdraw USDC.');
  }
  const amt = Number(amountUsdc);
  if (!Number.isFinite(amt) || amt <= 1) {
    throw new Error('Withdrawal must exceed $1.00 USDC ($1.00 network settlement fee applies).');
  }
  const formatted = formatPacificaStep(amt, 0.000001, true);
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'withdraw',
    payload: { amount: formatted },
    requireRoot: true
  });
  return postPacificaAction('/account/withdraw', envelope);
}

export async function pacificaPlaceOrder({
  wallet,
  market,
  isLong,
  orderType = 'MARKET',
  sizeBase,
  limitPrice,
  reduceOnly = false,
  tif = 'GTC',
  slippageBps = 100,
  tpPrice = 0,
  slPrice = 0,
  useDelegate = true,
  builderCode = '',
  builderFeeRate = ''
}) {
  const { market: m, symbol, div, tickSize, lotSize, minOrderUsd } = resolvePacificaSymbolAndDivisor(market);
  const rawSize = Number(sizeBase || 0) / div;
  const amountStr = formatPacificaStep(rawSize, lotSize, true);
  if (!Number(amountStr) || Number(amountStr) <= 0) {
    throw new Error(`Order size is below ${m.symbol} minimum lot size.`);
  }

  const normalizedType = String(orderType || 'MARKET').toUpperCase();
  const isLimit = normalizedType === 'LIMIT';
  const refPx = Number(limitPrice || m.initialPrice || 0);
  const notionalUsd = Number(sizeBase || 0) * refPx;
  if (!reduceOnly && notionalUsd > 0 && notionalUsd < minOrderUsd) {
    throw new Error(`Minimum order value is $${minOrderUsd.toFixed(2)} USD.`);
  }

  const side = isLong ? 'bid' : 'ask';
  const clientOrderId = makeClientOrderId();
  const tpNum = Number(tpPrice || 0);
  const slNum = Number(slPrice || 0);
  const tpObj = tpNum > 0 ? { stop_price: formatPacificaStep(tpNum * div, tickSize, false) } : null;
  const slObj = slNum > 0 ? { stop_price: formatPacificaStep(slNum * div, tickSize, false) } : null;
  const builderFields = normalizeBuilderParams(builderCode, builderFeeRate);

  if (isLimit) {
    const rawLimit = Number(limitPrice || 0) * div;
    const priceStr = formatPacificaStep(rawLimit, tickSize, false);
    if (!Number(priceStr) || Number(priceStr) <= 0) {
      throw new Error('Enter a valid positive limit price.');
    }
    const rawTif = String(tif || 'GTC').toUpperCase();
    const mappedTif =
      rawTif === 'POST_ONLY' || rawTif === 'ALO'
        ? 'ALO'
        : rawTif === 'IOC' || rawTif === 'FOK'
          ? 'IOC'
          : 'GTC';

    const payload = {
      symbol,
      price: priceStr,
      amount: amountStr,
      side,
      tif: mappedTif,
      reduce_only: Boolean(reduceOnly),
      client_order_id: clientOrderId,
      ...(tpObj ? { take_profit: tpObj } : {}),
      ...(slObj ? { stop_loss: slObj } : {}),
      ...builderFields
    };
    const envelope = await signAndBuildEnvelope({
      wallet,
      opType: 'create_order',
      payload,
      useDelegate
    });
    return postPacificaAction('/orders/create', envelope);
  }

  const slipPct = Math.max(0.1, Math.min(25, Number(slippageBps || 100) / 100)).toFixed(2);
  const payload = {
    symbol,
    reduce_only: Boolean(reduceOnly),
    amount: amountStr,
    side,
    slippage_percent: slipPct,
    client_order_id: clientOrderId,
    ...(tpObj ? { take_profit: tpObj } : {}),
    ...(slObj ? { stop_loss: slObj } : {}),
    ...builderFields
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'create_market_order',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/create_market', envelope);
}

export async function pacificaClosePosition({
  wallet,
  market,
  position,
  closePct = 100,
  slippageBps = 150,
  useDelegate = true,
  builderCode = '',
  builderFeeRate = ''
}) {
  const m =
    market ||
    findMarket(position?.marketId) ||
    getPacificaMarketBySymbol(position?.pacificaSymbol) ||
    resolveDynamicMarket(position?.pacificaSymbol || position?.marketId);
  const frac = Math.max(0.01, Math.min(1, Number(closePct || 100) / 100));
  const sizeBase = Number(position?.size || 0) * frac;
  const isLong = String(position?.side || '').toUpperCase() === 'LONG' || Boolean(position?.isLong);
  return pacificaPlaceOrder({
    wallet,
    market: m,
    isLong: !isLong,
    orderType: 'MARKET',
    sizeBase,
    limitPrice: position?.markPrice || position?.entryPrice || m?.initialPrice || 0,
    reduceOnly: true,
    slippageBps,
    useDelegate,
    builderCode,
    builderFeeRate
  });
}

export async function pacificaCreateStopOrder({
  wallet,
  market,
  isLong,
  sizeBase,
  stopPrice,
  limitPrice = 0,
  triggerPriceType = 'mark_price',
  reduceOnly = false,
  useDelegate = true,
  builderCode = '',
  builderFeeRate = ''
}) {
  const { market: m, symbol, div, tickSize, lotSize, minOrderUsd } = resolvePacificaSymbolAndDivisor(market);
  const rawSize = Number(sizeBase || 0) / div;
  const amountStr = formatPacificaStep(rawSize, lotSize, true);
  if (!Number(amountStr) || Number(amountStr) <= 0) {
    throw new Error(`Order size is below ${m.symbol} minimum lot size.`);
  }
  const stopNum = Number(stopPrice || 0);
  if (!Number.isFinite(stopNum) || stopNum <= 0) {
    throw new Error('Enter a valid positive stop trigger price.');
  }
  const stopPriceStr = formatPacificaStep(stopNum * div, tickSize, false);
  const limNum = Number(limitPrice || 0);
  const limitPriceStr =
    Number.isFinite(limNum) && limNum > 0 ? formatPacificaStep(limNum * div, tickSize, false) : '';

  const refPx = limNum > 0 ? limNum : stopNum;
  const notionalUsd = Number(sizeBase || 0) * refPx;
  if (!reduceOnly && notionalUsd > 0 && notionalUsd < minOrderUsd) {
    throw new Error(`Minimum order value is $${minOrderUsd.toFixed(2)} USD.`);
  }

  const validTriggerType =
    triggerPriceType === 'last_trade_price' || triggerPriceType === 'mid_price'
      ? triggerPriceType
      : 'mark_price';

  const stopOrder = {
    stop_price: stopPriceStr,
    ...(limitPriceStr ? { limit_price: limitPriceStr } : {}),
    amount: amountStr,
    trigger_price_type: validTriggerType,
    client_order_id: makeClientOrderId()
  };

  const payload = {
    symbol,
    side: isLong ? 'bid' : 'ask',
    reduce_only: Boolean(reduceOnly),
    stop_order: stopOrder,
    ...normalizeBuilderParams(builderCode, builderFeeRate)
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'create_stop_order',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/stop/create', envelope);
}

export async function pacificaCancelStopOrder({
  wallet,
  market,
  orderId,
  clientOrderId,
  useDelegate = true
}) {
  const { symbol } = resolvePacificaSymbolAndDivisor(market);
  const payload = {
    symbol,
    ...pickOrderIdentifier(orderId, clientOrderId)
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'cancel_stop_order',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/stop/cancel', envelope);
}

export async function pacificaCreateTwapOrder({
  wallet,
  market,
  isLong,
  sizeBase,
  durationSec = 300,
  slippageBps = 100,
  reduceOnly = false,
  useDelegate = true,
  builderCode = '',
  builderFeeRate = ''
}) {
  const { market: m, symbol, div, lotSize } = resolvePacificaSymbolAndDivisor(market);
  const rawSize = Number(sizeBase || 0) / div;
  const amountStr = formatPacificaStep(rawSize, lotSize, true);
  if (!Number(amountStr) || Number(amountStr) <= 0) {
    throw new Error(`Order size is below ${m.symbol} minimum lot size.`);
  }
  const cleanDur = Math.max(30, Math.round(Number(durationSec || 300)));
  const slipPct = Number(Math.max(0.1, Math.min(25, Number(slippageBps || 100) / 100)).toFixed(2));
  const payload = {
    symbol,
    amount: amountStr,
    side: isLong ? 'bid' : 'ask',
    reduce_only: Boolean(reduceOnly),
    slippage_percent: String(slipPct),
    duration_in_seconds: cleanDur,
    client_order_id: makeClientOrderId(),
    ...normalizeBuilderParams(builderCode, builderFeeRate)
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'create_twap_order',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/twap/create', envelope);
}

export async function pacificaCancelTwapOrder({
  wallet,
  market,
  orderId,
  clientOrderId,
  useDelegate = true
}) {
  const { symbol } = resolvePacificaSymbolAndDivisor(market);
  const payload = {
    symbol,
    ...pickOrderIdentifier(orderId, clientOrderId)
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'cancel_twap_order',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/twap/cancel', envelope);
}

export async function pacificaEditOrder({
  wallet,
  market,
  orderId,
  clientOrderId,
  price,
  sizeBase = null,
  useDelegate = true
}) {
  const { symbol, div, tickSize, lotSize } = resolvePacificaSymbolAndDivisor(market);
  const rawPrice = Number(price || 0) * div;
  const priceStr = formatPacificaStep(rawPrice, tickSize, false);
  if (!Number(priceStr) || Number(priceStr) <= 0) {
    throw new Error('Enter a valid positive price.');
  }
  const rawAmount = sizeBase && Number(sizeBase) > 0 ? Number(sizeBase) / div : 0;
  const amountStr = rawAmount > 0 ? formatPacificaStep(rawAmount, lotSize, true) : '';
  const payload = {
    symbol,
    price: priceStr,
    ...(amountStr && Number(amountStr) > 0 ? { amount: amountStr } : {}),
    ...pickOrderIdentifier(orderId, clientOrderId)
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'edit_order',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/edit', envelope);
}

export async function pacificaCancelOrder({
  wallet,
  market,
  orderId,
  clientOrderId,
  useDelegate = true
}) {
  const { symbol } = resolvePacificaSymbolAndDivisor(market);
  const payload = {
    symbol,
    ...pickOrderIdentifier(orderId, clientOrderId)
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'cancel_order',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/cancel', envelope);
}

export async function pacificaCancelAllOrders({
  wallet,
  market = null,
  useDelegate = true
}) {
  const payload = market
    ? {
        all_symbols: false,
        symbol: resolvePacificaSymbolAndDivisor(market).symbol,
        exclude_reduce_only: false
      }
    : {
        all_symbols: true,
        exclude_reduce_only: false
      };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'cancel_all_orders',
    payload,
    useDelegate
  });
  return postPacificaAction('/orders/cancel_all', envelope);
}

export async function pacificaSetPositionTpsl({
  wallet,
  market,
  isLong,
  tpPrice = 0,
  slPrice = 0,
  useDelegate = true
}) {
  const { symbol, div, tickSize } = resolvePacificaSymbolAndDivisor(market);
  const tpNum = Number(tpPrice || 0);
  const slNum = Number(slPrice || 0);
  if (tpNum <= 0 && slNum <= 0) {
    throw new Error('Specify a valid Take Profit or Stop Loss trigger price.');
  }
  const payload = {
    symbol,
    side: isLong ? 'bid' : 'ask',
    ...(tpNum > 0 ? { take_profit: { stop_price: formatPacificaStep(tpNum * div, tickSize, false) } } : {}),
    ...(slNum > 0 ? { stop_loss: { stop_price: formatPacificaStep(slNum * div, tickSize, false) } } : {})
  };
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'set_position_tpsl',
    payload,
    useDelegate
  });
  return postPacificaAction('/positions/tpsl', envelope);
}

export async function pacificaUpdateLeverage({
  wallet,
  market,
  leverage,
  useDelegate = true
}) {
  const { symbol, market: m } = resolvePacificaSymbolAndDivisor(market);
  const maxLev = Number(m.pacificaMaxLeverage || m.maxLeverage || 20);
  const clamped = Math.max(1, Math.min(maxLev, Math.round(Number(leverage || 1))));
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'update_leverage',
    payload: {
      symbol,
      leverage: clamped
    },
    useDelegate
  });
  return postPacificaAction('/account/leverage', envelope);
}

export async function pacificaUpdateMarginMode({
  wallet,
  market,
  isIsolated,
  useDelegate = true
}) {
  const { symbol } = resolvePacificaSymbolAndDivisor(market);
  const envelope = await signAndBuildEnvelope({
    wallet,
    opType: 'update_margin_mode',
    payload: {
      symbol,
      is_isolated: Boolean(isIsolated)
    },
    useDelegate
  });
  return postPacificaAction('/account/margin', envelope);
}
