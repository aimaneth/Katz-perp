import { SPL_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../clusters.js';
import { BITMAE_MARKETS } from '../markets.js';
import { fetchMarketCandlesWithSource } from '../oracles.js';
import { fetchPacificaKlines } from './pacifica.js';
import { deriveAssociatedTokenAddress } from '../transport.js';

export const SPOT_PRICE_LITE_API_BASE = 'https://lite-api.jup.ag/price/v3';
export const SPOT_PRICE_PRO_API_BASE = 'https://api.jup.ag/price/v3';
export const SPOT_TOKENS_V2_LITE_BASE = 'https://lite-api.jup.ag/tokens/v2';
export const SPOT_TOKENS_V2_PRO_BASE = 'https://api.jup.ag/tokens/v2';
export const SPOT_TOKEN_SEARCH_API_BASE = `${SPOT_TOKENS_V2_LITE_BASE}/search`;
export const SPOT_TOKEN_SEARCH_PRO_API_BASE = `${SPOT_TOKENS_V2_PRO_BASE}/search`;
export const TRIGGER_LITE_API_BASE = 'https://lite-api.jup.ag/trigger/v1';
export const TRIGGER_PRO_API_BASE = 'https://api.jup.ag/trigger/v1';
export const RECURRING_LITE_API_BASE = 'https://lite-api.jup.ag/recurring/v1';
export const RECURRING_PRO_API_BASE = 'https://api.jup.ag/recurring/v1';
export const GECKOTERMINAL_API_BASE = 'https://api.geckoterminal.com/api/v2/networks/solana';
export const XSTOCKS_PUBLIC_ASSETS_API_BASE = 'https://api.xstocks.fi/api/v2/public/assets';

const SOLANA_PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const EXCHANGE_YAHOO_SUFFIX = {
  GB: '.L',
  LSE: '.L',
  DE: '.DE',
  IBIS: '.DE',
  FR: '.PA',
  EPA: '.PA',
  NL: '.AS',
  AMS: '.AS',
  IT: '.MI',
  BIT: '.MI',
  ES: '.MC',
  BME: '.MC',
  FI: '.HE',
  HEL: '.HE',
  BE: '.BR',
  EBR: '.BR',
  PT: '.LS',
  ELI: '.LS',
  IE: '.IR',
  ISE: '.IR',
  AT: '.VI',
  VIE: '.VI'
};

export function deriveYahooTickerFromUnderlying(underlyingSymbol = '', country = '', exchangeAbbr = '') {
  const sym = String(underlyingSymbol || '').trim().toUpperCase();
  if (!sym) return '';
  const c = String(country || '').trim().toUpperCase();
  const ex = String(exchangeAbbr || '').trim().toUpperCase();
  if (c === 'HK' || ex === 'HKEX') {
    if (/^\d+$/.test(sym)) {
      return `${sym.padStart(4, '0')}.HK`;
    }
    return sym.endsWith('.HK') ? sym : `${sym}.HK`;
  }
  const suffix = EXCHANGE_YAHOO_SUFFIX[c] || EXCHANGE_YAHOO_SUFFIX[ex] || '';
  if (suffix) {
    return sym.endsWith(suffix) ? sym : `${sym.replace(/\s+/g, '')}${suffix}`;
  }
  return sym.replace(/\./g, '-');
}

export function classifyStockRegion({
  symbol = '',
  name = '',
  country = '',
  exchangeAbbr = '',
  tags = [],
  mint = ''
} = {}) {
  const symUpper = String(symbol || '').trim().toUpperCase();
  const nm = String(name || '');
  const c = String(country || '').trim().toUpperCase();
  const ex = String(exchangeAbbr || '').trim().toUpperCase();
  const tagSet = new Set((Array.isArray(tags) ? tags : []).map((t) => String(t || '').toLowerCase()));

  if (
    String(mint || '').startsWith('Pre') ||
    tagSet.has('prestocks') ||
    tagSet.has('pre-ipo') ||
    /PreStocks/i.test(nm) ||
    symUpper === 'SPCXX'
  ) {
    return 'PRE_IPO';
  }
  if (c === 'HK' || ex === 'HKEX') {
    return 'HK';
  }
  if (c === 'US' || ex === 'NYSE' || ex === 'NASDAQ' || ex === 'ARCA' || ex === 'BATS' || ex === 'AMEX') {
    return 'US';
  }
  if (c && c !== 'OTHER') {
    return 'GLOBAL';
  }
  return 'US';
}

function isValidPubkey(v) {
  return SOLANA_PUBKEY_RE.test(String(v || '').trim());
}

function stockToken({
  symbol,
  name,
  mint,
  decimals = 8,
  underlyingTicker,
  yahooTicker = '',
  stockRegion = 'US',
  exchangeCode = 'US',
  perpMarketId = null,
  skipPerpCandleFallback = false,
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
    yahooTicker: yahooTicker || underlyingTicker || '',
    stockRegion,
    exchangeCode,
    perpMarketId,
    skipPerpCandleFallback,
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
  okxSpotInstId = null,
  okxInvertedInstId = null,
  coinbaseProductId = null,
  gatePair = null,
  skipPerpCandleFallback = false,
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
    okxSpotInstId,
    okxInvertedInstId,
    coinbaseProductId,
    gatePair,
    skipPerpCandleFallback,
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
    skipPerpCandleFallback: true,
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
    skipPerpCandleFallback: true,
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
    okxSpotInstId: 'SOL-USDT',
    initialPrice: 58.9
  }),
  cryptoSpotToken({
    symbol: 'jitoSOL',
    name: 'Jito Staked SOL',
    mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
    decimals: 9,
    category: 'SOLANA',
    perpMarketId: 'SOL-PERP',
    okxSpotInstId: 'JITOSOL-USDT',
    skipPerpCandleFallback: true,
    initialPrice: 63.6
  }),
  cryptoSpotToken({
    symbol: 'WBTC',
    name: 'Wrapped Bitcoin',
    mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
    decimals: 8,
    category: 'CRYPTO',
    perpMarketId: 'BTC-PERP',
    okxSpotInstId: 'BTC-USDT',
    initialPrice: 46400
  }),
  cryptoSpotToken({
    symbol: 'WETH',
    name: 'Wrapped Ether',
    mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
    decimals: 8,
    category: 'CRYPTO',
    perpMarketId: 'ETH-PERP',
    okxSpotInstId: 'ETH-USDT',
    initialPrice: 1412
  }),
  cryptoSpotToken({
    symbol: 'JUP',
    name: 'Jupiter',
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    decimals: 6,
    category: 'SOLANA',
    perpMarketId: 'JUP-PERP',
    okxSpotInstId: 'JUP-USDT',
    initialPrice: 0.197
  }),
  cryptoSpotToken({
    symbol: 'RAY',
    name: 'Raydium',
    mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
    decimals: 6,
    category: 'SOLANA',
    perpMarketId: null,
    okxSpotInstId: 'RAY-USDT',
    initialPrice: 0.72,
    logo: '/tokens/ray.jpg'
  }),
  cryptoSpotToken({
    symbol: 'PYTH',
    name: 'Pyth Network',
    mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
    decimals: 6,
    category: 'SOLANA',
    perpMarketId: null,
    okxSpotInstId: 'PYTH-USDT',
    initialPrice: 0.085
  }),
  cryptoSpotToken({
    symbol: 'JTO',
    name: 'Jito',
    mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
    decimals: 9,
    category: 'SOLANA',
    perpMarketId: null,
    okxSpotInstId: 'JTO-USDT',
    initialPrice: 0.45
  }),
  cryptoSpotToken({
    symbol: 'HNT',
    name: 'Helium',
    mint: 'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',
    decimals: 8,
    category: 'CRYPTO',
    perpMarketId: null,
    coinbaseProductId: 'HNT-USD',
    gatePair: 'HNT_USDT',
    initialPrice: 2.1
  }),
  cryptoSpotToken({
    symbol: 'BONK',
    name: 'Bonk',
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    decimals: 5,
    category: 'MEMES',
    perpMarketId: 'BONK-PERP',
    okxSpotInstId: 'BONK-USDT',
    initialPrice: 0.000012
  }),
  cryptoSpotToken({
    symbol: 'WIF',
    name: 'dogwifhat',
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'WIF-PERP',
    okxSpotInstId: 'WIF-USDT',
    initialPrice: 0.12
  }),
  cryptoSpotToken({
    symbol: 'PENGU',
    name: 'Pudgy Penguins',
    mint: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'PENGU-PERP',
    okxSpotInstId: 'PENGU-USDT',
    initialPrice: 0.0033
  }),
  cryptoSpotToken({
    symbol: 'TRUMP',
    name: 'OFFICIAL TRUMP',
    mint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'TRUMP-PERP',
    okxSpotInstId: 'TRUMP-USDT',
    initialPrice: 0.75
  }),
  cryptoSpotToken({
    symbol: 'FARTCOIN',
    name: 'Fartcoin',
    mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
    decimals: 6,
    category: 'MEMES',
    perpMarketId: 'FARTCOIN-PERP',
    gatePair: 'FARTCOIN_USDT',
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
    okxSpotInstId: 'PUMP-USDT',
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
    okxSpotInstId: 'USDC-USDT',
    initialPrice: 1.0
  }),
  cryptoSpotToken({
    symbol: 'USDT',
    name: 'Tether USD',
    mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    decimals: 6,
    category: 'STABLES',
    coinbaseProductId: 'USDT-USD',
    okxInvertedInstId: 'USDC-USDT',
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

async function fetchJsonWithTimeout(url, options = {}, fetchImpl = fetch, timeoutMs = 8500, { retries } = {}) {
  const maxRetries =
    retries !== undefined
      ? retries
      : !options?.method || String(options.method).toUpperCase() === 'GET'
        ? 1
        : 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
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
      if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 280 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        const err = new Error(String(json?.error || json?.message || `Spot API HTTP ${res.status}`));
        err.status = res.status;
        throw err;
      }
      return json;
    } catch (err) {
      if (attempt < maxRetries && (!err?.status || err.status === 429 || err.status === 503)) {
        await new Promise((r) => setTimeout(r, 280 * (attempt + 1)));
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export async function fetchSpotTokenPrices(mints = [], optsOrFetch = fetch) {
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const apiKey = typeof optsOrFetch === 'object' && optsOrFetch ? String(optsOrFetch.apiKey || '').trim() : '';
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

  const fetchChunk = async (chunk) => {
    const qs = `ids=${chunk.join(',')}`;
    if (apiKey) {
      try {
        return await fetchJsonWithTimeout(
          `${SPOT_PRICE_PRO_API_BASE}?${qs}`,
          { headers: { 'x-api-key': apiKey } },
          fetchImpl,
          5500
        );
      } catch (err) {
        if (err?.status !== 401 && err?.status !== 403) throw err;
      }
    }
    return fetchJsonWithTimeout(`${SPOT_PRICE_LITE_API_BASE}?${qs}`, {}, fetchImpl, 5500);
  };

  const settled = await Promise.allSettled(chunks.map(fetchChunk));
  for (const res of settled) {
    if (res.status !== 'fulfilled' || !res.value || typeof res.value !== 'object') continue;
    for (const [mint, row] of Object.entries(res.value)) {
      if (!row || typeof row !== 'object') continue;
      const directPx = Number(row.usdPrice);
      const stockPx = Number(row?.stockData?.price);
      const hasDirectPx = Number.isFinite(directPx) && directPx > 0;
      const hasStockPx = Number.isFinite(stockPx) && stockPx > 0;
      if (!hasDirectPx && !hasStockPx) continue;
      const stockMcap = Number(row?.stockData?.mcap);
      out[mint] = {
        usdPrice: hasDirectPx ? directPx : stockPx,
        priceChange24h: Number.isFinite(Number(row.priceChange24h)) ? Number(row.priceChange24h) : null,
        liquidity: Number.isFinite(Number(row.liquidity)) ? Number(row.liquidity) : 0,
        mcap: Number.isFinite(stockMcap) && stockMcap > 0 ? stockMcap : null,
        hasStockOraclePrice: Boolean(hasStockPx && !hasDirectPx),
        decimals: Number(row.decimals ?? 6)
      };
    }
  }
  return out;
}

const DYNAMIC_SPOT_STABLE_SYMS = new Set(['USDC', 'USDT', 'PYUSD', 'USDG', 'USDS', 'DAI', 'EURC']);
const DYNAMIC_SPOT_SOLANA_SYMS = new Set([
  'SOL', 'JITOSOL', 'MSOL', 'BSOL', 'INF', 'JUPSOL', 'JUP', 'RAY', 'ORCA',
  'JTO', 'PYTH', 'KMNO', 'DRIFT', 'TNSR', 'HNT', 'W', 'MET'
]);
const DYNAMIC_SPOT_MEME_SYMS = new Set([
  'BONK', 'WIF', 'PENGU', 'TRUMP', 'FARTCOIN', 'PUMP', 'POPCAT', 'MEW',
  'BOME', 'PNUT', 'MOODENG', 'GOAT', 'USELESS', 'PIPPIN', 'MELANIA', 'SPX', 'GIGA'
]);

function classifyDynamicSpotCategory(symbol, tags = [], isStock = false) {
  if (isStock) return 'STOCKS';
  const upper = String(symbol || '').trim().toUpperCase();
  const tagSet = new Set((Array.isArray(tags) ? tags : []).map((t) => String(t || '').toLowerCase()));
  if (DYNAMIC_SPOT_STABLE_SYMS.has(upper) || tagSet.has('stable')) return 'STABLES';
  if (DYNAMIC_SPOT_SOLANA_SYMS.has(upper) || tagSet.has('lst')) return 'SOLANA';
  if (DYNAMIC_SPOT_MEME_SYMS.has(upper) || tagSet.has('meme') || tagSet.has('pump')) return 'MEMES';
  return 'CRYPTO';
}

function findMatchingPerpMarketId(symbol) {
  const clean = String(symbol || '').trim().toUpperCase();
  if (!clean) return null;
  const cand = `${clean}-PERP`;
  const hit = BITMAE_MARKETS.find((m) => m.id === cand || m.symbol === clean);
  return hit ? hit.id : null;
}

export function normalizeSpotTokenV2(item = {}, { sourceTag = null, trendingRank = null } = {}) {
  const mint = String(item?.id || '').trim();
  if (!isValidPubkey(mint)) return null;

  const known = findSpotToken(mint);
  const tokenProgram = String(item.tokenProgram || known?.tokenProgram || SPL_TOKEN_PROGRAM_ID);
  const isToken2022 = tokenProgram === TOKEN_2022_PROGRAM_ID;
  const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t || '')) : [];
  const lowerTags = tags.map((t) => t.toLowerCase());
  const isStock =
    Boolean(known?.assetClass === 'stock') ||
    mint.startsWith('Pre') ||
    lowerTags.includes('prestocks') ||
    lowerTags.includes('pre-ipo') ||
    /PreStocks|Backpack Securities/i.test(String(item.name || '')) ||
    (isToken2022 && (mint.startsWith('Xs') || /xStock|Ondo/i.test(String(item.name || '')) || lowerTags.includes('stocks') || lowerTags.includes('xstocks'))) ||
    lowerTags.includes('xstocks') ||
    (lowerTags.includes('rwa') && /xStock|Ondo|Stock/i.test(String(item.name || '')));

  const symbol = String(item.symbol || known?.symbol || mint.slice(0, 5)).trim();
  const category = known?.category || classifyDynamicSpotCategory(symbol, lowerTags, isStock);
  const stats24h = item?.stats24h && typeof item.stats24h === 'object' ? item.stats24h : {};
  const rawChange = stats24h.priceChange ?? item.priceChange24h;
  const buyVol = Number(stats24h.buyVolume);
  const sellVol = Number(stats24h.sellVolume);
  const combinedVol =
    (Number.isFinite(buyVol) ? buyVol : 0) + (Number.isFinite(sellVol) ? sellVol : 0);
  const volume24h = combinedVol > 0 ? combinedVol : Number(item.volume24h) > 0 ? Number(item.volume24h) : null;
  const rawMcap = item.mcap ?? item.fdv;
  const isVerified = Boolean(known || item.isVerified === true || lowerTags.includes('verified') || lowerTags.includes('strict'));
  const usdPrice = Number.isFinite(Number(item.usdPrice)) ? Number(item.usdPrice) : null;
  const liquidity = Number.isFinite(Number(item.liquidity)) ? Number(item.liquidity) : 0;
  const hasPrice = usdPrice !== null && usdPrice > 0;
  const hasLiq = liquidity > 0;
  const isPreLaunch = Boolean(isStock && isVerified && !hasPrice && !hasLiq);
  const isLowLiquidity = Boolean(isStock && hasLiq && liquidity < 5000);
  const stockRegion = isStock
    ? known?.stockRegion || classifyStockRegion({ symbol, name: item.name, tags: lowerTags, mint })
    : undefined;
  const exchangeCode = isStock
    ? known?.exchangeCode || (stockRegion === 'PRE_IPO' ? 'PRE-IPO' : stockRegion === 'HK' ? 'HKEX' : stockRegion === 'GLOBAL' ? 'GLOBAL' : 'US')
    : undefined;
  const rawAudit = item?.audit && typeof item.audit === 'object' ? item.audit : null;
  const audit = rawAudit
    ? {
        mintAuthorityDisabled: typeof rawAudit.mintAuthorityDisabled === 'boolean' ? rawAudit.mintAuthorityDisabled : null,
        freezeAuthorityDisabled: typeof rawAudit.freezeAuthorityDisabled === 'boolean' ? rawAudit.freezeAuthorityDisabled : null,
        topHoldersPercentage: Number.isFinite(Number(rawAudit.topHoldersPercentage))
          ? Number(rawAudit.topHoldersPercentage)
          : null
      }
    : null;

  return {
    symbol,
    name: String(item.name || known?.name || symbol || mint),
    mint,
    decimals: Number(item.decimals ?? known?.decimals ?? 6),
    tokenProgram,
    standard: tokenProgram === TOKEN_2022_PROGRAM_ID ? 'Token-2022' : 'SPL',
    category,
    assetClass: known?.assetClass || (isStock ? 'stock' : category === 'STABLES' ? 'stable' : 'crypto'),
    complianceCategory: isStock ? 'stock_spot' : 'crypto_spot',
    underlyingTicker: known?.underlyingTicker || '',
    yahooTicker: known?.yahooTicker || '',
    ...(isStock ? { stockRegion, exchangeCode, isLowLiquidity } : {}),
    perpMarketId: known?.perpMarketId || findMatchingPerpMarketId(symbol) || null,
    logo: known?.logo || '',
    logoUrl: String(item.icon || ''),
    usdPrice,
    priceChange24h: rawChange !== null && rawChange !== undefined && Number.isFinite(Number(rawChange)) ? Number(rawChange) : null,
    volume24h,
    mcap: rawMcap !== null && rawMcap !== undefined && Number.isFinite(Number(rawMcap)) ? Number(rawMcap) : null,
    liquidity,
    holderCount: Number.isFinite(Number(item.holderCount)) ? Number(item.holderCount) : null,
    organicScore: Number.isFinite(Number(item.organicScore)) ? Number(item.organicScore) : null,
    organicScoreLabel: item.organicScoreLabel ? String(item.organicScoreLabel) : null,
    isVerified,
    isPreLaunch,
    isTradable: !isPreLaunch,
    audit,
    tags,
    isTrending: Boolean(sourceTag === 'trending' || (trendingRank !== null && trendingRank !== undefined)),
    trendingRank: trendingRank !== null && trendingRank !== undefined ? Number(trendingRank) : null,
    dynamicDiscovered: !known
  };
}

export function normalizeXStocksAssetNode(node = {}) {
  const deployments = Array.isArray(node?.deployments) ? node.deployments : [];
  const solDep = deployments.find((d) => String(d?.network || '').toLowerCase() === 'solana');
  const mint = String(solDep?.address || '').trim();
  if (!isValidPubkey(mint)) return null;

  const known = findSpotToken(mint);
  const symbol = String(node?.symbol || known?.symbol || mint.slice(0, 5)).trim();
  const name = String(node?.name || known?.name || symbol).trim();
  const country = String(node?.underlying?.exchange?.country || node?.trading?.exchange?.country || '').trim().toUpperCase();
  const exchangeAbbr = String(node?.underlying?.exchange?.abbreviation || node?.trading?.exchange?.abbreviation || '').trim().toUpperCase();
  const underlyingTicker = String(node?.underlyingSymbol || node?.underlying?.symbol || known?.underlyingTicker || '').trim();
  const stockRegion = classifyStockRegion({ symbol, name, country, exchangeAbbr, mint });
  const yahooTicker =
    stockRegion === 'PRE_IPO'
      ? ''
      : deriveYahooTickerFromUnderlying(underlyingTicker, country, exchangeAbbr) || known?.yahooTicker || '';
  const exchangeCode = stockRegion === 'PRE_IPO' ? 'PRE-IPO' : (exchangeAbbr || country || 'GLOBAL');
  const marketOpenNow = typeof node?.trading?.openNow === 'boolean' ? node.trading.openNow : null;
  const tradingHoursMode = String(node?.trading?.tradingHoursMode || '');
  const isTradingHalted = Boolean(node?.isTradingHalted || node?.trading?.isTradingHalted);

  return {
    symbol,
    name,
    mint,
    decimals: 8,
    tokenProgram: TOKEN_2022_PROGRAM_ID,
    standard: 'Token-2022',
    category: 'STOCKS',
    assetClass: 'stock',
    complianceCategory: 'stock_spot',
    underlyingTicker,
    yahooTicker,
    stockRegion,
    exchangeCode,
    exchangeCountry: country || '',
    marketOpenNow,
    tradingHoursMode,
    isTradingHalted,
    perpMarketId: known?.perpMarketId || findMatchingPerpMarketId(symbol) || null,
    logo: known?.logo || '',
    logoUrl: String(node?.logo || ''),
    usdPrice: null,
    priceChange24h: null,
    volume24h: null,
    mcap: null,
    liquidity: 0,
    isVerified: true,
    isPreLaunch: true,
    isTradable: false,
    isLowLiquidity: false,
    tags: ['stocks', 'rwa', 'xstocks', 'verified', 'token-2022'],
    dynamicDiscovered: !known,
    stockSource: 'xstocks'
  };
}

export async function fetchGlobalStockCatalog(optsOrFetch = fetch) {
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const maxPages =
    typeof optsOrFetch === 'object' && Number(optsOrFetch?.maxPages) > 0
      ? Math.min(25, Math.round(Number(optsOrFetch.maxPages)))
      : 16;
  const timeoutMs =
    typeof optsOrFetch === 'object' && Number(optsOrFetch?.timeoutMs) > 0
      ? Math.max(1500, Math.round(Number(optsOrFetch.timeoutMs)))
      : 4500;

  const fetchPage = async (page) => {
    const url = `${XSTOCKS_PUBLIC_ASSETS_API_BASE}?page=${page}&pageSize=100`;
    return fetchJsonWithTimeout(url, {}, fetchImpl, timeoutMs, { retries: 1 });
  };

  const byMint = new Map();
  const ingestNodes = (nodes) => {
    if (!Array.isArray(nodes)) return 0;
    let added = 0;
    for (const node of nodes) {
      const norm = normalizeXStocksAssetNode(node);
      if (norm && !byMint.has(norm.mint)) {
        byMint.set(norm.mint, norm);
        added++;
      }
    }
    return added;
  };

  const first = await fetchPage(1);
  ingestNodes(first?.nodes);
  if (!first?.page?.hasNextPage) {
    return Array.from(byMint.values());
  }

  let nextPage = 2;
  const batchSize = 5;
  while (nextPage <= maxPages) {
    const pages = [];
    for (let p = nextPage; p < nextPage + batchSize && p <= maxPages; p++) {
      pages.push(p);
    }
    const settled = await Promise.allSettled(pages.map(fetchPage));
    let shouldStop = false;
    for (const res of settled) {
      if (res.status !== 'fulfilled') continue;
      const nodes = Array.isArray(res.value?.nodes) ? res.value.nodes : [];
      ingestNodes(nodes);
      if (!nodes.length || !res.value?.page?.hasNextPage) {
        shouldStop = true;
      }
    }
    if (shouldStop) break;
    nextPage += batchSize;
  }

  return Array.from(byMint.values());
}

const REGION_SEARCH_PRIORITY = {
  PRE_IPO: 4,
  US: 3,
  HK: 2,
  GLOBAL: 1
};

export function searchOfficialStockMatches(query, officialStocks = []) {
  const q = String(query || '').trim();
  if (!q || !Array.isArray(officialStocks) || officialStocks.length === 0) return [];
  const qLower = q.toLowerCase();
  const qUpper = q.toUpperCase();
  const isPubkeyQuery = isValidPubkey(q);

  const scored = [];
  for (const stock of officialStocks) {
    if (!stock?.mint) continue;
    const symLower = String(stock.symbol || '').toLowerCase();
    const symUpper = String(stock.symbol || '').toUpperCase();
    const symBase = symUpper.replace(/X$/i, '');
    const underUpper = String(stock.underlyingTicker || '').toUpperCase();
    const yahooUpper = String(stock.yahooTicker || '').toUpperCase();
    const nameLower = String(stock.name || '').toLowerCase();

    let score = 0;
    if (isPubkeyQuery && stock.mint === q) {
      score = 1000;
    } else if (symUpper === qUpper) {
      score = 900;
    } else if (underUpper && underUpper === qUpper) {
      score = 860;
    } else if (symBase && symBase === qUpper) {
      score = 850;
    } else if (yahooUpper && yahooUpper === qUpper) {
      score = 840;
    } else if (symLower.startsWith(qLower)) {
      score = 720;
    } else if (nameLower.startsWith(qLower)) {
      score = 700;
    } else if (underUpper && underUpper.startsWith(qUpper)) {
      score = 680;
    } else if (qLower.length >= 2 && new RegExp(`\\b${qLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(nameLower)) {
      score = 620;
    } else if (qLower.length >= 3 && (symLower.includes(qLower) || nameLower.includes(qLower))) {
      score = 450;
    }

    if (score > 0) {
      const regionBonus = REGION_SEARCH_PRIORITY[stock.stockRegion] || 0;
      const liqBonus = Number(stock.liquidity || 0) >= 5000 ? 40 : Number(stock.liquidity || 0) > 0 ? 15 : 0;
      scored.push({ stock, score: score + regionBonus * 5 + liqBonus });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.stock.symbol || '').localeCompare(String(b.stock.symbol || ''));
  });
  return scored.slice(0, 12).map((s) => s.stock);
}

async function fetchTokensV2Json(pathAndQuery, { apiKey = '', fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  const suffix = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  if (apiKey) {
    try {
      return await fetchJsonWithTimeout(
        `${SPOT_TOKENS_V2_PRO_BASE}${suffix}`,
        { headers: { 'x-api-key': apiKey } },
        fetchImpl,
        timeoutMs
      );
    } catch (err) {
      if (err?.status !== 401 && err?.status !== 403) throw err;
    }
  }
  return fetchJsonWithTimeout(`${SPOT_TOKENS_V2_LITE_BASE}${suffix}`, {}, fetchImpl, timeoutMs);
}

export async function searchSpotTokens(query, optsOrFetch = fetch) {
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const apiKey = typeof optsOrFetch === 'object' && optsOrFetch ? String(optsOrFetch.apiKey || '').trim() : '';
  const officialStocks =
    typeof optsOrFetch === 'object' && Array.isArray(optsOrFetch?.officialStocks)
      ? optsOrFetch.officialStocks
      : [];
  const q = String(query || '').trim();
  if (!q) return [];

  const stockMatches = officialStocks.length > 0 ? searchOfficialStockMatches(q, officialStocks) : [];
  const officialByMint = new Map();
  for (const s of stockMatches) {
    if (s?.mint) officialByMint.set(s.mint, s);
  }

  let list = [];
  try {
    const rows = await fetchTokensV2Json(`/search?query=${encodeURIComponent(q)}`, {
      apiKey,
      fetchImpl,
      timeoutMs: 5500
    });
    list = Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (stockMatches.length === 0) throw err;
  }

  const normalized = list
    .map((item) => normalizeSpotTokenV2(item))
    .filter(Boolean)
    .slice(0, 25);

  const byMint = new Map();
  for (const tok of normalized) {
    byMint.set(tok.mint, tok);
  }

  const applyOfficialOverlay = (tok, off) => {
    if (!off) return tok;
    const mergedLiq = Number(tok.liquidity || 0);
    const hasLiq = mergedLiq > 0;
    const hasPrice = Number(tok.usdPrice || 0) > 0;
    const isPreLaunch =
      officialStocks.length > 0
        ? Boolean(!hasLiq && !(hasPrice && !tok.hasStockOraclePrice))
        : Boolean(tok.isPreLaunch);
    const isLowLiquidity = Boolean(hasLiq && mergedLiq < 5000);
    return {
      ...tok,
      assetClass: 'stock',
      category: 'STOCKS',
      complianceCategory: 'stock_spot',
      isVerified: true,
      underlyingTicker: off.underlyingTicker || tok.underlyingTicker || '',
      yahooTicker: off.yahooTicker || tok.yahooTicker || '',
      stockRegion: off.stockRegion || tok.stockRegion || 'US',
      exchangeCode: off.exchangeCode || tok.exchangeCode || 'US',
      exchangeCountry: off.exchangeCountry || tok.exchangeCountry || '',
      marketOpenNow: off.marketOpenNow ?? tok.marketOpenNow ?? null,
      tradingHoursMode: off.tradingHoursMode || tok.tradingHoursMode || '',
      isTradingHalted: Boolean(off.isTradingHalted || tok.isTradingHalted),
      logoUrl: tok.logoUrl || off.logoUrl || '',
      perpMarketId: tok.perpMarketId || off.perpMarketId || null,
      isPreLaunch,
      isTradable: !isPreLaunch,
      isLowLiquidity
    };
  };

  // Overlay official stock metadata onto any Jupiter search results sharing the same mint
  for (const [mint, tok] of byMint.entries()) {
    if (officialByMint.has(mint)) {
      byMint.set(mint, applyOfficialOverlay(tok, officialByMint.get(mint)));
    }
  }

  // Enrich missing official stock matches (e.g. crowded out of Jupiter's 20-item cap by meme spam)
  const missingOfficial = stockMatches.filter((s) => !byMint.has(s.mint)).slice(0, 12);
  if (missingOfficial.length > 0) {
    const missingMints = missingOfficial.map((s) => s.mint);
    const [enrichRes, pxRes] = await Promise.allSettled([
      enrichSpotTokensByMints(missingMints, { apiKey, fetchImpl }),
      fetchSpotTokenPrices(missingMints, { apiKey, fetchImpl })
    ]);
    const enrichedMap = enrichRes.status === 'fulfilled' && enrichRes.value ? enrichRes.value : {};
    const pxMap = pxRes.status === 'fulfilled' && pxRes.value ? pxRes.value : {};
    for (const off of missingOfficial) {
      const en = enrichedMap[off.mint];
      const px = pxMap[off.mint];
      const baseTok = en
        ? {
            ...off,
            ...en,
            usdPrice: en.usdPrice ?? px?.usdPrice ?? null,
            mcap: en.mcap ?? px?.mcap ?? null,
            liquidity: Number(en.liquidity || px?.liquidity || 0),
            hasStockOraclePrice: Boolean(en.hasStockOraclePrice || px?.hasStockOraclePrice)
          }
        : {
            ...off,
            usdPrice: px?.usdPrice ?? null,
            mcap: px?.mcap ?? null,
            liquidity: Number(px?.liquidity || 0),
            hasStockOraclePrice: Boolean(px?.hasStockOraclePrice)
          };
      byMint.set(off.mint, applyOfficialOverlay(baseTok, off));
    }
  }

  const mergedResults = Array.from(byMint.values());
  const qUpper = q.toUpperCase();
  const qLower = q.toLowerCase();
  const isPubkeyQuery = isValidPubkey(q);
  const rankTier = (t) => {
    const liq = Number(t.liquidity || 0);
    const hasLive = (Number(t.usdPrice || 0) > 0) || liq > 0;
    if (t.isVerified && (liq >= 1000 || (hasLive && !t.isPreLaunch))) return 3;
    if (t.isVerified && (t.isPreLaunch || t.isLowLiquidity || hasLive)) return 2;
    const isPump = String(t.mint || '').endsWith('pump');
    if (!isPump && liq >= 10_000) return 1;
    return 0;
  };
  const matchQuality = (t) => {
    const symUpper = String(t.symbol || '').toUpperCase();
    const symBase = symUpper.replace(/X$/i, '');
    const underUpper = String(t.underlyingTicker || '').toUpperCase();
    const nameLower = String(t.name || '').toLowerCase();
    if (symUpper === qUpper || symBase === qUpper || (underUpper && underUpper === qUpper)) return 4;
    if (symUpper.startsWith(qUpper) || nameLower.startsWith(qLower)) return 3;
    if (qLower.length >= 2 && new RegExp(`\\b${qLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(nameLower)) return 2;
    return 0;
  };
  mergedResults.sort((a, b) => {
    if (isPubkeyQuery) {
      const aExact = a.mint === q ? 1 : 0;
      const bExact = b.mint === q ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
    }
    const ta = rankTier(a);
    const tb = rankTier(b);
    if (ta !== tb) return tb - ta;
    if (ta === 2) {
      const mqDiff = matchQuality(b) - matchQuality(a);
      if (mqDiff !== 0) return mqDiff;
    }
    const aSymExact = String(a.symbol || '').toUpperCase() === qUpper ? 1 : 0;
    const bSymExact = String(b.symbol || '').toUpperCase() === qUpper ? 1 : 0;
    if (aSymExact !== bSymExact) return bSymExact - aSymExact;
    const liqDiff = Number(b.liquidity || 0) - Number(a.liquidity || 0);
    if (liqDiff !== 0) return liqDiff;
    return Number(b.volume24h || 0) - Number(a.volume24h || 0);
  });

  // Backfill off-chain equity oracle price & mcap for verified pre-launch xStocks via Price v3
  const missingOracleMints = mergedResults
    .filter((t) => t.isPreLaunch && !(Number(t.usdPrice || 0) > 0))
    .map((t) => t.mint)
    .slice(0, 10);
  if (missingOracleMints.length > 0) {
    try {
      const pxMap = await fetchSpotTokenPrices(missingOracleMints, { apiKey, fetchImpl });
      for (const tok of mergedResults) {
        const px = pxMap?.[tok.mint];
        if (!px) continue;
        if (px.usdPrice > 0) tok.usdPrice = px.usdPrice;
        if (tok.mcap === null && px.mcap) tok.mcap = px.mcap;
        if (px.hasStockOraclePrice) tok.hasStockOraclePrice = true;
      }
    } catch {
      // keep pre-launch token rows even if oracle price backfill fails
    }
  }
  return mergedResults.slice(0, 30);
}

export async function enrichSpotTokensByMints(mints = [], optsOrFetch = fetch) {
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const apiKey = typeof optsOrFetch === 'object' && optsOrFetch ? String(optsOrFetch.apiKey || '').trim() : '';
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
  for (let i = 0; i < unique.length; i += 40) {
    chunks.push(unique.slice(i, i + 40));
  }

  const settled = await Promise.allSettled(
    chunks.map((chunk) =>
      fetchTokensV2Json(`/search?query=${encodeURIComponent(chunk.join(','))}`, {
        apiKey,
        fetchImpl,
        timeoutMs: 4800
      })
    )
  );
  for (const res of settled) {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value)) continue;
    for (const item of res.value) {
      const norm = normalizeSpotTokenV2(item);
      if (norm && !out[norm.mint]) {
        out[norm.mint] = norm;
      }
    }
  }

  const missing = unique.filter((m) => !out[m]);
  if (missing.length > 0) {
    try {
      const priceMap = await fetchSpotTokenPrices(missing, { apiKey, fetchImpl });
      for (const mint of missing) {
        const known = findSpotToken(mint);
        const p = priceMap[mint];
        if (!known && !p) continue;
        out[mint] = {
          ...(known || {}),
          mint,
          symbol: known?.symbol || mint.slice(0, 5),
          name: known?.name || `SPL (${mint.slice(0, 4)}...${mint.slice(-4)})`,
          decimals: Number(p?.decimals ?? known?.decimals ?? 6),
          standard: known?.standard || 'SPL',
          tokenProgram: known?.tokenProgram || SPL_TOKEN_PROGRAM_ID,
          category: known?.category || 'CRYPTO',
          assetClass: known?.assetClass || 'crypto',
          complianceCategory: known?.complianceCategory || 'crypto_spot',
          perpMarketId: known?.perpMarketId || null,
          logo: known?.logo || '',
          logoUrl: '',
          usdPrice: p?.usdPrice ?? known?.initialPrice ?? null,
          priceChange24h: p?.priceChange24h ?? null,
          mcap: p?.mcap ?? null,
          liquidity: p?.liquidity ?? 0,
          hasStockOraclePrice: Boolean(p?.hasStockOraclePrice),
          isVerified: known ? true : null,
          dynamicDiscovered: !known
        };
      }
    } catch {
      // ignore fallback price failure
    }
  }
  return out;
}

export async function fetchDynamicSpotCatalog(optsOrFetch = fetch) {
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const apiKey = typeof optsOrFetch === 'object' && optsOrFetch ? String(optsOrFetch.apiKey || '').trim() : '';
  const limit = typeof optsOrFetch === 'object' && Number(optsOrFetch?.limit) > 0
    ? Math.min(100, Math.round(Number(optsOrFetch.limit)))
    : 50;

  const [trendRes, tradedRes, organicRes, xStocksRes, preStocksRes] = await Promise.allSettled([
    fetchTokensV2Json(`/toptrending/24h?limit=${limit}`, { apiKey, fetchImpl, timeoutMs: 4500 }),
    fetchTokensV2Json(`/toptraded/24h?limit=${limit}`, { apiKey, fetchImpl, timeoutMs: 4500 }),
    fetchTokensV2Json(`/toporganicscore/24h?limit=${Math.min(30, limit)}`, { apiKey, fetchImpl, timeoutMs: 4500 }),
    fetchTokensV2Json('/search?query=xStock', { apiKey, fetchImpl, timeoutMs: 4500 }),
    fetchTokensV2Json('/search?query=PreStock', { apiKey, fetchImpl, timeoutMs: 4500 })
  ]);

  const byMint = new Map();
  const ingestList = (res, sourceTag) => {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value)) return;
    res.value.forEach((item, idx) => {
      const rank = sourceTag === 'trending' ? idx + 1 : null;
      const norm = normalizeSpotTokenV2(item, { sourceTag, trendingRank: rank });
      if (!norm) return;
      if (sourceTag === 'xstocks' || sourceTag === 'prestocks') {
        const isLiveLiquidStock =
          norm.assetClass === 'stock' &&
          norm.isVerified &&
          !norm.isPreLaunch &&
          (Number(norm.liquidity || 0) > 0 || Number(norm.usdPrice || 0) > 0);
        if (!isLiveLiquidStock) return;
      }
      const prev = byMint.get(norm.mint);
      if (!prev) {
        byMint.set(norm.mint, norm);
        return;
      }
      byMint.set(norm.mint, {
        ...prev,
        ...norm,
        isTrending: Boolean(prev.isTrending || norm.isTrending),
        trendingRank:
          prev.trendingRank !== null && norm.trendingRank !== null
            ? Math.min(prev.trendingRank, norm.trendingRank)
            : prev.trendingRank ?? norm.trendingRank ?? null,
        isVerified: Boolean(prev.isVerified || norm.isVerified),
        volume24h: Math.max(Number(prev.volume24h || 0), Number(norm.volume24h || 0)) || null,
        liquidity: Math.max(Number(prev.liquidity || 0), Number(norm.liquidity || 0)),
        mcap: norm.mcap ?? prev.mcap ?? null,
        audit: norm.audit || prev.audit || null,
        tags: prev.tags?.length ? prev.tags : norm.tags
      });
    });
  };

  ingestList(trendRes, 'trending');
  ingestList(tradedRes, 'toptraded');
  ingestList(organicRes, 'organic');
  ingestList(xStocksRes, 'xstocks');
  ingestList(preStocksRes, 'prestocks');

  if (byMint.size === 0) {
    try {
      const gecko = await fetchJsonWithTimeout(
        `${GECKOTERMINAL_API_BASE}/trending_pools?include=base_token&duration=24h`,
        {},
        fetchImpl,
        4500
      );
      const tokenById = new Map();
      for (const inc of Array.isArray(gecko?.included) ? gecko.included : []) {
        if (inc?.type === 'token' && inc?.id) {
          tokenById.set(inc.id, inc.attributes || {});
        }
      }
      const pools = Array.isArray(gecko?.data) ? gecko.data : [];
      pools.forEach((pool, idx) => {
        const baseId = pool?.relationships?.base_token?.data?.id;
        const tokAttr = baseId ? tokenById.get(baseId) : null;
        const mint = String(tokAttr?.address || (baseId ? baseId.replace(/^solana_/, '') : '')).trim();
        if (!isValidPubkey(mint) || byMint.has(mint)) return;
        const known = findSpotToken(mint);
        const attr = pool?.attributes || {};
        const symbol = String(tokAttr?.symbol || known?.symbol || mint.slice(0, 5)).trim();
        const isStock = Boolean(known?.assetClass === 'stock');
        const category = known?.category || classifyDynamicSpotCategory(symbol, [], isStock);
        const usdPrice = Number(attr.base_token_price_usd);
        const chg = Number(attr?.price_change_percentage?.h24);
        const vol24h = Number(attr?.volume_usd?.h24);
        const liq = Number(attr?.reserve_in_usd);
        const mcap = Number(attr?.fdv_usd);
        byMint.set(mint, {
          symbol,
          name: String(tokAttr?.name || known?.name || symbol),
          mint,
          decimals: Number(tokAttr?.decimals ?? known?.decimals ?? 6),
          tokenProgram: known?.tokenProgram || SPL_TOKEN_PROGRAM_ID,
          standard: known?.standard || 'SPL',
          category,
          assetClass: known?.assetClass || (isStock ? 'stock' : category === 'STABLES' ? 'stable' : 'crypto'),
          complianceCategory: isStock ? 'stock_spot' : 'crypto_spot',
          perpMarketId: known?.perpMarketId || findMatchingPerpMarketId(symbol) || null,
          logo: known?.logo || '',
          logoUrl: String(tokAttr?.image_url || ''),
          usdPrice: Number.isFinite(usdPrice) && usdPrice > 0 ? usdPrice : null,
          priceChange24h: Number.isFinite(chg) ? chg : null,
          volume24h: Number.isFinite(vol24h) && vol24h > 0 ? vol24h : null,
          mcap: Number.isFinite(mcap) && mcap > 0 ? mcap : null,
          liquidity: Number.isFinite(liq) && liq > 0 ? liq : 0,
          holderCount: null,
          organicScore: null,
          organicScoreLabel: null,
          isVerified: Boolean(known),
          audit: null,
          tags: [],
          isTrending: true,
          trendingRank: idx + 1,
          dynamicDiscovered: !known
        });
      });
    } catch {
      // ignore fallback discovery error
    }
  }

  return Array.from(byMint.values());
}

