import { SPL_TOKEN_PROGRAM_ID, resolvePriorityExecutionConfig } from '../clusters.js';
import { deriveAssociatedTokenAddress } from '../transport.js';
import { findSpotToken } from './spot.js';

export const SWAP_LITE_API_BASE = 'https://lite-api.jup.ag/swap/v1';
export const SWAP_PRO_V1_API_BASE = 'https://api.jup.ag/swap/v1';
export const SWAP_V2_API_BASE = 'https://api.jup.ag/swap/v2';

export const SWAP_COLLATERAL_TOKENS = {
  USDC: {
    symbol: 'USDC',
    name: 'USD Coin',
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    decimals: 6
  },
  SOL: {
    symbol: 'SOL',
    name: 'Solana',
    mint: 'So11111111111111111111111111111111111111112',
    decimals: 9
  },
  jitoSOL: {
    symbol: 'jitoSOL',
    name: 'Jito Staked SOL',
    mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
    decimals: 9
  }
};

const SOLANA_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidPubkeyStr(value) {
  return SOLANA_PUBKEY_RE.test(String(value || '').trim());
}

export function resolveSwapToken(symbolOrMint) {
  const clean = String(symbolOrMint || '').trim();
  if (!clean) return null;
  const upper = clean.toUpperCase();
  if (upper === 'USDC') return { ...SWAP_COLLATERAL_TOKENS.USDC, tokenProgram: SPL_TOKEN_PROGRAM_ID };
  if (upper === 'SOL' || upper === 'WSOL') return { ...SWAP_COLLATERAL_TOKENS.SOL, tokenProgram: SPL_TOKEN_PROGRAM_ID };
  if (upper === 'JITOSOL') return { ...SWAP_COLLATERAL_TOKENS.jitoSOL, tokenProgram: SPL_TOKEN_PROGRAM_ID };
  const spotMatch = findSpotToken(clean);
  if (spotMatch) return spotMatch;
  const byMint = Object.values(SWAP_COLLATERAL_TOKENS).find((t) => t.mint === clean);
  if (byMint) return { ...byMint, tokenProgram: SPL_TOKEN_PROGRAM_ID };
  if (isValidPubkeyStr(clean)) {
    return { symbol: clean.slice(0, 4), name: clean, mint: clean, decimals: 6, tokenProgram: SPL_TOKEN_PROGRAM_ID };
  }
  return null;
}

function extractRouteLabels(raw) {
  const plan = Array.isArray(raw?.routePlan) ? raw.routePlan : [];
  const labels = [];
  for (const hop of plan) {
    const label = hop?.swapInfo?.label;
    if (label && !labels.includes(label)) {
      labels.push(label);
    }
  }
  return labels;
}

