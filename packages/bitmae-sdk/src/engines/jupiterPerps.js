import { SPL_TOKEN_PROGRAM_ID } from '../clusters.js';
import { BITMAE_MARKETS } from '../markets.js';
import { deriveAssociatedTokenAddress } from '../transport.js';

export const JUPITER_PERPS_API_URL = 'https://perps-api.jup.ag';
export const JUPITER_PERPS_PROGRAM_ID = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu';
export const JUPITER_JLP_POOL_ID = '5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq';

export const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const MAINNET_SOL_MINT = 'So11111111111111111111111111111111111111112';
export const MAINNET_JITOSOL_MINT = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn';

export function isJupiterSupportedMarket(market) {
  return Boolean(market?.jupiterSupported && market?.jupiterMint);
}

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
      const err = new Error(`Mainnet execution error (${res.status}): ${detail}`);
      err.status = res.status;
      err.payload = json;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJupiterPoolInfo(market, opts = {}) {
  if (!isJupiterSupportedMarket(market)) {
    return null;
  }
  const baseUrl = (opts.apiUrl || JUPITER_PERPS_API_URL).replace(/\/$/, '');
  const info = await fetchJsonWithTimeout(
    `${baseUrl}/v1/pool-info?mint=${encodeURIComponent(market.jupiterMint)}`,
    {},
    opts.timeoutMs || 5000
  );
  return {
    marketId: market.id,
    mint: market.jupiterMint,
    poolId: JUPITER_JLP_POOL_ID,
    programId: JUPITER_PERPS_PROGRAM_ID,
    longAvailableLiquidity: Number(info?.longAvailableLiquidity || 0),
    shortAvailableLiquidity: Number(info?.shortAvailableLiquidity || 0),
    longBorrowRatePercent: Number(info?.longBorrowRatePercent || 0),
    shortBorrowRatePercent: Number(info?.shortBorrowRatePercent || 0),
    longUtilizationPercent: Number(info?.longUtilizationPercent || 0),
    shortUtilizationPercent: Number(info?.shortUtilizationPercent || 0),
    openFeePercent: Number(info?.openFeePercent || 0),
    maxRequestExecutionSec: Number(info?.maxRequestExecutionSec || 60),
    maxPriceImpactFeePercent: Number(info?.maxPriceImpactFeePercent || 0),
    raw: info
  };
}

function findMarketByJupiterMint(mint) {
  return BITMAE_MARKETS.find((m) => m.jupiterMint === mint) || null;
}

export async function fetchJupiterPositions(walletAddress, opts = {}) {
  if (!walletAddress) return [];
  const baseUrl = (opts.apiUrl || JUPITER_PERPS_API_URL).replace(/\/$/, '');
  const json = await fetchJsonWithTimeout(
    `${baseUrl}/v1/positions?walletAddress=${encodeURIComponent(walletAddress)}`,
    {},
    opts.timeoutMs || 5500
  );
  const rows = Array.isArray(json?.dataList)
    ? json.dataList
    : Array.isArray(json?.positions)
      ? json.positions
      : [];

  return rows.map((p) => {
    const market = findMarketByJupiterMint(p.marketMint) || BITMAE_MARKETS[0];
    const side = String(p.side || '').toLowerCase() === 'short' ? 'SHORT' : 'LONG';
    const sizeUsd = Number(p.sizeUsd ?? p.size ?? 0);
    const entryPrice = Number(p.entryPrice || 0);
    const markPrice = Number(p.markPrice || entryPrice || 0);
    const collateralUsd = Number(p.collateralUsd ?? p.collateral ?? 0);
    const leverage = Number(p.leverage || (collateralUsd > 0 ? sizeUsd / collateralUsd : 1));
    const pnlUsd = Number(p.pnlAfterFeesUsd ?? p.pnlBeforeFeesUsd ?? p.unrealizedPnlUsd ?? 0);
    const sizeBase = entryPrice > 0 ? sizeUsd / entryPrice : 0;

    return {
      ...p,
      positionId: p.positionPubkey || p.pubkey || `${market.id}-${side}`,
      positionPubkey: p.positionPubkey || p.pubkey || null,
      marketId: market.id,
      symbol: market.symbol,
      pair: market.pair,
      side,
      sizeUsd,
      sizeBase,
      entryPrice,
      markPrice,
      collateralUsd,
      leverage,
      liquidationPrice: Number(p.liquidationPrice || 0),
      pnlUsd,
      venue: 'Bitmae Mainnet',
      engine: 'jupiter-perps',
      openTime: Number(p.createdTime ? p.createdTime * 1000 : Date.now())
    };
  });
}