export function mergeDynamicSpotCatalog(
  baseCatalog = SPOT_TOKEN_CATALOG,
  discoveredTokens = [],
  priceMap = {},
  { maxTotal = 160, minLiquidityUsd = 10_000 } = {}
) {
  const baseList = Array.isArray(baseCatalog) && baseCatalog.length > 0 ? baseCatalog : SPOT_TOKEN_CATALOG;
  const discByMint = new Map();
  for (const d of Array.isArray(discoveredTokens) ? discoveredTokens : []) {
    if (d?.mint && !discByMint.has(d.mint)) {
      discByMint.set(d.mint, d);
    }
  }

  const seenMints = new Set();
  const merged = baseList.map((t) => {
    seenMints.add(t.mint);
    const p = priceMap?.[t.mint];
    const disc = discByMint.get(t.mint);
    return {
      ...t,
      usdPrice: p?.usdPrice ?? disc?.usdPrice ?? t.initialPrice,
      priceChange24h: p?.priceChange24h ?? disc?.priceChange24h ?? null,
      liquidity: p?.liquidity || disc?.liquidity || 0,
      volume24h: disc?.volume24h ?? null,
      mcap: disc?.mcap ?? null,
      holderCount: disc?.holderCount ?? null,
      organicScore: disc?.organicScore ?? null,
      organicScoreLabel: disc?.organicScoreLabel ?? null,
      isVerified: true,
      audit: disc?.audit ?? null,
      tags: disc?.tags ?? [],
      isTrending: Boolean(disc?.isTrending),
      trendingRank: disc?.trendingRank ?? null,
      logoUrl: disc?.logoUrl || '',
      dynamicDiscovered: false
    };
  });

  const extras = [];
  for (const d of discByMint.values()) {
    if (!d?.mint || seenMints.has(d.mint)) continue;
    const px = Number(d.usdPrice || 0);
    const liq = Number(d.liquidity || 0);
    if (!(px > 0)) continue;
    const passFilter = liq >= minLiquidityUsd || (d.isVerified && liq >= 2_000) || d.assetClass === 'stock';
    if (!passFilter) continue;
    extras.push({ ...d, dynamicDiscovered: true });
  }

  extras.sort((a, b) => {
    const aLiveStock = a.assetClass === 'stock' && a.isVerified && Number(a.liquidity || 0) >= 2_000 ? 1 : 0;
    const bLiveStock = b.assetClass === 'stock' && b.isVerified && Number(b.liquidity || 0) >= 2_000 ? 1 : 0;
    const aTrend = a.isTrending ? 1 : 0;
    const bTrend = b.isTrending ? 1 : 0;
    const aPriority = aLiveStock || aTrend ? 1 : 0;
    const bPriority = bLiveStock || bTrend ? 1 : 0;
    if (aPriority !== bPriority) return bPriority - aPriority;
    if (aTrend && bTrend && a.trendingRank !== null && b.trendingRank !== null && a.trendingRank !== b.trendingRank) {
      return a.trendingRank - b.trendingRank;
    }
    if (aLiveStock !== bLiveStock) return bLiveStock - aLiveStock;
    const aVer = a.isVerified ? 1 : 0;
    const bVer = b.isVerified ? 1 : 0;
    if (aVer !== bVer) return bVer - aVer;
    const scoreA = Number(a.volume24h || a.liquidity || 0);
    const scoreB = Number(b.volume24h || b.liquidity || 0);
    return scoreB - scoreA;
  });

  const remainingSlots = Math.max(0, maxTotal - merged.length);
  for (const extra of extras.slice(0, remainingSlots)) {
    seenMints.add(extra.mint);
    merged.push(extra);
  }
  return merged;
}