async function fetchJson(url, options = {}, fetchImpl = fetch, timeoutMs = 8500, { retries = 0 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(url, {
        ...options,
        headers: { accept: 'application/json', ...(options.headers || {}) },
        signal: ctrl?.signal
      });
      const text = await res.text();
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = { error: text || `HTTP ${res.status}` };
      }
      if ((res.status === 429 || res.status === 503) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 280 * (attempt + 1)));
        continue;
      }
      if (!res.ok || json?.error) {
        const msg =
          res.status === 429 && !json?.error && !json?.message
            ? 'Quote router rate-limited — retrying shortly.'
            : String(json?.error || json?.message || `Swap API HTTP ${res.status}`);
        const err = new Error(msg);
        err.status = res.status;
        throw err;
      }
      return json;
    } catch (err) {
      if (attempt < retries && (!err?.status || err.status === 429 || err.status === 503)) {
        await new Promise((r) => setTimeout(r, 280 * (attempt + 1)));
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export async function deriveSwapFeeAccount(feeWallet, outputMint, tokenProgramId = SPL_TOKEN_PROGRAM_ID) {
  if (!isValidPubkeyStr(feeWallet) || !isValidPubkeyStr(outputMint)) {
    return null;
  }
  try {
    const [ata] = await deriveAssociatedTokenAddress(
      feeWallet.trim(),
      outputMint.trim(),
      tokenProgramId || SPL_TOKEN_PROGRAM_ID
    );
    return String(ata);
  } catch {
    return null;
  }
}

export async function fetchMainnetSwapQuote({
  inputMint,
  outputMint,
  amountRaw,
  slippageBps = 50,
  taker = '',
  feeWallet = '',
  feeBps = 0,
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const inToken = resolveSwapToken(inputMint);
  const outToken = resolveSwapToken(outputMint);
  if (!inToken || !outToken) {
    throw new Error('Invalid inputMint or outputMint');
  }
  if (inToken.mint === outToken.mint) {
    throw new Error('Input and output collateral assets must be different');
  }

  const amountStr = String(amountRaw ?? '').trim();
  if (!/^\d+$/.test(amountStr) || BigInt(amountStr) <= 0n) {
    throw new Error('Swap amount must be a positive integer in base units');
  }

  const cleanSlippage = Math.min(500, Math.max(10, Math.round(Number(slippageBps || 50))));
  const cleanFeeWallet = isValidPubkeyStr(feeWallet) ? String(feeWallet).trim() : '';
  const requestedFeeBps = cleanFeeWallet
    ? Math.min(200, Math.max(0, Math.round(Number(feeBps || 0))))
    : 0;
  const cleanApiKey = String(apiKey || '').trim();
  const useV2 = Boolean(cleanApiKey && cleanFeeWallet && requestedFeeBps >= 50);

  if (useV2) {
    const referralFee = Math.min(255, Math.max(50, requestedFeeBps));
    const params = new URLSearchParams({
      inputMint: inToken.mint,
      outputMint: outToken.mint,
      amount: amountStr,
      slippageBps: String(cleanSlippage),
      referralAccount: cleanFeeWallet,
      referralFee: String(referralFee)
    });
    if (isValidPubkeyStr(taker)) {
      params.set('taker', String(taker).trim());
    }
    const json = await fetchJson(
      `${SWAP_V2_API_BASE}/order?${params.toString()}`,
      { headers: { 'x-api-key': cleanApiKey } },
      fetchImpl
    );
    const feeAccount = await deriveSwapFeeAccount(
      cleanFeeWallet,
      outToken.mint,
      outToken.tokenProgram || SPL_TOKEN_PROGRAM_ID
    );
    return {
      ok: true,
      mode: 'v2',
      inputMint: inToken.mint,
      outputMint: outToken.mint,
      inAmount: String(json.inAmount || amountStr),
      outAmount: String(json.outAmount || '0'),
      otherAmountThreshold: String(json.otherAmountThreshold || json.outAmount || '0'),
      priceImpactPct: Number(json.priceImpactPct || 0),
      slippageBps: cleanSlippage,
      feeBps: referralFee,
      feeAccount,
      routeLabels: extractRouteLabels(json),
      transaction: json.transaction || null,
      requestId: json.requestId || null,
      rawQuote: json
    };
  }

  const feeAccount = requestedFeeBps > 0
    ? await deriveSwapFeeAccount(cleanFeeWallet, outToken.mint, outToken.tokenProgram || SPL_TOKEN_PROGRAM_ID)
    : null;
  const activeFeeBps = feeAccount ? requestedFeeBps : 0;

  const params = new URLSearchParams({
    inputMint: inToken.mint,
    outputMint: outToken.mint,
    amount: amountStr,
    slippageBps: String(cleanSlippage)
  });
  if (activeFeeBps > 0) {
    params.set('platformFeeBps', String(activeFeeBps));
  }

  let json;
  if (cleanApiKey) {
    try {
      json = await fetchJson(
        `${SWAP_PRO_V1_API_BASE}/quote?${params.toString()}`,
        { headers: { 'x-api-key': cleanApiKey } },
        fetchImpl,
        8500,
        { retries: 1 }
      );
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        json = await fetchJson(
          `${SWAP_LITE_API_BASE}/quote?${params.toString()}`,
          {},
          fetchImpl,
          8500,
          { retries: 1 }
        );
      } else {
        throw err;
      }
    }
  } else {
    json = await fetchJson(
      `${SWAP_LITE_API_BASE}/quote?${params.toString()}`,
      {},
      fetchImpl,
      8500,
      { retries: 1 }
    );
  }

  return {
    ok: true,
    mode: 'v1',
    inputMint: inToken.mint,
    outputMint: outToken.mint,
    inAmount: String(json.inAmount || amountStr),
    outAmount: String(json.outAmount || '0'),
    otherAmountThreshold: String(json.otherAmountThreshold || json.outAmount || '0'),
    priceImpactPct: Number(json.priceImpactPct || 0),
    slippageBps: cleanSlippage,
    feeBps: activeFeeBps,
    feeAccount,
    routeLabels: extractRouteLabels(json),
    transaction: null,
    rawQuote: json
  };
}

export async function buildMainnetSwapTx({
  quoteResponse = null,
  userPublicKey = '',
  inputMint = '',
  outputMint = '',
  amountRaw = '',
  slippageBps = 50,
  feeWallet = '',
  feeBps = 0,
  priorityLamports = 'auto',
  priorityTier = 'High',
  jitoTipLamports = 0,
  bumpPriority = false,
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const signer = String(userPublicKey || '').trim();
  if (!isValidPubkeyStr(signer)) {
    throw new Error('Valid userPublicKey is required');
  }

  const rawFromArg = quoteResponse?.rawQuote || quoteResponse;
  const resolvedOut = resolveSwapToken(outputMint || rawFromArg?.outputMint);
  if (!resolvedOut) {
    throw new Error('outputMint or quoteResponse.outputMint is required');
  }

  const priorityCfg = resolvePriorityExecutionConfig(priorityTier, { bump: bumpPriority });
  const explicitPriorityOverride =
    priorityLamports !== undefined &&
    priorityLamports !== null &&
    priorityLamports !== 'auto' &&
    (typeof priorityLamports === 'object' || Number(priorityLamports) > 0);

  let effectivePriorityLamports = priorityLamports;
  let usedJitoTip = false;
  let resolvedJitoTipLamports = 0;

  if (explicitPriorityOverride) {
    if (typeof priorityLamports === 'object' && Number(priorityLamports?.jitoTipLamports) > 0) {
      usedJitoTip = true;
      resolvedJitoTipLamports = Math.round(Number(priorityLamports.jitoTipLamports));
    }
  } else {
    const requestedJito = Math.round(Number(jitoTipLamports || 0));
    if (requestedJito > 0 || priorityTier === 'VeryHigh' || priorityTier === 'veryHigh') {
      resolvedJitoTipLamports = requestedJito > 0 ? requestedJito : priorityCfg.jitoTipLamports;
      effectivePriorityLamports = { jitoTipLamports: resolvedJitoTipLamports };
      usedJitoTip = true;
    } else {
      effectivePriorityLamports = {
        priorityLevelWithMaxLamports: {
          priorityLevel: priorityCfg.priorityLevel,
          maxLamports: priorityCfg.maxPriorityLamports,
          global: false
        }
      };
    }
  }

  const cleanFeeWallet = isValidPubkeyStr(feeWallet) ? String(feeWallet).trim() : '';
  const cleanApiKey = String(apiKey || '').trim();
  const requestedFeeBps = cleanFeeWallet
    ? Math.min(200, Math.max(0, Math.round(Number(feeBps || 0))))
    : 0;
  const useV2 = Boolean(cleanApiKey && cleanFeeWallet && requestedFeeBps >= 50);

  if (useV2 && !rawFromArg?.transaction && inputMint && amountRaw) {
    const v2Order = await fetchMainnetSwapQuote({
      inputMint,
      outputMint: resolvedOut.mint,
      amountRaw,
      slippageBps,
      taker: signer,
      feeWallet: cleanFeeWallet,
      feeBps: requestedFeeBps,
      apiKey: cleanApiKey,
      fetchImpl
    });
    if (!v2Order.transaction) {
      throw new Error('Swap V2 order did not return a signable transaction');
    }
    return {
      ok: true,
      mode: 'v2',
      swapTransaction: v2Order.transaction,
      lastValidBlockHeight: null,
      prioritizationFeeLamports: null,
      feeBps: v2Order.feeBps,
      feeAccount: v2Order.feeAccount,
      quote: v2Order,
      usedJitoTip,
      priorityLevel: priorityCfg.priorityLevel,
      jitoTipLamports: resolvedJitoTipLamports
    };
  }

  let effectiveQuote = rawFromArg;
  let activeFeeBps = requestedFeeBps;
  let feeAccount = activeFeeBps > 0
    ? await deriveSwapFeeAccount(cleanFeeWallet, resolvedOut.mint, resolvedOut.tokenProgram || SPL_TOKEN_PROGRAM_ID)
    : null;

  if (!effectiveQuote) {
    const fresh = await fetchMainnetSwapQuote({
      inputMint,
      outputMint: resolvedOut.mint,
      amountRaw,
      slippageBps,
      taker: signer,
      feeWallet: cleanFeeWallet,
      feeBps: requestedFeeBps,
      apiKey: cleanApiKey,
      fetchImpl
    });
    effectiveQuote = fresh.rawQuote;
    activeFeeBps = fresh.feeBps;
    feeAccount = fresh.feeAccount;
  }

  if (effectiveQuote?.transaction) {
    return {
      ok: true,
      mode: 'v2',
      swapTransaction: effectiveQuote.transaction,
      lastValidBlockHeight: null,
      prioritizationFeeLamports: null,
      feeBps: activeFeeBps,
      feeAccount,
      usedJitoTip,
      priorityLevel: priorityCfg.priorityLevel,
      jitoTipLamports: resolvedJitoTipLamports
    };
  }

  const sendV1Swap = async (qResp, fAcct) => {
    const qHasFee = Boolean(qResp?.platformFee?.feeBps > 0);
    const reqBody = {
      quoteResponse: qResp,
      userPublicKey: signer,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: effectivePriorityLamports,
      ...(fAcct && (qHasFee || activeFeeBps > 0) ? { feeAccount: fAcct } : {})
    };
    const reqInit = (headersExtra = {}) => ({
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headersExtra },
      body: JSON.stringify(reqBody)
    });
    if (cleanApiKey) {
      try {
        return await fetchJson(
          `${SWAP_PRO_V1_API_BASE}/swap`,
          reqInit({ 'x-api-key': cleanApiKey }),
          fetchImpl,
          8500,
          { retries: 1 }
        );
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) {
          return fetchJson(`${SWAP_LITE_API_BASE}/swap`, reqInit(), fetchImpl, 8500, { retries: 1 });
        }
        throw err;
      }
    }
    return fetchJson(`${SWAP_LITE_API_BASE}/swap`, reqInit(), fetchImpl, 8500, { retries: 1 });
  };

  let json;
  let feeFallbackZero = false;
  try {
    json = await sendV1Swap(effectiveQuote, feeAccount);
  } catch (err) {
    const errMsg = String(err?.message || '');
    const hadFee = Boolean(feeAccount && (effectiveQuote?.platformFee?.feeBps > 0 || activeFeeBps > 0));
    if (hadFee && /fee|account|mint|token|invalid/i.test(errMsg)) {
      const zeroInMint = inputMint || effectiveQuote?.inputMint || '';
      const zeroAmt = amountRaw || effectiveQuote?.inAmount || '';
      if (zeroInMint && zeroAmt) {
        const freshZero = await fetchMainnetSwapQuote({
          inputMint: zeroInMint,
          outputMint: resolvedOut.mint,
          amountRaw: zeroAmt,
          slippageBps,
          taker: signer,
          feeWallet: '',
          feeBps: 0,
          apiKey: cleanApiKey,
          fetchImpl
        });
        effectiveQuote = freshZero.rawQuote;
      } else {
        effectiveQuote = { ...effectiveQuote, platformFee: null };
      }
      activeFeeBps = 0;
      feeAccount = null;
      feeFallbackZero = true;
      json = await sendV1Swap(effectiveQuote, null);
    } else {
      throw err;
    }
  }

  if (!json?.swapTransaction) {
    throw new Error('Swap builder did not return swapTransaction');
  }

  const finalHasFee = Boolean(effectiveQuote?.platformFee?.feeBps > 0);
  return {
    ok: true,
    mode: 'v1',
    swapTransaction: json.swapTransaction,
    lastValidBlockHeight: json.lastValidBlockHeight ?? null,
    prioritizationFeeLamports: json.prioritizationFeeLamports ?? null,
    feeBps: finalHasFee ? Number(effectiveQuote.platformFee.feeBps) : activeFeeBps,
    feeAccount,
    feeFallbackZero,
    usedJitoTip,
    priorityLevel: priorityCfg.priorityLevel,
    jitoTipLamports: resolvedJitoTipLamports
  };
}