export async function fetchJupiterTrades(walletAddress, opts = {}) {
  if (!walletAddress) return [];
  const baseUrl = (opts.apiUrl || JUPITER_PERPS_API_URL).replace(/\/$/, '');
  const json = await fetchJsonWithTimeout(
    `${baseUrl}/v1/trades?walletAddress=${encodeURIComponent(walletAddress)}`,
    {},
    opts.timeoutMs || 5500
  );
  const rows = Array.isArray(json?.dataList)
    ? json.dataList
    : Array.isArray(json?.trades)
      ? json.trades
      : [];

  return rows.map((t, idx) => {
    const market = findMarketByJupiterMint(t.marketMint) || BITMAE_MARKETS[0];
    const sizeUsd = Number(t.sizeUsd ?? t.size ?? 0);
    const price = Number(t.price || t.entryPrice || 0);
    const pnlUsd = Number(t.pnlUsd ?? t.realizedPnlUsd ?? 0);
    const isLong = String(t.side || '').toUpperCase() !== 'SHORT';
    return {
      ...t,
      id: t.txHash || t.signature || `jup-trade-${idx}`,
      marketId: market.id,
      pair: market.pair,
      isLong,
      side: isLong ? 'LONG' : 'SHORT',
      action: t.action || 'Trade',
      price,
      sizeBase: price > 0 ? sizeUsd / price : 0,
      sizeUsd,
      feeUsd: Number(t.feeUsd || 0),
      pnlUsd,
      lane: 'Bitmae Mainnet',
      signature: t.txHash || t.signature || '',
      mode: 'Mainnet · Live',
      time: Number(t.createdTime ? t.createdTime * 1000 : Date.now())
    };
  });
}

/**
 * Builds an unsigned v0 Solana transaction via Jupiter Perps API for opening or
 * increasing a Mainnet perpetual position with zero self-seeded liquidity.
 */
export async function buildJupiterIncreaseTx(params, opts = {}) {
  const {
    walletAddress,
    market,
    side = 'LONG',
    inputMint = MAINNET_USDC_MINT,
    inputDecimals = 6,
    inputTokenPriceUsd = 1,
    collateralUsd = 0,
    collateralTokenDelta,
    leverage = 5,
    maxSlippageBps = 100
  } = params || {};

  if (!walletAddress) throw new Error('Connect a Solana wallet to trade on Mainnet.');
  if (!isJupiterSupportedMarket(market)) {
    throw new Error(`${market?.id || 'Market'} is only available on Devnet · Beta (Bitmae Slab).`);
  }

  const isLong = String(side).toUpperCase() !== 'SHORT';
  const collateralMint = isLong ? market.jupiterMint : MAINNET_USDC_MINT;

  let atomicDelta = collateralTokenDelta != null ? String(collateralTokenDelta) : null;
  if (!atomicDelta) {
    const px = Number(inputTokenPriceUsd || 1);
    const tokenAmount = px > 0 ? Number(collateralUsd || 0) / px : 0;
    const rawInt = Math.floor(tokenAmount * Math.pow(10, Number(inputDecimals ?? 6)));
    if (!Number.isFinite(rawInt) || rawInt <= 0) {
      throw new Error('Collateral amount is too small for Mainnet order execution.');
    }
    atomicDelta = String(rawInt);
  }

  const clampedLev = Math.max(1.1, Math.min(market.jupiterMaxLeverage || 100, Number(leverage || 2)));
  const levStr = Number.isInteger(clampedLev) ? String(clampedLev) : clampedLev.toFixed(1);

  const baseUrl = (opts.apiUrl || JUPITER_PERPS_API_URL).replace(/\/$/, '');
  return fetchJsonWithTimeout(
    `${baseUrl}/v1/positions/increase`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        walletAddress,
        collateralMint,
        inputMint,
        marketMint: market.jupiterMint,
        collateralTokenDelta: atomicDelta,
        leverage: levStr,
        maxSlippageBps: String(Math.max(10, Math.min(500, Math.round(Number(maxSlippageBps || 100))))),
        side: isLong ? 'long' : 'short',
        includeSerializedTx: true
      })
    },
    opts.timeoutMs || 8000
  );
}

/**
 * Builds an unsigned v0 Solana transaction via Jupiter Perps API for closing or
 * reducing an existing Mainnet perpetual position.
 */
export async function buildJupiterDecreaseTx(params, opts = {}) {
  const {
    walletAddress,
    positionPubkey,
    desiredMint = MAINNET_USDC_MINT,
    collateralUsdDelta = '0',
    sizeUsdDelta = '0',
    entirePosition = true,
    maxSlippageBps = 100
  } = params || {};

  if (!walletAddress) throw new Error('Wallet connection is required.');
  if (!positionPubkey) throw new Error('Position account is required to close this position.');

  const baseUrl = (opts.apiUrl || JUPITER_PERPS_API_URL).replace(/\/$/, '');
  return fetchJsonWithTimeout(
    `${baseUrl}/v1/positions/decrease`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        walletAddress,
        positionPubkey,
        desiredMint,
        collateralUsdDelta: String(collateralUsdDelta),
        sizeUsdDelta: String(sizeUsdDelta),
        entirePosition: Boolean(entirePosition),
        maxSlippageBps: String(Math.max(10, Math.min(500, Math.round(Number(maxSlippageBps || 100))))),
        includeSerializedTx: true
      })
    },
    opts.timeoutMs || 8000
  );
}