const GECKO_INTERVAL_MAP = {
  '1m': { tf: 'minute', agg: 1 },
  '5m': { tf: 'minute', agg: 5 },
  '15m': { tf: 'minute', agg: 15 },
  '1h': { tf: 'hour', agg: 1 },
  '4h': { tf: 'hour', agg: 4 },
  '1D': { tf: 'day', agg: 1 }
};

const OKX_SPOT_BAR_MAP = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
  '1D': '1D'
};

const YAHOO_RANGE_MAP = {
  '1m': { yInt: '1m', range: '5d', aggSec: 0 },
  '5m': { yInt: '5m', range: '5d', aggSec: 0 },
  '15m': { yInt: '15m', range: '1mo', aggSec: 0 },
  '1h': { yInt: '1h', range: '3mo', aggSec: 0 },
  '4h': { yInt: '1h', range: '6mo', aggSec: 14_400 },
  '1D': { yInt: '1d', range: '5y', aggSec: 0 }
};

const SPOT_INTERVAL_SEC = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400
};

const CB_GRAN_MAP = {
  '1m': { gran: 60, aggSec: 0 },
  '5m': { gran: 300, aggSec: 0 },
  '15m': { gran: 900, aggSec: 0 },
  '1h': { gran: 3600, aggSec: 0 },
  '4h': { gran: 3600, aggSec: 14_400 },
  '1D': { gran: 86_400, aggSec: 0 }
};

