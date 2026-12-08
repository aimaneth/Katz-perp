import { SPL_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../clusters.js';
import { KATZ_MARKETS } from '../markets.js';
import { fetchMarketCandlesWithSource } from '../oracles.js';
import { deriveAssociatedTokenAddress } from '../transport.js';

export const SPOT_PRICE_LITE_API_BASE = 'https://lite-api.jup.ag/price/v3';
export const SPOT_TOKEN_SEARCH_API_BASE = 'https://lite-api.jup.ag/tokens/v2/search';
export const TRIGGER_LITE_API_BASE = 'https://lite-api.jup.ag/trigger/v1';
export const TRIGGER_PRO_API_BASE = 'https://api.jup.ag/trigger/v1';
export const RECURRING_LITE_API_BASE = 'https://lite-api.jup.ag/recurring/v1';
export const RECURRING_PRO_API_BASE = 'https://api.jup.ag/recurring/v1';
export const GECKOTERMINAL_API_BASE = 'https://api.geckoterminal.com/api/v2/networks/solana';

const SOLANA_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isValidPubkey(v) {
  return SOLANA_PUBKEY_RE.test(String(v || '').trim());
}

function stockToken({
  symbol,
  name,
  mint,
  decimals = 8,
  underlyingTicker,
  perpMarketId = null,
  initialPrice = 100
}) {
  return {
    symbol,
    name,
    mint,
    decimals,
    tokenProgram: TOKEN_2022_PROGRAM_ID,
    category: 'STOCKS',
    assetClass: 'stock',
    complianceCategory: 'stock_spot',
    standard: 'Token-2022',
    underlyingTicker,
    perpMarketId,
    initialPrice,
    logo: `/tokens/${symbol.toLowerCase()}.png`
  };
}

function cryptoSpotToken({
  symbol,
  name,
  mint,
  decimals,
  tokenProgram = SPL_TOKEN_PROGRAM_ID,
  category = 'CRYPTO',
  perpMarketId = null,
  initialPrice = 1,
  logo = `/tokens/${symbol.toLowerCase()}.png`
}) {
  return {
    symbol,
    name,
    mint,
    decimals,
    tokenProgram,
    category,
    assetClass: category === 'STABLES' ? 'stable' : 'crypto',
    complianceCategory: 'crypto_spot',
    standard: tokenProgram === TOKEN_2022_PROGRAM_ID ? 'Token-2022' : 'SPL',
    underlyingTicker: symbol,
    perpMarketId,
    initialPrice,
    logo
  };
}

export const SPOT_TOKEN_CATALOG = [
  // Verified Liquid Tokenized US Equities & ETFs (xStocks · Token-2022 on Solana Mainnet)
  stockToken({
    symbol: 'NVDAx',
    name: 'NVIDIA xStock',
    mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    underlyingTicker: 'NVDA',
    perpMarketId: 'NVDA-PERP',
    initialPrice: 130.0
  }),
  stockToken({
    symbol: 'TSLAx',
    name: 'Tesla xStock',
    mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',
    underlyingTicker: 'TSLA',
    perpMarketId: 'TSLA-PERP',
    initialPrice: 356.5
  }),
  stockToken({
    symbol: 'AAPLx',
    name: 'Apple xStock',
    mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
    underlyingTicker: 'AAPL',
    initialPrice: 351.5
  }),
  stockToken({
    symbol: 'SPYx',
    name: 'SP500 xStock',
    mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
    underlyingTicker: 'SPY',
    perpMarketId: 'SP500-PERP',
    initialPrice: 722.0
  }),
  stockToken({
    symbol: 'QQQx',
    name: 'Nasdaq xStock',
    mint: 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ',
    underlyingTicker: 'QQQ',
    perpMarketId: 'QQQ-PERP',
    initialPrice: 647.5
  }),
  stockToken({
    symbol: 'GOOGLx',
    name: 'Alphabet xStock',
    mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN',
    underlyingTicker: 'GOOGL',
    perpMarketId: 'GOOGL-PERP',
    initialPrice: 286.0
  }),
  stockToken({
    symbol: 'METAx',
    name: 'Meta xStock',
    mint: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu',
    underlyingTicker: 'META',
    perpMarketId: 'META-PERP',
    initialPrice: 662.0
  }),
  stockToken({
    symbol: 'AMZNx',
    name: 'Amazon xStock',
    mint: 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg',
    underlyingTicker: 'AMZN',
    initialPrice: 259.6
  }),
  stockToken({
    symbol: 'MSFTx',
    name: 'Microsoft xStock',
    mint: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX',
    underlyingTicker: 'MSFT',
    initialPrice: 470.5
  }),
  stockToken({
    symbol: 'COINx',
    name: 'Coinbase xStock',
    mint: 'Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu',
    underlyingTicker: 'COIN',
    initialPrice: 96.0
  }),
  stockToken({
    symbol: 'MSTRx',
    name: 'MicroStrategy xStock',
    mint: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ',
    underlyingTicker: 'MSTR',
    perpMarketId: 'MSTR-PERP',
    initialPrice: 61.5
  }),
  stockToken({
    symbol: 'HOODx',
    name: 'Robinhood xStock',
    mint: 'XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg',
    underlyingTicker: 'HOOD',
    perpMarketId: 'HOOD-PERP',
    initialPrice: 67.9
  }),
  stockToken({
    symbol: 'PLTRx',
    name: 'Palantir xStock',
    mint: 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4',
    underlyingTicker: 'PLTR',
    perpMarketId: 'PLTR-PERP',
    initialPrice: 184.2
  }),
  stockToken({
    symbol: 'CRCLx',
    name: 'Circle xStock',
    mint: 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1',
    underlyingTicker: 'CRCL',
    perpMarketId: 'CRCL-PERP',
    initialPrice: 45.6
  }),
  stockToken({
    symbol: 'GLDx',
    name: 'Gold xStock',
    mint: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re',
    underlyingTicker: 'GLD',
    perpMarketId: 'XAU-PERP',
    initialPrice: 345.0
  }),

  // Solana Spot Crypto & Memecoins
  cryptoSpotToken({
    symbol: 'SOL',
    name: 'Solana',
    mint: 'So11111111111111111111111111111111111111112',
    decimals: 9,
    category: 'SOLANA',
    perpMarketId: 'SOL-PERP',
    initialPrice: 58.9
  }),
  cryptoSpotToken({
    symbol: 'jitoSOL',
    name: 'Jito Staked SOL',
    mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
    decimals: 9,
    category: 'SOLANA',
    perpMarketId: 'SOL-PERP',
    initialPrice: 63.6
  }),
  cryptoSpotToken({
    symbol: 'WBTC',
    name: 'Wrapped Bitcoin',
    mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
    decimals: 8,
    category: 'CRYPTO',
    perpMarketId: 'BTC-PERP',
    initialPrice: 46400
  }),
  cryptoSpotToken({
    symbol: 'WETH',
    name: 'Wrapped Ether',
    mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
    decimals: 8,
    category: 'CRYPTO',
    perpMarketId: 'ETH-PERP',
    initialPrice: 1412
  }),
  cryptoSpotToken({
    symbol: 'JUP',
    name: 'Jupiter',
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    decimals: 6,
    category: 'SOLANA',
    perpMarketId: 'JUP-PERP',
    initialPrice: 0.197
  }),
  cryptoSpotToken({
    symbol: 'RAY',
    name: 'Raydium',
    mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
    decimals: 6,
    category: 'SOLANA',
    perpMarketId: 'RAY-PERP',
    initialPrice: 0.72,
    logo: '/tokens/ray.jpg'
  }),
  cryptoSpotToken({
    symbol: 'PYTH',
    name: 'Pyth Network',
    mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
    decimals: 6,
    category: 'SOLANA',
    perpMarketId: 'PYTH-PERP',
    initialPrice: 0.085
  }),
  cryptoSpotToken({
    symbol: 'JTO',
    name: 'Jito',
    mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
    decimals: 9,
    category: 'SOLANA',
    perpMarketId: 'JTO-PERP',
    initialPrice: 0.45
  }),
  cryptoSpotToken({
    symbol: 'HNT',
    name: 'Helium',
    mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',
    decimals: 8,
    category: 'CRYPTO',
    perpMarketId: 'HNT-PERP',
    initialPrice: 2.1
  }),
  cryptoSpotToken({
    symbol: 'BONK',
    name: 'Bonk',
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    decimals: 5,
    category: 'MEMES',
    perpMarketId: 'BONK-PERP',
    initialPrice: 0.000012
  }),
  cryptoSpotToken({
    symbol: 'WIF',
    name: 'dogwifhat',
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'WIF-PERP',
    initialPrice: 0.12
  }),
  cryptoSpotToken({
    symbol: 'PENGU',
    name: 'Pudgy Penguins',
    mint: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'PENGU-PERP',
    initialPrice: 0.0033
  }),
  cryptoSpotToken({
    symbol: 'TRUMP',
    name: 'OFFICIAL TRUMP',
    mint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'TRUMP-PERP',
    initialPrice: 0.75
  }),
  cryptoSpotToken({
    symbol: 'FARTCOIN',
    name: 'Fartcoin',
    mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'FARTCOIN-PERP',
    initialPrice: 0.059,
    logo: '/tokens/fartcoin.jpg'
  }),
  cryptoSpotToken({
    symbol: 'PUMP',
    name: 'Pump',
    mint: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn',
    decimals: 6,
    tokenProgram: TOKEN_2022_PROGRAM_ID,
    category: 'MEMES',
    perpMarketId: 'PUMP-PERP',
    initialPrice: 0.00235,
    logo: '/tokens/pump.jpg'
  }),

  // Stablecoins
  cryptoSpotToken({
    symbol: 'USDC',
    name: 'USD Coin',
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    decimals: 6,
    category: 'STABLES',
    initialPrice: 1.0
  }),
  cryptoSpotToken({
    symbol: 'USDT',
    name: 'Tether USD',
    mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    decimals: 6,
    category: 'STABLES',
    initialPrice: 1.0
  })
];

const SPOT_BY_MINT = new Map(SPOT_TOKEN_CATALOG.map((t) => [t.mint, t]));
const SPOT_BY_SYMBOL = new Map(SPOT_TOKEN_CATALOG.map((t) => [t.symbol.toUpperCase(), t]));

export function findSpotToken(symbolOrMint) {
  const clean = String(symbolOrMint || '').trim();
  if (!clean) return null;
  if (SPOT_BY_MINT.has(clean)) return SPOT_BY_MINT.get(clean);
  const upper = clean.toUpperCase();
  if (upper === 'WSOL') return SPOT_BY_SYMBOL.get('SOL') || null;
  if (SPOT_BY_SYMBOL.has(upper)) return SPOT_BY_SYMBOL.get(upper);
  return null;
}

async function fetchJsonWithTimeout(url, options = {}, fetchImpl = fetch, timeoutMs = 8500) {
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
    if (!res.ok) {
      throw new Error(String(json?.error || json?.message || `Spot API HTTP ${res.status}`));
    }
    return json;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchSpotTokenPrices(mints = [], fetchImpl = fetch) {
  const unique = Array.from(
    new Set(
      (Array.isArray(mints) ? mints : [])
        .map((m) => String(m || '').trim())
        .filter((m) => isValidPubkey(m))
    )
  );
  if (unique.length === 0) return {};

  const out = {};
  const chunks = [];
  for (let i = 0; i < unique.length; i += 15) {
    chunks.push(unique.slice(i, i + 15));
  }

  const settled = await Promise.allSettled(
    chunks.map((chunk) =>
      fetchJsonWithTimeout(`${SPOT_PRICE_LITE_API_BASE}?ids=${chunk.join(',')}`, {}, fetchImpl, 5500)
    )
  );
  for (const res of settled) {
    if (res.status !== 'fulfilled' || !res.value || typeof res.value !== 'object') continue;
    for (const [mint, row] of Object.entries(res.value)) {
      if (!row || !Number.isFinite(Number(row.usdPrice))) continue;
      out[mint] = {
        usdPrice: Number(row.usdPrice),
        priceChange24h: Number.isFinite(Number(row.priceChange24h)) ? Number(row.priceChange24h) : null,
        liquidity: Number.isFinite(Number(row.liquidity)) ? Number(row.liquidity) : 0,
        decimals: Number(row.decimals ?? 6)
      };
    }
  }
  return out;
}

export async function searchSpotTokens(query, fetchImpl = fetch) {
  const q = String(query || '').trim();
  if (!q) return [];
  const rows = await fetchJsonWithTimeout(
    `${SPOT_TOKEN_SEARCH_API_BASE}?query=${encodeURIComponent(q)}`,
    {},
    fetchImpl,
    5500
  );
  const list = Array.isArray(rows) ? rows : [];
  return list
    .filter((item) => isValidPubkey(item?.id))
    .slice(0, 25)
    .map((item) => {
      const known = findSpotToken(item.id);
      const isToken2022 = item.tokenProgram === TOKEN_2022_PROGRAM_ID;
      const isStock =
        Boolean(known?.assetClass === 'stock') ||
        (isToken2022 && String(item.id).startsWith('Xs') && /xStock/i.test(String(item.name || '')));
      return {
        symbol: item.symbol || known?.symbol || item.id.slice(0, 4),
        name: item.name || known?.name || item.symbol || item.id,
        mint: item.id,
        decimals: Number(item.decimals ?? known?.decimals ?? 6),
        tokenProgram: item.tokenProgram || known?.tokenProgram || SPL_TOKEN_PROGRAM_ID,
        standard: (item.tokenProgram || known?.tokenProgram) === TOKEN_2022_PROGRAM_ID ? 'Token-2022' : 'SPL',
        category: known?.category || (isStock ? 'STOCKS' : 'CRYPTO'),
        assetClass: known?.assetClass || (isStock ? 'stock' : 'crypto'),
        complianceCategory: isStock ? 'stock_spot' : 'crypto_spot',
        perpMarketId: known?.perpMarketId || null,
        logo: known?.logo || '',
        logoUrl: item.icon || '',
        usdPrice: Number.isFinite(Number(item.usdPrice)) ? Number(item.usdPrice) : null,
        priceChange24h: null,
        liquidity: Number.isFinite(Number(item.liquidity)) ? Number(item.liquidity) : 0
      };
    });
}

const GECKO_INTERVAL_MAP = {
  '1m': { tf: 'minute', agg: 1 },
  '5m': { tf: 'minute', agg: 5 },
  '15m': { tf: 'minute', agg: 15 },
  '1h': { tf: 'hour', agg: 1 },
  '4h': { tf: 'hour', agg: 4 },
  '1D': { tf: 'day', agg: 1 }
};

export async function fetchSpotTokenCandles(mint, interval = '1h', limit = 120, fetchImpl = fetch) {
  const cleanMint = String(mint || '').trim();
  const known = findSpotToken(cleanMint);
  const targetMint = known?.mint || cleanMint;
  if (!isValidPubkey(targetMint)) {
    throw new Error('Valid Solana token mint is required for spot candles.');
  }
  const spec = GECKO_INTERVAL_MAP[interval] || GECKO_INTERVAL_MAP['1h'];
  const safeLimit = Math.min(300, Math.max(20, Math.round(Number(limit || 120))));

  try {
    const poolsJson = await fetchJsonWithTimeout(
      `${GECKOTERMINAL_API_BASE}/tokens/${targetMint}/pools?page=1`,
      {},
      fetchImpl,
      5500
    );
    const poolRow = Array.isArray(poolsJson?.data) ? poolsJson.data[0] : null;
    const poolAddr = String(poolRow?.id || '').replace(/^solana_/, '');
    if (poolAddr) {
      const ohlcvJson = await fetchJsonWithTimeout(
        `${GECKOTERMINAL_API_BASE}/pools/${poolAddr}/ohlcv/${spec.tf}?aggregate=${spec.agg}&limit=${safeLimit}`,
        {},
        fetchImpl,
        5500
      );
      const rawList = ohlcvJson?.data?.attributes?.ohlcv_list;
      if (Array.isArray(rawList) && rawList.length > 0) {
        const dedup = new Map();
        for (const row of rawList) {
          if (!Array.isArray(row) || row.length < 5) continue;
          const time = Math.floor(Number(row[0]));
          const open = Number(row[1]);
          const high = Number(row[2]);
          const low = Number(row[3]);
          const close = Number(row[4]);
          const volume = Number(row[5] || 0);
          if ([time, open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) {
            dedup.set(time, { time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
          }
        }
        const candles = Array.from(dedup.values()).sort((a, b) => a.time - b.time);
        if (candles.length > 0) {
          return { source: 'Solana DEX Pools', candles, poolAddress: poolAddr };
        }
      }
    }
  } catch {
    // Fall back to linked perp oracle feed if available
  }

  if (known?.perpMarketId) {
    const m = KATZ_MARKETS.find((x) => x.id === known.perpMarketId);
    if (m) {
      const res = await fetchMarketCandlesWithSource(m, interval, safeLimit);
      return { source: res.source || 'Benchmark Feed', candles: res.candles, poolAddress: null };
    }
  }

  return { source: 'Unavailable', candles: [], poolAddress: null };
}

async function rpcCall(rpcUrl, method, params, fetchImpl = fetch) {
  const json = await fetchJsonWithTimeout(
    rpcUrl,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params })
    },
    fetchImpl,
    6000
  );
  if (json?.error) {
    throw new Error(json.error.message || JSON.stringify(json.error));
  }
  return json?.result;
}

export async function fetchWalletSpotBalances(rpcUrl, walletAddress, fetchImpl = fetch) {
  const cleanWallet = String(walletAddress || '').trim();
  if (!isValidPubkey(cleanWallet)) {
    return { walletAddress: null, sol: 0, tokens: [] };
  }

  const [balRes, splRes, t22Res] = await Promise.allSettled([
    rpcCall(rpcUrl, 'getBalance', [cleanWallet, { commitment: 'confirmed' }], fetchImpl),
    rpcCall(
      rpcUrl,
      'getTokenAccountsByOwner',
      [cleanWallet, { programId: SPL_TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
      fetchImpl
    ),
    rpcCall(
      rpcUrl,
      'getTokenAccountsByOwner',
      [cleanWallet, { programId: TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
      fetchImpl
    )
  ]);

  const sol = balRes.status === 'fulfilled' ? Number(balRes.value?.value || 0) / 1e9 : 0;
  const byMint = new Map();

  const ingest = (res, programId) => {
    if (res.status !== 'fulfilled') return;
    const rows = Array.isArray(res.value?.value) ? res.value.value : [];
    for (const acc of rows) {
      const info = acc?.account?.data?.parsed?.info;
      const mint = String(info?.mint || '').trim();
      const ta = info?.tokenAmount;
      if (!mint || !ta) continue;
      const raw = BigInt(String(ta.amount || '0'));
      if (raw <= 0n) continue;
      const decimals = Number(ta.decimals ?? 0);
      const prev = byMint.get(mint);
      const known = findSpotToken(mint);
      const nextRaw = (prev ? BigInt(prev.amountRaw) : 0n) + raw;
      const nextUi = Number(nextRaw) / Math.pow(10, decimals);
      byMint.set(mint, {
        mint,
        symbol: known?.symbol || mint.slice(0, 5),
        name: known?.name || `SPL (${mint.slice(0, 4)}...${mint.slice(-4)})`,
        decimals,
        amountRaw: nextRaw.toString(),
        amountUi: nextUi,
        tokenProgram: programId,
        standard: programId === TOKEN_2022_PROGRAM_ID ? 'Token-2022' : 'SPL',
        assetClass: known?.assetClass || 'crypto',
        logo: known?.logo || ''
      });
    }
  };

  ingest(splRes, SPL_TOKEN_PROGRAM_ID);
  ingest(t22Res, TOKEN_2022_PROGRAM_ID);

  return {
    walletAddress: cleanWallet,
    sol,
    tokens: Array.from(byMint.values()).sort((a, b) => b.amountUi - a.amountUi)
  };
}

function resolveTriggerBase(apiKey) {
  return String(apiKey || '').trim() ? TRIGGER_PRO_API_BASE : TRIGGER_LITE_API_BASE;
}

function resolveRecurringBase(apiKey) {
  return String(apiKey || '').trim() ? RECURRING_PRO_API_BASE : RECURRING_LITE_API_BASE;
}

export async function fetchSpotLimitOrders({
  user,
  orderStatus = 'active',
  page = 1,
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const cleanUser = String(user || '').trim();
  if (!isValidPubkey(cleanUser)) {
    return { ok: true, orders: [], totalItems: 0, page: 1 };
  }
  const base = resolveTriggerBase(apiKey);
  const headers = apiKey ? { 'x-api-key': String(apiKey).trim() } : {};
  const qs = new URLSearchParams({
    user: cleanUser,
    orderStatus: orderStatus === 'history' ? 'history' : 'active',
    page: String(Math.max(1, Number(page || 1)))
  });
  const json = await fetchJsonWithTimeout(`${base}/getTriggerOrders?${qs.toString()}`, { headers }, fetchImpl, 7500);
  const rawOrders = Array.isArray(json?.orders) ? json.orders : [];
  return {
    ok: true,
    user: cleanUser,
    orderStatus: orderStatus === 'history' ? 'history' : 'active',
    page: Number(json?.page || 1),
    totalItems: Number(json?.totalItems || rawOrders.length),
    orders: rawOrders.map((o) => {
      const inTok = findSpotToken(o.inputMint);
      const outTok = findSpotToken(o.outputMint);
      return {
        orderKey: o.orderKey || o.order || '',
        inputMint: o.inputMint,
        outputMint: o.outputMint,
        inputSymbol: inTok?.symbol || String(o.inputMint || '').slice(0, 4),
        outputSymbol: outTok?.symbol || String(o.outputMint || '').slice(0, 4),
        makingAmount: String(o.rawMakingAmount || o.makingAmount || '0'),
        takingAmount: String(o.rawTakingAmount || o.takingAmount || '0'),
        makingAmountUi: Number(o.makingAmount || 0),
        takingAmountUi: Number(o.takingAmount || 0),
        remainingMakingAmountUi: Number(o.remainingMakingAmount ?? o.makingAmount ?? 0),
        status: o.status || 'Open',
        expiredAt: o.expiredAt || null,
        createdAt: o.createdAt || null
      };
    })
  };
}

export async function buildSpotLimitOrderTx({
  maker,
  payer = '',
  inputMint,
  outputMint,
  makingAmount,
  takingAmount,
  expiredAt = null,
  feeBps = 0,
  feeWallet = '',
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const cleanMaker = String(maker || '').trim();
  const cleanPayer = String(payer || maker || '').trim();
  const inTok = findSpotToken(inputMint) || (isValidPubkey(inputMint) ? { mint: String(inputMint).trim(), tokenProgram: SPL_TOKEN_PROGRAM_ID } : null);
  const outTok = findSpotToken(outputMint) || (isValidPubkey(outputMint) ? { mint: String(outputMint).trim(), tokenProgram: SPL_TOKEN_PROGRAM_ID } : null);

  if (!isValidPubkey(cleanMaker)) throw new Error('Valid maker wallet address is required.');
  if (!inTok || !outTok) throw new Error('Valid inputMint and outputMint are required.');
  if (inTok.mint === outTok.mint) throw new Error('Input and output tokens must be different.');

  const mkStr = String(makingAmount ?? '').trim();
  const tkStr = String(takingAmount ?? '').trim();
  if (!/^\d+$/.test(mkStr) || BigInt(mkStr) <= 0n) throw new Error('makingAmount must be a positive integer.');
  if (!/^\d+$/.test(tkStr) || BigInt(tkStr) <= 0n) throw new Error('takingAmount must be a positive integer.');

  const base = resolveTriggerBase(apiKey);
  const headers = {
    'content-type': 'application/json',
    ...(apiKey ? { 'x-api-key': String(apiKey).trim() } : {})
  };

  const cleanFeeWallet = isValidPubkey(feeWallet) ? String(feeWallet).trim() : '';
  const requestedFeeBps = cleanFeeWallet ? Math.min(200, Math.max(0, Math.round(Number(feeBps || 0)))) : 0;
  let feeAccount = null;
  if (requestedFeeBps > 0) {
    try {
      const [ata] = await deriveAssociatedTokenAddress(
        cleanFeeWallet,
        outTok.mint,
        outTok.tokenProgram || SPL_TOKEN_PROGRAM_ID
      );
      feeAccount = String(ata);
    } catch {
      feeAccount = null;
    }
  }

  const sendCreate = async (withFee) => {
    const params = {
      makingAmount: mkStr,
      takingAmount: tkStr,
      ...(expiredAt ? { expiredAt: String(Math.floor(Number(expiredAt))) } : {}),
      ...(withFee && feeAccount && requestedFeeBps > 0 ? { feeBps: String(requestedFeeBps) } : {})
    };
    const body = {
      inputMint: inTok.mint,
      outputMint: outTok.mint,
      maker: cleanMaker,
      payer: cleanPayer,
      params,
      computeUnitPrice: 'auto',
      ...(withFee && feeAccount && requestedFeeBps > 0 ? { feeAccount } : {})
    };
    return fetchJsonWithTimeout(`${base}/createOrder`, { method: 'POST', headers, body: JSON.stringify(body) }, fetchImpl, 8500);
  };

  let res;
  let feeFallbackZero = false;
  try {
    res = await sendCreate(true);
  } catch (err) {
    if (feeAccount && requestedFeeBps > 0 && /fee|account|mint|token/i.test(String(err?.message || ''))) {
      res = await sendCreate(false);
      feeFallbackZero = true;
    } else {
      throw err;
    }
  }

  if (!res?.transaction) {
    throw new Error('Trigger order builder did not return a transaction.');
  }

  return {
    ok: true,
    order: res.order || null,
    requestId: res.requestId || null,
    transaction: res.transaction,
    feeBps: feeFallbackZero ? 0 : (feeAccount ? requestedFeeBps : 0),
    feeFallbackZero
  };
}

export async function buildCancelSpotLimitOrderTx({
  maker,
  order,
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const cleanMaker = String(maker || '').trim();
  const cleanOrder = String(order || '').trim();
  if (!isValidPubkey(cleanMaker) || !isValidPubkey(cleanOrder)) {
    throw new Error('Valid maker wallet and order public key are required.');
  }
  const base = resolveTriggerBase(apiKey);
  const headers = {
    'content-type': 'application/json',
    ...(apiKey ? { 'x-api-key': String(apiKey).trim() } : {})
  };
  const res = await fetchJsonWithTimeout(
    `${base}/cancelOrder`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ maker: cleanMaker, order: cleanOrder, computeUnitPrice: 'auto' })
    },
    fetchImpl,
    8500
  );
  if (!res?.transaction) {
    throw new Error('Trigger cancel builder did not return a transaction.');
  }
  return {
    ok: true,
    requestId: res.requestId || null,
    transaction: res.transaction
  };
}

export async function fetchSpotDcaOrders({
  user,
  orderStatus = 'active',
  page = 1,
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const cleanUser = String(user || '').trim();
  if (!isValidPubkey(cleanUser)) {
    return { ok: true, orders: [], totalItems: 0, page: 1 };
  }
  const base = resolveRecurringBase(apiKey);
  const headers = apiKey ? { 'x-api-key': String(apiKey).trim() } : {};
  const qs = new URLSearchParams({
    user: cleanUser,
    orderStatus: orderStatus === 'history' ? 'history' : 'active',
    recurringType: 'time',
    includeFailedTx: 'false',
    page: String(Math.max(1, Number(page || 1)))
  });
  const json = await fetchJsonWithTimeout(`${base}/getRecurringOrders?${qs.toString()}`, { headers }, fetchImpl, 7500);
  const rawOrders = Array.isArray(json?.time) ? json.time : [];
  return {
    ok: true,
    user: cleanUser,
    orderStatus: orderStatus === 'history' ? 'history' : 'active',
    page: Number(json?.page || 1),
    totalItems: Number(json?.totalItems || rawOrders.length),
    orders: rawOrders.map((o) => {
      const inTok = findSpotToken(o.inputMint);
      const outTok = findSpotToken(o.outputMint);
      return {
        orderKey: o.orderKey || o.order || '',
        inputMint: o.inputMint,
        outputMint: o.outputMint,
        inputSymbol: inTok?.symbol || String(o.inputMint || '').slice(0, 4),
        outputSymbol: outTok?.symbol || String(o.outputMint || '').slice(0, 4),
        inDeposited: String(o.inDeposited || '0'),
        inWithdrawn: String(o.inWithdrawn || '0'),
        inUsed: String(o.inUsed || '0'),
        outReceived: String(o.outReceived || '0'),
        cycleFrequency: Number(o.cycleFrequency || 0),
        inAmountPerCycle: String(o.inAmountPerCycle || '0'),
        createdAt: o.createdAt || null
      };
    })
  };
}

export async function buildSpotDcaCreateTx({
  user,
  inputMint,
  outputMint,
  inAmount,
  numberOfOrders,
  intervalSec,
  minPrice = null,
  maxPrice = null,
  startAt = null,
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const cleanUser = String(user || '').trim();
  const inTok = findSpotToken(inputMint) || (isValidPubkey(inputMint) ? { mint: String(inputMint).trim() } : null);
  const outTok = findSpotToken(outputMint) || (isValidPubkey(outputMint) ? { mint: String(outputMint).trim() } : null);
  if (!isValidPubkey(cleanUser)) throw new Error('Valid user wallet is required.');
  if (!inTok || !outTok) throw new Error('Valid inputMint and outputMint are required.');
  if (inTok.mint === outTok.mint) throw new Error('Input and output tokens must be different.');

  const amtNum = Number(inAmount);
  const ordersNum = Math.round(Number(numberOfOrders || 0));
  const intNum = Math.round(Number(intervalSec || 0));
  if (!Number.isFinite(amtNum) || amtNum <= 0) throw new Error('inAmount must be positive.');
  if (!Number.isFinite(ordersNum) || ordersNum < 2) throw new Error('DCA requires at least 2 recurring orders.');
  if (!Number.isFinite(intNum) || intNum < 60) throw new Error('DCA interval must be at least 60 seconds.');

  const base = resolveRecurringBase(apiKey);
  const headers = {
    'content-type': 'application/json',
    ...(apiKey ? { 'x-api-key': String(apiKey).trim() } : {})
  };
  const body = {
    user: cleanUser,
    inputMint: inTok.mint,
    outputMint: outTok.mint,
    params: {
      time: {
        inAmount: Math.round(amtNum),
        numberOfOrders: ordersNum,
        interval: intNum,
        minPrice: minPrice === null || minPrice === '' ? null : Number(minPrice),
        maxPrice: maxPrice === null || maxPrice === '' ? null : Number(maxPrice),
        startAt: startAt || null
      }
    }
  };
  const res = await fetchJsonWithTimeout(`${base}/createOrder`, { method: 'POST', headers, body: JSON.stringify(body) }, fetchImpl, 8500);
  if (!res?.transaction) {
    throw new Error('Recurring DCA builder did not return a transaction.');
  }
  return {
    ok: true,
    requestId: res.requestId || null,
    transaction: res.transaction
  };
}

export async function buildSpotDcaCancelTx({
  user,
  order,
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const cleanUser = String(user || '').trim();
  const cleanOrder = String(order || '').trim();
  if (!isValidPubkey(cleanUser) || !isValidPubkey(cleanOrder)) {
    throw new Error('Valid user wallet and recurring order public key are required.');
  }
  const base = resolveRecurringBase(apiKey);
  const headers = {
    'content-type': 'application/json',
    ...(apiKey ? { 'x-api-key': String(apiKey).trim() } : {})
  };
  const res = await fetchJsonWithTimeout(
    `${base}/cancelOrder`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ user: cleanUser, order: cleanOrder, recurringType: 'time' })
    },
    fetchImpl,
    8500
  );
  if (!res?.transaction) {
    throw new Error('Recurring cancel builder did not return a transaction.');
  }
  return {
    ok: true,
    requestId: res.requestId || null,
    transaction: res.transaction
  };
}