async function rpcJsonCall(rpcUrlOrPool, method, params, timeoutMs = 5000) {
  const pool = Array.from(
    new Set((Array.isArray(rpcUrlOrPool) ? rpcUrlOrPool : [rpcUrlOrPool]).map((u) => String(u || '').trim()).filter(Boolean))
  );
  let lastErr = null;
  for (const rpcUrl of pool) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || 'RPC error');
      return json.result;
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('All Solana RPC endpoints failed');
}

/**
 * Fetches live native SOL + SPL token (USDC, jitoSOL) balances directly from Solana RPC.
 * Uses non-indexed `getMultipleAccounts` on derived ATAs first so public RPC nodes that
 * block `getTokenAccountsByOwner` still return accurate USDC/jitoSOL balances.
 */
export async function fetchSolanaWalletBalances(rpcUrlOrPool, walletAddress, opts = {}) {
  const pool = Array.from(
    new Set((Array.isArray(rpcUrlOrPool) ? rpcUrlOrPool : [rpcUrlOrPool]).map((u) => String(u || '').trim()).filter(Boolean))
  );
  if (pool.length === 0 || !walletAddress) {
    return { walletAddress: walletAddress || null, sol: 0, usdc: 0, jitosol: 0, lamports: 0, degraded: false, fetchedAt: Date.now() };
  }
  const usdcMint = opts.usdcMint || MAINNET_USDC_MINT;
  const jitosolMint = opts.jitosolMint || MAINNET_JITOSOL_MINT;
  const timeoutMs = opts.timeoutMs || 5000;

  let usdcAta = '';
  let jitosolAta = '';
  try {
    const [u] = await deriveAssociatedTokenAddress(walletAddress, usdcMint, SPL_TOKEN_PROGRAM_ID);
    usdcAta = String(u || '');
  } catch {}
  try {
    const [j] = await deriveAssociatedTokenAddress(walletAddress, jitosolMint, SPL_TOKEN_PROGRAM_ID);
    jitosolAta = String(j || '');
  } catch {}
  const ataPubkeys = [usdcAta, jitosolAta].filter(Boolean);

  const [balRes, ataRes] = await Promise.all([
    rpcJsonCall(pool, 'getBalance', [walletAddress, { commitment: 'confirmed' }], timeoutMs).catch(() => null),
    ataPubkeys.length > 0
      ? rpcJsonCall(pool, 'getMultipleAccounts', [ataPubkeys, { encoding: 'jsonParsed', commitment: 'confirmed' }], timeoutMs).catch(() => null)
      : Promise.resolve(null)
  ]);

  const lamports = Number(balRes?.value || 0);
  const sol = lamports / 1e9;
  let usdc = 0;
  let jitosol = 0;

  for (const acc of ataRes?.value || []) {
    const info = acc?.data?.parsed?.info;
    const mint = info?.mint;
    const uiAmount = Number(info?.tokenAmount?.uiAmount ?? 0);
    if (mint === usdcMint && Number.isFinite(uiAmount)) usdc += uiAmount;
    if (mint === jitosolMint && Number.isFinite(uiAmount)) jitosol += uiAmount;
  }

  let tokRes = null;
  if (!ataRes || (usdc === 0 && jitosol === 0)) {
    tokRes = await rpcJsonCall(
      pool,
      'getTokenAccountsByOwner',
      [walletAddress, { programId: SPL_TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
      timeoutMs
    ).catch(() => null);

    if (tokRes?.value) {
      let ownerUsdc = 0;
      let ownerJito = 0;
      for (const item of tokRes.value) {
        const info = item?.account?.data?.parsed?.info;
        const mint = info?.mint;
        const uiAmount = Number(info?.tokenAmount?.uiAmount ?? 0);
        if (mint === usdcMint && Number.isFinite(uiAmount)) ownerUsdc += uiAmount;
        if (mint === jitosolMint && Number.isFinite(uiAmount)) ownerJito += uiAmount;
      }
      if (ownerUsdc > 0 || usdc === 0) usdc = ownerUsdc;
      if (ownerJito > 0 || jitosol === 0) jitosol = ownerJito;
    }
  }

  return {
    walletAddress,
    sol,
    usdc,
    jitosol,
    lamports,
    degraded: !balRes && !ataRes && !tokRes,
    fetchedAt: Date.now()
  };
}