const GATE_INT_MAP = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1D': '1d'
};

const spotPoolAddrCache = new Map();
let geckoRateLimitedUntil = 0;

export function resetSpotEngineCachesForTests() {
  spotPoolAddrCache.clear();
  geckoRateLimitedUntil = 0;
}

export function normalizeSpotCandles(rows) {
  if (!Array.isArray(rows)) return [];
  const dedup = new Map();
  for (const r of rows) {
    const time = Math.floor(Number(r?.time));
    const open = Number(r?.open);
    const high = Number(r?.high);
    const low = Number(r?.low);
    const close = Number(r?.close);
    const volume = Number(r?.volume || 0);
    if (
      !Number.isFinite(time) ||
      time <= 0 ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      continue;
    }
    dedup.set(time, {
      time,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0
    });
  }
  return Array.from(dedup.values()).sort((a, b) => a.time - b.time);
}

export function aggregateSpotCandles(candles, bucketSec) {
  if (!Array.isArray(candles) || candles.length === 0 || !Number.isFinite(bucketSec) || bucketSec <= 0) {
    return Array.isArray(candles) ? candles : [];
  }
  const sorted = candles.slice().sort((a, b) => a.time - b.time);
  const buckets = new Map();
  for (const c of sorted) {
    const t = Math.floor(c.time / bucketSec) * bucketSec;
    const prev = buckets.get(t);
    if (!prev) {
      buckets.set(t, {
        time: t,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: Number(c.volume || 0)
      });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += Number(c.volume || 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

async function fetchYahooStockCandles(ticker, interval = '1h', limit = 120, optsOrFetch = fetch) {
  const cleanTicker = String(ticker || '').trim();
  if (!cleanTicker) return [];
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const beforeSec = typeof optsOrFetch === 'object' && Number(optsOrFetch?.before) > 0 ? Math.floor(Number(optsOrFetch.before)) : 0;
  const stepSec = SPOT_INTERVAL_SEC[interval] || 3600;
  const spec = YAHOO_RANGE_MAP[interval] || YAHOO_RANGE_MAP['1h'];
  const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

  for (const host of hosts) {
    try {
      const winQs =
        beforeSec > 0
          ? `period1=${Math.max(0, beforeSec - stepSec * Math.min(500, Math.max(60, limit + 10)))}&period2=${beforeSec - 1}`
          : `range=${encodeURIComponent(spec.range)}`;
      const url = `${host}/v8/finance/chart/${encodeURIComponent(cleanTicker)}?interval=${encodeURIComponent(
        spec.yInt
      )}&${winQs}&includePrePost=true`;
      const json = await fetchJsonWithTimeout(
        url,
        { headers: { 'user-agent': 'Mozilla/5.0' } },
        fetchImpl,
        4500
      );
      const q = json?.chart?.result?.[0];
      const ts = Array.isArray(q?.timestamp) ? q.timestamp : [];
      const quote = q?.indicators?.quote?.[0] || {};
      const opens = Array.isArray(quote.open) ? quote.open : [];
      const highs = Array.isArray(quote.high) ? quote.high : [];
      const lows = Array.isArray(quote.low) ? quote.low : [];
      const closes = Array.isArray(quote.close) ? quote.close : [];
      const vols = Array.isArray(quote.volume) ? quote.volume : [];
      const rows = [];
      for (let i = 0; i < ts.length; i++) {
        rows.push({
          time: Number(ts[i]),
          open: Number(opens[i]),
          high: Number(highs[i]),
          low: Number(lows[i]),
          close: Number(closes[i]),
          volume: Number(vols[i] || 0)
        });
      }
      let candles = normalizeSpotCandles(rows);
      if (spec.aggSec > 0 && candles.length > 0) {
        candles = aggregateSpotCandles(candles, spec.aggSec);
      }
      if (beforeSec > 0) {
        candles = candles.filter((c) => c.time < beforeSec);
      }
      if (candles.length > 0) {
        return candles.slice(-limit);
      }
    } catch {
      // Try secondary host cleanly
    }
  }
  return [];
}

async function fetchOkxSpotCandles(instId, interval = '1h', limit = 120, opts = {}, fetchImpl = fetch) {
  if (!instId) return [];
  const invert = Boolean(opts?.invert);
  const beforeSec = Number(opts?.before || 0) > 0 ? Math.floor(Number(opts.before)) : 0;
  const bar = OKX_SPOT_BAR_MAP[interval] || '1H';
  const parseOkx = (rows) => {
    const mapped = [];
    for (const r of rows) {
      if (!Array.isArray(r) || r.length < 5) continue;
      const time = Math.floor(Number(r[0]) / 1000);
      const o = Number(r[1]);
      const h = Number(r[2]);
      const l = Number(r[3]);
      const c = Number(r[4]);
      const volQuote = Number(r[7] || 0);
      const baseVol = Number(r[6] || r[5] || 0);
      if (!Number.isFinite(time) || o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      if (invert) {
        mapped.push({
          time,
          open: 1 / o,
          high: 1 / l,
          low: 1 / h,
          close: 1 / c,
          volume: volQuote || baseVol
        });
      } else {
        mapped.push({
          time,
          open: o,
          high: h,
          low: l,
          close: c,
          volume: volQuote || baseVol * c
        });
      }
    }
    let out = normalizeSpotCandles(mapped);
    if (beforeSec > 0) out = out.filter((row) => row.time < beforeSec);
    return out;
  };

  if (beforeSec > 0) {
    try {
      const histUrl = `https://www.okx.com/api/v5/market/history-candles?instId=${encodeURIComponent(
        instId
      )}&bar=${encodeURIComponent(bar)}&after=${beforeSec * 1000}&limit=${Math.min(300, Math.max(20, limit))}`;
      const histJson = await fetchJsonWithTimeout(histUrl, {}, fetchImpl, 3500);
      const histRows = Array.isArray(histJson?.data) ? histJson.data : [];
      const histOut = parseOkx(histRows);
      if (histOut.length > 0) return histOut.slice(-limit);
    } catch {
      // fall through to standard endpoint
    }
  }

  const afterParam = beforeSec > 0 ? `&after=${beforeSec * 1000}` : '';
  const url = `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${encodeURIComponent(
    bar
  )}&limit=${Math.min(300, Math.max(20, limit))}${afterParam}`;
  const json = await fetchJsonWithTimeout(url, {}, fetchImpl, 3500);
  const rows = Array.isArray(json?.data) ? json.data : [];
  if (rows.length === 0) return [];
  return parseOkx(rows).slice(-limit);
}

async function fetchCoinbaseSpotCandles(productId, interval = '1h', limit = 120, optsOrFetch = fetch) {
  if (!productId) return [];
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const beforeSec = typeof optsOrFetch === 'object' && Number(optsOrFetch?.before) > 0 ? Math.floor(Number(optsOrFetch.before)) : 0;
  const spec = CB_GRAN_MAP[interval] || CB_GRAN_MAP['1h'];
  const endSec = beforeSec > 0 ? beforeSec - 1 : Math.floor(Date.now() / 1000);
  const startSec = Math.max(0, endSec - spec.gran * Math.min(300, Math.max(20, limit)));
  const rangeQs =
    beforeSec > 0
      ? `&start=${encodeURIComponent(new Date(startSec * 1000).toISOString())}&end=${encodeURIComponent(new Date(endSec * 1000).toISOString())}`
      : '';
  const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(productId)}/candles?granularity=${spec.gran}${rangeQs}`;
  const rows = await fetchJsonWithTimeout(url, {}, fetchImpl, 3500);
  if (!Array.isArray(rows) || rows.length === 0) return [];
  let candles = normalizeSpotCandles(
    rows.map((r) => ({
      time: Number(r?.[0]),
      low: Number(r?.[1]),
      high: Number(r?.[2]),
      open: Number(r?.[3]),
      close: Number(r?.[4]),
      volume: Number(r?.[5] || 0)
    }))
  );
  if (spec.aggSec > 0 && candles.length > 0) {
    candles = aggregateSpotCandles(candles, spec.aggSec);
  }
  if (beforeSec > 0) candles = candles.filter((c) => c.time < beforeSec);
  return candles.slice(-limit);
}

async function fetchGateSpotCandles(pair, interval = '1h', limit = 120, optsOrFetch = fetch) {
  if (!pair) return [];
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const beforeSec = typeof optsOrFetch === 'object' && Number(optsOrFetch?.before) > 0 ? Math.floor(Number(optsOrFetch.before)) : 0;
  const gInt = GATE_INT_MAP[interval] || '1h';
  const toParam = beforeSec > 0 ? `&to=${beforeSec - 1}` : '';
  const url = `https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${encodeURIComponent(
    pair
  )}&interval=${encodeURIComponent(gInt)}&limit=${Math.min(300, Math.max(20, limit))}${toParam}`;
  const rows = await fetchJsonWithTimeout(url, {}, fetchImpl, 3500);
  if (!Array.isArray(rows) || rows.length === 0) return [];
  let candles = normalizeSpotCandles(
    rows.map((r) => ({
      time: Number(r?.[0]),
      open: Number(r?.[5]),
      high: Number(r?.[3]),
      low: Number(r?.[4]),
      close: Number(r?.[2]),
      volume: Number(r?.[1] || 0)
    }))
  );
  if (beforeSec > 0) candles = candles.filter((c) => c.time < beforeSec);
  return candles.slice(-limit);
}

const DYNAMIC_EQUITY_TICKER_MAP = {
  MIXUX: '2097.HK',
  POPMTX: '9992.HK',
  MEITX: '3690.HK',
  TCENTX: '0700.HK',
  XIAOX: '1810.HK',
  BYDCOX: '1211.HK',
  SHEINX: '0625.HK',
  HAIDLX: '6862.HK',
  LAOPGX: '6181.HK',
  HRZRBX: '9660.HK',
  JDLOGX: '2618.HK',
  JDHLTX: '6618.HK',
  BANKCX: '3988.HK',
  SNDSCX: '1928.HK',
  GMEX: 'GME',
  CRCLX: 'CRCL',
  CRDOX: 'CRDO',
  KYIVX: 'KYIV',
  PLTRX: 'PLTR',
  AMDX: 'AMD',
  BABAX: 'BABA',
  NFLXX: 'NFLX',
  UBERX: 'UBER',
  DISX: 'DIS',
  INTCX: 'INTC',
  ARMX: 'ARM',
  SHOPX: 'SHOP',
  SPOTX: 'SPOT',
  PYPLX: 'PYPL',
  NVOX: 'NVO',
  LLYX: 'LLY',
  'BRK.BX': 'BRK-B',
  BRKBX: 'BRK-B'
};

const dynamicEquityTickerCache = new Map();

function looksLikeDynamicStockToken(symbol = '', name = '') {
  const sym = String(symbol || '').trim();
  const nm = String(name || '').trim();
  if (!sym && !nm) return false;
  if (DYNAMIC_EQUITY_TICKER_MAP[sym.toUpperCase()]) return true;
  if (/xStock|Ondo\s*Stock|Tokenized\s*Stock/i.test(nm)) return true;
  if (/^[A-Za-z0-9.]{2,10}(x|on)$/.test(sym) && /stock|inc\.?|corp\.?|ltd\.?|holdings|group|international/i.test(nm)) {
    return true;
  }
  return false;
}

async function resolveDynamicEquityTicker({ symbol = '', name = '', fetchImpl = fetch } = {}) {
  const symUpper = String(symbol || '').trim().toUpperCase();
  if (symUpper && DYNAMIC_EQUITY_TICKER_MAP[symUpper]) {
    return DYNAMIC_EQUITY_TICKER_MAP[symUpper];
  }
  const cleanName = String(name || '')
    .replace(/\bxStock\b|\bOndo\b|\bTokenized\s+Stock\b|\bInternational\b|\bHoldings\b|\bLimited\b|\bInc\.?\b|\bCorp\.?\b/gi, '')
    .trim();
  const strippedSym = symUpper.replace(/(?:X|ON)$/i, '');
  const query = cleanName.length >= 2 ? cleanName : strippedSym;
  if (!query || query.length < 2) return null;

  const cacheKey = `${symUpper}:${query.toUpperCase()}`;
  const useCache = fetchImpl === fetch;
  if (useCache && dynamicEquityTickerCache.has(cacheKey)) {
    return dynamicEquityTickerCache.get(cacheKey);
  }
  try {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=5&newsCount=0`;
    const json = await fetchJsonWithTimeout(url, { headers: { 'user-agent': 'Mozilla/5.0' } }, fetchImpl, 3000);
    const quotes = Array.isArray(json?.quotes) ? json.quotes : [];
    const hit = quotes.find(
      (q) => q?.symbol && (q.quoteType === 'EQUITY' || q.quoteType === 'ETF')
    );
    const resolved = hit?.symbol ? String(hit.symbol).trim() : null;
    if (useCache && resolved) {
      if (dynamicEquityTickerCache.size >= 200) {
        const oldest = dynamicEquityTickerCache.keys().next().value;
        if (oldest) dynamicEquityTickerCache.delete(oldest);
      }
      dynamicEquityTickerCache.set(cacheKey, resolved);
    }
    return resolved;
  } catch {
    return null;
  }
}

async function fetchGeckoTerminalSpotCandles(targetMint, interval = '1h', limit = 120, optsOrFetch = fetch) {
  if (Date.now() < geckoRateLimitedUntil) return null;
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const beforeSec = typeof optsOrFetch === 'object' && Number(optsOrFetch?.before) > 0 ? Math.floor(Number(optsOrFetch.before)) : 0;
  const spec = GECKO_INTERVAL_MAP[interval] || GECKO_INTERVAL_MAP['1h'];
  const now = Date.now();
  const useCache = fetchImpl === fetch;

  try {
    let pools = null;
    if (useCache) {
      const cached = spotPoolAddrCache.get(targetMint);
      if (cached && now - cached.ts <= 3_600_000) {
        pools = cached.pools;
      }
    }
    if (!pools) {
      const poolsJson = await fetchJsonWithTimeout(
        `${GECKOTERMINAL_API_BASE}/tokens/${targetMint}/pools?page=1`,
        {},
        fetchImpl,
        5500
      );
      const rawPools = Array.isArray(poolsJson?.data) ? poolsJson.data : [];
      const scorePool = (p) => {
        const vol24h = Number(p?.attributes?.volume_usd?.h24 || 0);
        const reserveUsd = Number(p?.attributes?.reserve_in_usd || 0);
        return (vol24h > 0 ? 1e12 : 0) + vol24h * 10 + reserveUsd;
      };
      pools = rawPools
        .slice()
        .sort((a, b) => scorePool(b) - scorePool(a))
        .map((row) => String(row?.id || '').replace(/^solana_/, ''))
        .filter(Boolean)
        .slice(0, 5);
      if (useCache && pools.length > 0) {
        if (spotPoolAddrCache.size >= 200) {
          const oldest = spotPoolAddrCache.keys().next().value;
          if (oldest) spotPoolAddrCache.delete(oldest);
        }
        spotPoolAddrCache.set(targetMint, { ts: now, pools });
      }
    }

    const beforeParam = beforeSec > 0 ? `&before_timestamp=${beforeSec}` : '';
    const geckoLimit = Math.min(500, Math.max(20, limit));
    for (const poolAddr of pools) {
      try {
        const ohlcvJson = await fetchJsonWithTimeout(
          `${GECKOTERMINAL_API_BASE}/pools/${poolAddr}/ohlcv/${spec.tf}?aggregate=${spec.agg}&limit=${geckoLimit}${beforeParam}`,
          {},
          fetchImpl,
          5500
        );
        const rawList = ohlcvJson?.data?.attributes?.ohlcv_list;
        if (Array.isArray(rawList) && rawList.length > 0) {
          let candles = normalizeSpotCandles(
            rawList.map((row) => ({
              time: Math.floor(Number(row?.[0])),
              open: Number(row?.[1]),
              high: Number(row?.[2]),
              low: Number(row?.[3]),
              close: Number(row?.[4]),
              volume: Number(row?.[5] || 0)
            }))
          );
          if (beforeSec > 0) candles = candles.filter((c) => c.time < beforeSec);
          candles = candles.slice(-limit);
          if (candles.length > 0) {
            return { source: 'Solana DEX Pools', candles, poolAddress: poolAddr };
          }
        }
      } catch (innerErr) {
        if (innerErr?.status === 429 || /\b429\b/.test(String(innerErr?.message || ''))) {
          geckoRateLimitedUntil = Date.now() + 15_000;
          return null;
        }
      }
    }
  } catch (err) {
    if (err?.status === 429 || /\b429\b/.test(String(err?.message || ''))) {
      geckoRateLimitedUntil = Date.now() + 15_000;
    }
  }
  return null;
}

export async function fetchSpotTokenCandles(mint, interval = '1h', limit = 120, optsOrFetch = fetch) {
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const beforeSec = typeof optsOrFetch === 'object' && Number(optsOrFetch?.before) > 0 ? Math.floor(Number(optsOrFetch.before)) : 0;
  const cleanMint = String(mint || '').trim();
  const known = findSpotToken(cleanMint);
  const targetMint = known?.mint || cleanMint;
  if (!isValidPubkey(targetMint)) {
    throw new Error('Valid Solana token mint is required for spot candles.');
  }
  const safeLimit = Math.min(500, Math.max(20, Math.round(Number(limit || 120))));

  if (known?.assetClass === 'stock') {
    if (known.perpMarketId && !known.skipPerpCandleFallback) {
      const m = BITMAE_MARKETS.find((x) => x.id === known.perpMarketId);
      if (m?.pacificaSymbol) {
        try {
          const raw = await fetchPacificaKlines(m.pacificaSymbol, interval, safeLimit, { timeoutMs: 2800, before: beforeSec });
          const div = Number(m.pacificaPriceDivisor || 1);
          let candles = normalizeSpotCandles(
            (Array.isArray(raw) ? raw : []).map((r) => ({
              time: Math.floor(Number(r?.t) / 1000),
              open: Number(r?.o) / div,
              high: Number(r?.h) / div,
              low: Number(r?.l) / div,
              close: Number(r?.c) / div,
              volume: Number(r?.v || 0) * div
            }))
          );
          if (beforeSec > 0) candles = candles.filter((c) => c.time < beforeSec);
          candles = candles.slice(-safeLimit);
          if (candles.length > 0) {
            return { source: 'Mainnet Perp Feed', candles, poolAddress: null };
          }
        } catch {
          // Fall through cleanly to extended equity hours & Solana DEX pools
        }
      }
    }

    const eqCandles = await fetchYahooStockCandles(known.underlyingTicker, interval, safeLimit, { fetchImpl, before: beforeSec });
    if (eqCandles.length > 0) {
      return { source: 'Equity Extended Feed', candles: eqCandles, poolAddress: null };
    }
  } else if (known) {
    const directSpotTasks = [];
    if (known.okxSpotInstId) {
      directSpotTasks.push(() => fetchOkxSpotCandles(known.okxSpotInstId, interval, safeLimit, { before: beforeSec }, fetchImpl));
    }
    if (known.coinbaseProductId) {
      directSpotTasks.push(() => fetchCoinbaseSpotCandles(known.coinbaseProductId, interval, safeLimit, { fetchImpl, before: beforeSec }));
    }
    if (known.gatePair) {
      directSpotTasks.push(() => fetchGateSpotCandles(known.gatePair, interval, safeLimit, { fetchImpl, before: beforeSec }));
    }
    if (known.okxInvertedInstId) {
      directSpotTasks.push(() =>
        fetchOkxSpotCandles(known.okxInvertedInstId, interval, safeLimit, { invert: true, before: beforeSec }, fetchImpl)
      );
    }

    for (const runTask of directSpotTasks) {
      try {
        const candles = await runTask();
        if (Array.isArray(candles) && candles.length > 0) {
          return { source: 'Global Spot Feed', candles, poolAddress: null };
        }
      } catch {
        // try next direct spot source
      }
    }

    if (known.perpMarketId && !known.skipPerpCandleFallback) {
      const m = BITMAE_MARKETS.find((x) => x.id === known.perpMarketId);
      if (m) {
        const res = await fetchMarketCandlesWithSource(m, interval, safeLimit, { before: beforeSec });
        if (res.candles?.length > 0 && res.source !== 'Offline Fallback') {
          return { source: res.source || 'Mainnet Perp Feed', candles: res.candles, poolAddress: null };
        }
      }
    }
  }

  const hintSymbol = typeof optsOrFetch === 'object' ? String(optsOrFetch?.symbol || '').trim() : '';
  const hintName = typeof optsOrFetch === 'object' ? String(optsOrFetch?.name || '').trim() : '';
  const rawHintTicker = typeof optsOrFetch === 'object' ? String(optsOrFetch?.ticker || '').trim() : '';
  const hintTicker = /^[A-Za-z0-9.-]{1,16}$/.test(rawHintTicker) ? rawHintTicker.toUpperCase() : '';
  const isDynamicStockCandidate = !known && Boolean(hintTicker || looksLikeDynamicStockToken(hintSymbol, hintName));

  const dexRes = await fetchGeckoTerminalSpotCandles(targetMint, interval, safeLimit, { fetchImpl, before: beforeSec });
  if (dexRes && dexRes.candles?.length > 0 && (!isDynamicStockCandidate || dexRes.candles.length >= 5)) {
    return dexRes;
  }

  if (isDynamicStockCandidate) {
    const resolvedTicker =
      hintTicker || (await resolveDynamicEquityTicker({ symbol: hintSymbol, name: hintName, fetchImpl }));
    if (resolvedTicker) {
      const eqCandles = await fetchYahooStockCandles(resolvedTicker, interval, safeLimit, { fetchImpl, before: beforeSec });
      if (eqCandles.length > 0) {
        return { source: 'Equity Reference Feed', candles: eqCandles, poolAddress: null, referenceTicker: resolvedTicker };
      }
    }
  }

  if (dexRes && dexRes.candles?.length > 0) {
    return dexRes;
  }

  return { source: 'Unavailable', candles: [], poolAddress: null };
}

function normalizeRpcPool(rpcUrlOrPool) {
  const arr = Array.isArray(rpcUrlOrPool) ? rpcUrlOrPool : [rpcUrlOrPool];
  return Array.from(new Set(arr.map((u) => String(u || '').trim()).filter(Boolean)));
}

async function rpcCall(rpcUrlOrPool, method, params, fetchImpl = fetch) {
  const pool = normalizeRpcPool(rpcUrlOrPool);
  let lastErr = null;
  for (const url of pool) {
    try {
      const json = await fetchJsonWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params })
        },
        fetchImpl,
        5500,
        { retries: 0 }
      );
      if (json?.error) {
        throw new Error(json.error.message || JSON.stringify(json.error));
      }
      return json?.result;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All Solana RPC endpoints failed');
}

export async function fetchWalletSpotBalances(rpcUrlOrPool, walletAddress, optsOrFetch = fetch) {
  const fetchImpl = typeof optsOrFetch === 'function' ? optsOrFetch : optsOrFetch?.fetchImpl || fetch;
  const apiKey = typeof optsOrFetch === 'object' && optsOrFetch ? String(optsOrFetch.apiKey || '').trim() : '';
  const enrichUnknown = typeof optsOrFetch === 'object' && optsOrFetch ? Boolean(optsOrFetch.enrichUnknown) : false;
  const cleanWallet = String(walletAddress || '').trim();
  const pool = normalizeRpcPool(rpcUrlOrPool);
  if (pool.length === 0 || !isValidPubkey(cleanWallet)) {
    return { walletAddress: null, sol: 0, tokens: [] };
  }

  const [balRes, splRes, t22Res] = await Promise.allSettled([
    rpcCall(pool, 'getBalance', [cleanWallet, { commitment: 'confirmed' }], fetchImpl),
    rpcCall(
      pool,
      'getTokenAccountsByOwner',
      [cleanWallet, { programId: SPL_TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
      fetchImpl
    ),
    rpcCall(
      pool,
      'getTokenAccountsByOwner',
      [cleanWallet, { programId: TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
      fetchImpl
    )
  ]);

  const sol = balRes.status === 'fulfilled' ? Number(balRes.value?.value || 0) / 1e9 : 0;
  const byMint = new Map();

  const ingestAccount = (acc, programId) => {
    const info = acc?.account?.data?.parsed?.info || acc?.data?.parsed?.info;
    const mint = String(info?.mint || '').trim();
    const ta = info?.tokenAmount;
    if (!mint || !ta) return;
    const raw = BigInt(String(ta.amount || '0'));
    if (raw <= 0n) return;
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
      category: known?.category || 'CRYPTO',
      complianceCategory: known?.complianceCategory || 'crypto_spot',
      perpMarketId: known?.perpMarketId || null,
      isVerified: known ? true : null,
      logo: known?.logo || ''
    });
  };

  const ingest = (res, programId) => {
    if (res.status !== 'fulfilled') return;
    const rows = Array.isArray(res.value?.value) ? res.value.value : [];
    for (const acc of rows) {
      ingestAccount(acc, programId);
    }
  };

  ingest(splRes, SPL_TOKEN_PROGRAM_ID);
  ingest(t22Res, TOKEN_2022_PROGRAM_ID);

  // Fallback for RPCs that block indexed getTokenAccountsByOwner calls (e.g. publicnode HTTP 403):
  // query known catalog ATAs directly via non-indexed getMultipleAccounts.
  const needSpl = splRes.status !== 'fulfilled';
  const needT22 = t22Res.status !== 'fulfilled';
  if (needSpl || needT22) {
    const seenMints = new Set();
    const candidates = [];
    for (const tok of SPOT_TOKEN_CATALOG) {
      if (!tok?.mint || seenMints.has(tok.mint)) continue;
      const prog = tok.tokenProgram || SPL_TOKEN_PROGRAM_ID;
      if ((prog === SPL_TOKEN_PROGRAM_ID && needSpl) || (prog === TOKEN_2022_PROGRAM_ID && needT22)) {
        seenMints.add(tok.mint);
        candidates.push({ mint: tok.mint, programId: prog });
      }
    }

    const derived = (
      await Promise.all(
        candidates.map(async (c) => {
          try {
            const [ata] = await deriveAssociatedTokenAddress(cleanWallet, c.mint, c.programId);
            return ata ? { ata: String(ata), programId: c.programId } : null;
          } catch {
            return null;
          }
        })
      )
    ).filter(Boolean);

    const chunks = [];
    for (let i = 0; i < derived.length; i += 10) {
      chunks.push(derived.slice(i, i + 10));
    }
    const results = await Promise.all(
      chunks.map((chunk) =>
        rpcCall(
          pool,
          'getMultipleAccounts',
          [chunk.map((d) => d.ata), { encoding: 'jsonParsed', commitment: 'confirmed' }],
          fetchImpl
        ).catch(() => null)
      )
    );
    for (let c = 0; c < chunks.length; c++) {
      const chunk = chunks[c];
      const accounts = Array.isArray(results[c]?.value) ? results[c].value : [];
      for (let j = 0; j < chunk.length; j++) {
        if (accounts[j]) {
          ingestAccount(accounts[j], chunk[j].programId);
        }
      }
    }
  }

  if (enrichUnknown && byMint.size > 0) {
    const unknownEntries = Array.from(byMint.values())
      .filter((tok) => !findSpotToken(tok.mint))
      .sort((a, b) => b.amountUi - a.amountUi)
      .slice(0, 25);
    if (unknownEntries.length > 0) {
      try {
        const metaMap = await enrichSpotTokensByMints(
          unknownEntries.map((u) => u.mint),
          { apiKey, fetchImpl }
        );
        for (const u of unknownEntries) {
          const meta = metaMap[u.mint];
          if (!meta) continue;
          byMint.set(u.mint, {
            ...u,
            symbol: meta.symbol || u.symbol,
            name: meta.name || u.name,
            logoUrl: meta.logoUrl || '',
            usdPrice: meta.usdPrice ?? null,
            priceChange24h: meta.priceChange24h ?? null,
            volume24h: meta.volume24h ?? null,
            liquidity: meta.liquidity ?? 0,
            mcap: meta.mcap ?? null,
            isVerified: meta.isVerified ?? null,
            audit: meta.audit ?? null,
            assetClass: meta.assetClass || u.assetClass,
            category: meta.category || u.category,
            complianceCategory: meta.complianceCategory || u.complianceCategory,
            perpMarketId: meta.perpMarketId || u.perpMarketId || null
          });
        }
      } catch {
        // Keep base on-chain balances if metadata enrichment fails
      }
    }
  }

  return {
    walletAddress: cleanWallet,
    sol,
    tokens: Array.from(byMint.values()).sort((a, b) => b.amountUi - a.amountUi)
  };
}

export const CORE_FEE_ATA_SYMBOLS = [
  'USDC',
  'SOL',
  'USDT',
  'jitoSOL',
  'WBTC',
  'WETH',
  'JUP',
  'NVDAx',
  'TSLAx',
  'AAPLx',
  'SPYx',
  'QQQx'
];

const CORE_FEE_ATA_ORDER = new Map(
  CORE_FEE_ATA_SYMBOLS.map((sym, idx) => [sym.toUpperCase(), idx])
);

/**
 * Selects deduplicated spot catalog tokens for a treasury fee-ATA preset (`core` | `stocks` | `all`).
 */
export function selectFeeAtaTokens(preset = 'core') {
  const seenMints = new Set();
  const unique = [];
  for (const tok of SPOT_TOKEN_CATALOG) {
    if (!tok?.mint || seenMints.has(tok.mint)) continue;
    seenMints.add(tok.mint);
    unique.push(tok);
  }

  const normalized = String(preset || 'core').trim().toLowerCase();
  if (normalized === 'all') {
    return unique.slice().sort((a, b) => {
      const aRank = a.symbol === 'USDC' ? -2 : a.symbol === 'SOL' ? -1 : 0;
      const bRank = b.symbol === 'USDC' ? -2 : b.symbol === 'SOL' ? -1 : 0;
      return aRank - bRank;
    });
  }

  if (normalized === 'stocks') {
    return unique
      .filter((t) => t.category === 'STOCKS' || t.symbol === 'USDC' || t.symbol === 'SOL')
      .sort((a, b) => {
        const aRank = a.symbol === 'USDC' ? -2 : a.symbol === 'SOL' ? -1 : 0;
        const bRank = b.symbol === 'USDC' ? -2 : b.symbol === 'SOL' ? -1 : 0;
        return aRank - bRank;
      });
  }

  return unique
    .filter((t) => CORE_FEE_ATA_ORDER.has(String(t.symbol || '').toUpperCase()))
    .sort(
      (a, b) =>
        (CORE_FEE_ATA_ORDER.get(String(a.symbol || '').toUpperCase()) ?? 999) -
        (CORE_FEE_ATA_ORDER.get(String(b.symbol || '').toUpperCase()) ?? 999)
    );
}

/**
 * Derives SPL & Token-2022 Associated Token Accounts for a treasury wallet and checks on-chain status
 * using chunked non-indexed `getMultipleAccounts` batches (<= 10 accounts per RPC request).
 */
export async function fetchTreasuryFeeAtaStatus(
  rpcUrlOrPool,
  treasuryWallet,
  { preset = 'core', fetchImpl = fetch } = {}
) {
  const cleanTreasury = String(treasuryWallet || '').trim();
  if (!isValidPubkey(cleanTreasury)) {
    throw new Error('Valid Solana Mainnet treasury wallet pubkey is required.');
  }

  const pool = normalizeRpcPool(rpcUrlOrPool);
  if (pool.length === 0) {
    throw new Error('Solana Mainnet RPC endpoint is required.');
  }

  const rawPreset = String(preset || 'core').trim().toLowerCase();
  const normalizedPreset = rawPreset === 'all' || rawPreset === 'stocks' ? rawPreset : 'core';
  const selected = selectFeeAtaTokens(normalizedPreset);

  const derived = await Promise.all(
    selected.map(async (tok) => {
      const tokenProgram = tok.tokenProgram || SPL_TOKEN_PROGRAM_ID;
      const [ata] = await deriveAssociatedTokenAddress(cleanTreasury, tok.mint, tokenProgram);
      return {
        symbol: tok.symbol,
        name: tok.name,
        category: tok.category,
        assetClass: tok.assetClass,
        mint: tok.mint,
        ata: String(ata),
        tokenProgram,
        standard: tokenProgram === TOKEN_2022_PROGRAM_ID ? 'Token-2022' : 'SPL'
      };
    })
  );

  const chunks = [];
  for (let i = 0; i < derived.length; i += 10) {
    chunks.push(derived.slice(i, i + 10));
  }

  const [chunkResults, splRentRes, t22RentRes] = await Promise.all([
    Promise.allSettled(
      chunks.map((chunk) =>
        rpcCall(
          pool,
          'getMultipleAccounts',
          [chunk.map((item) => item.ata), { encoding: 'base64', commitment: 'confirmed' }],
          fetchImpl
        )
      )
    ),
    rpcCall(pool, 'getMinimumBalanceForRentExemption', [165, { commitment: 'confirmed' }], fetchImpl)
      .then((v) => (Number(v) > 0 ? Number(v) : 2_039_280))
      .catch(() => 2_039_280),
    rpcCall(pool, 'getMinimumBalanceForRentExemption', [182, { commitment: 'confirmed' }], fetchImpl)
      .then((v) => (Number(v) > 0 ? Number(v) : 2_157_600))
      .catch(() => 2_157_600)
  ]);

  const items = [];
  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c];
    const settled = chunkResults[c];
    const accounts = settled?.status === 'fulfilled' ? settled.value?.value : null;
    if (!Array.isArray(accounts) || accounts.length !== chunk.length) {
      throw new Error('Unable to verify fee ATAs on Solana Mainnet RPC. Retry in a moment.');
    }
    for (let j = 0; j < chunk.length; j++) {
      const row = chunk[j];
      const rentLamports = row.standard === 'Token-2022' ? t22RentRes : splRentRes;
      items.push({
        ...row,
        exists: Boolean(accounts[j]),
        rentLamports
      });
    }
  }

  let readyCount = 0;
  let missingCount = 0;
  let estRentLamports = 0;
  for (const item of items) {
    if (item.exists) {
      readyCount++;
    } else {
      missingCount++;
      estRentLamports += Number(item.rentLamports || 2_039_280);
    }
  }

  const batchSize = 6;
  return {
    ok: true,
    treasuryWallet: cleanTreasury,
    preset: normalizedPreset,
    readyCount,
    missingCount,
    totalCount: items.length,
    estRentLamports,
    estRentSol: Number((estRentLamports / 1e9).toFixed(6)),
    batchSize,
    estBatches: Math.ceil(missingCount / batchSize),
    checkedAt: Date.now(),
    items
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
