import {
  BITMAE_MARKETS,
  BitmaeTransport,
  JITO_BLOCK_ENGINE_URL,
  SPOT_TOKEN_CATALOG,
  base58ToBytes,
  buildCancelSpotLimitOrderTx,
  buildJupiterDecreaseTx,
  buildJupiterIncreaseTx,
  buildMainnetSwapTx,
  buildSpotDcaCancelTx,
  buildSpotDcaCreateTx,
  buildSpotLimitOrderTx,
  enrichSpotTokensByMints,
  fetchDynamicSpotCatalog,
  fetchGlobalStockCatalog,
  fetchGlobalTickerStats,
  fetchJupiterPoolInfo,
  fetchJupiterPositions,
  fetchJupiterTrades,
  fetchLiveOrderBook,
  fetchLiveRecentTrades,
  fetchMainnetSwapQuote,
  fetchMainnetVenueSnapshots,
  fetchMarketCandlesWithSource,
  fetchPacificaAccountSnapshot,
  fetchPacificaBuilderHistory,
  fetchPacificaInfo,
  fetchPacificaPrices,
  fetchPacificaUserHistory,
  fetchPythLatestPrices,
  fetchSolanaWalletBalances,
  fetchSpotDcaOrders,
  fetchSpotLimitOrders,
  fetchSpotTokenCandles,
  fetchSpotTokenPrices,
  fetchTreasuryFeeAtaStatus,
  fetchWalletSpotBalances,
  findMarket,
  findSpotToken,
  forwardPacificaSignedPost,
  getPacificaMarketBySymbol,
  isLiveDeployedProgram,
  mergeDynamicPacificaMarkets,
  mergeDynamicSpotCatalog,
  resetSpotEngineCachesForTests,
  resolveActiveEngine,
  resolveDynamicMarket,
  searchOfficialStockMatches,
  searchSpotTokens,
  submitSwiftOrderPayload
} from '@bitmae/sdk';
import {
  adminManageInviteAccess,
  adminManageNotifications,
  adminUpdateAccountCompliance,
  bindReferral,
  checkProductCompliance,
  checkWaitlistAccess,
  createFeedPost,
  createSiwsSession,
  deleteFeedPost,
  getAccountProfile,
  getAdminOverview,
  getAdminWaitlistOverview,
  getCompliancePolicy,
  getLeaderboard,
  getMarketCatalogState,
  getPlatformConfig,
  getReferralDashboard,
  getWaitlistStats,
  isAdminWallet,
  isValidSolanaPubkey,
  joinWaitlist,
  linkSecondaryWallet,
  listFeedPosts,
  listPlatformNotifications,
  listSpotSwaps,
  processComplianceWebhook,
  recordSpotSwapFill,
  resolveUserFeeProfile,
  revokeSiwsSession,
  saveCompliancePolicy,
  savePlatformConfig,
  submitComplianceRequest,
  syncPacificaCatalogDiff,
  syncTraderStats,
  toggleFeedLike,
  unlinkSecondaryWallet,
  updateAccountProfile,
  verifyAuthOrSignedAction,
  verifyInviteCode,
  verifySignedWalletAction
} from './platformStore.js';
import { sendInviteApprovalEmail, sendWaitlistConfirmationEmail } from './emailService.js';

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,Accept-Encoding,x-bitmae-cluster,x-bitmae-wallet,x-bitmae-session-key,x-bitmae-access-token,x-bitmae-max-notional,x-bitmae-max-leverage,x-bitmae-allowed-markets'
};

export function getActionHeaders(env = {}) {
  const cluster = env?.BITMAE_CLUSTER || env?.KATZ_CLUSTER || env?.VITE_SOLANA_CLUSTER || 'devnet';
  const chainId = cluster === 'mainnet-beta'
    ? 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
    : 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
  return {
    ...CORS_HEADERS,
    'X-Action-Version': '2.1.3',
    'X-Blockchain-Ids': chainId
  };
}

const VALID_CANDLE_INTERVALS = new Set(['1m', '5m', '15m', '1h', '4h', '1D']);
const ALLOWED_RPC_METHODS = new Set([
  'getSlot',
  'getLatestBlockhash',
  'getAccountInfo',
  'getMultipleAccounts',
  'getBalance',
  'getTokenAccountsByOwner',
  'getProgramAccounts',
  'getRecentPrioritizationFees',
  'getPriorityFeeEstimate',
  'getSignatureStatuses',
  'getMinimumBalanceForRentExemption',
  'getParsedAccountInfo',
  'getFeeForMessage',
  'getEpochInfo',
  'getBlockHeight',
  'getTokenAccountBalance',
  'getVersion',
  'simulateTransaction',
  'sendTransaction'
]);

const CACHE_FAST = 'public, max-age=1, s-maxage=2, stale-while-revalidate=5';
const CACHE_MED = 'public, max-age=5, s-maxage=10, stale-while-revalidate=20';
const CACHE_SLOW = 'public, max-age=10, s-maxage=15, stale-while-revalidate=45';
const CACHE_PRIVATE = 'private, no-store';

const inFlightRequests = new Map();
function singleFlight(key, fn) {
  const existing = inFlightRequests.get(key);
  if (existing) return existing;
  const promise = Promise.resolve()
    .then(fn)
    .finally(() => {
      if (inFlightRequests.get(key) === promise) inFlightRequests.delete(key);
    });
  inFlightRequests.set(key, promise);
  return promise;
}

let venueCache = { ts: 0, data: null };
let pricesCache = { ts: 0, data: null };
let pacificaInfoCache = { ts: 0, data: null };
let mergedPerpMarketsCache = { ts: 0, markets: null };
let lastLazyCatalogSyncTs = 0;
let spotCatalogCache = { ts: 0, data: null };
let spotDynamicCache = { ts: 0, data: [] };
let globalStockCatalogCache = { ts: 0, data: [] };
const spotStocksScopeCache = new Map();

const FEATURED_HK_SYMBOLS = new Set([
  'TCENTX',
  'XIAOX',
  'MIXUX',
  'POPMTX',
  'MEITX',
  'SHEINX',
  'BYDCOX',
  'MINIMAXX',
  'LAOPGX',
  'HAIDLX',
  'JDHLTX',
  'JDLOGX',
  'BANKCX',
  'SNDSCX'
]);

async function getCachedGlobalStocks({ refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && globalStockCatalogCache.data.length > 0 && now - globalStockCatalogCache.ts <= 900_000) {
    return globalStockCatalogCache.data;
  }
  try {
    return await singleFlight(
      refresh ? `global-stocks-refresh-${now}` : 'global-stocks-catalog',
      async () => {
        const list = await fetchGlobalStockCatalog({ maxPages: 16, timeoutMs: 4500 });
        if (Array.isArray(list) && list.length > 0) {
          globalStockCatalogCache = { ts: Date.now(), data: list };
          return list;
        }
        return globalStockCatalogCache.data || [];
      }
    );
  } catch {
    return globalStockCatalogCache.data || [];
  }
}

async function getMergedPerpMarkets(env = {}) {
  const now = Date.now();
  if (mergedPerpMarketsCache.markets && now - mergedPerpMarketsCache.ts <= 60_000) {
    return mergedPerpMarketsCache.markets;
  }
  if (pacificaInfoCache.data?.markets?.length > 0 && now - pacificaInfoCache.ts <= 60_000) {
    const merged = mergeDynamicPacificaMarkets(
      BITMAE_MARKETS,
      pacificaInfoCache.data.markets,
      pacificaInfoCache.data.prices || []
    );
    mergedPerpMarketsCache = { ts: now, markets: merged };
    return merged;
  }
  try {
    return await singleFlight('merged-perp-markets', async () => {
      const apiUrl = env?.PACIFICA_API_URL;
      const specs = await fetchPacificaInfo({ apiUrl, timeoutMs: 3200 });
      if (Array.isArray(specs) && specs.length > 0) {
        const merged = mergeDynamicPacificaMarkets(BITMAE_MARKETS, specs, pacificaInfoCache.data?.prices || []);
        mergedPerpMarketsCache = { ts: Date.now(), markets: merged };
        return merged;
      }
      return BITMAE_MARKETS;
    });
  } catch {
    return mergedPerpMarketsCache.markets || BITMAE_MARKETS;
  }
}

async function resolvePerpMarket(rawQuery, env = {}) {
  const clean = String(rawQuery || '').trim();
  if (!clean) return BITMAE_MARKETS[0];
  const merged = await getMergedPerpMarkets(env);
  return resolveDynamicMarket(clean, merged) || BITMAE_MARKETS[0];
}
const spotCandlesCache = new Map();
const candlesCache = new Map();
const bookCache = new Map();
const tradesCache = new Map();
const poolInfoCache = new Map();
const rpcEndpointCooldown = new Map();
const rpcReadCache = new Map();
const balancesCache = new Map();
const spotBalancesCache = new Map();
const swapQuoteCache = new Map();
const spotSearchCache = new Map();
const waitlistRateBuckets = new Map();
const apiWriteRateBuckets = new Map();

export function buildTransportFromEnv(env = {}) {
  const cluster = env.BITMAE_CLUSTER || env.KATZ_CLUSTER || env.VITE_SOLANA_CLUSTER || 'devnet';
  return new BitmaeTransport(cluster, {
    bitmaeCoreProgramId:
      env.BITMAE_PROGRAM_ID || env.VITE_BITMAE_PROGRAM_ID || env.KATZ_PROGRAM_ID || env.VITE_KATZ_PROGRAM_ID || '',
    bitmaeMatcherProgramId:
      env.BITMAE_MATCHER_PROGRAM_ID ||
      env.VITE_BITMAE_MATCHER_PROGRAM_ID ||
      env.KATZ_MATCHER_PROGRAM_ID ||
      env.VITE_KATZ_MATCHER_PROGRAM_ID ||
      '',
    heliusApiKey: env.HELIUS_API_KEY || env.VITE_HELIUS_API_KEY || '',
    heliusRpcUrl: env.HELIUS_RPC_URL || env.VITE_HELIUS_RPC_URL || '',
    heliusSenderUrl: env.HELIUS_SENDER_URL || env.VITE_HELIUS_SENDER_URL || '',
    orbitflareRpcUrl: env.ORBITFLARE_RPC_URL || env.VITE_ORBITFLARE_RPC_URL || '',
    orbitflareWsUrl: env.ORBITFLARE_WS_URL || env.VITE_ORBITFLARE_WS_URL || '',
    orbitflareApiKey: env.ORBITFLARE_API_KEY || env.VITE_ORBITFLARE_API_KEY || '',
    orbitflareDevnetRpcUrl: env.ORBITFLARE_DEVNET_RPC_URL || env.VITE_ORBITFLARE_DEVNET_RPC_URL || '',
    orbitflareDevnetWsUrl: env.ORBITFLARE_DEVNET_WS_URL || env.VITE_ORBITFLARE_DEVNET_WS_URL || '',
    orbitflareCluster: env.ORBITFLARE_CLUSTER || env.VITE_ORBITFLARE_CLUSTER || '',
    fallbackRpcUrls: env.SOLANA_FALLBACK_RPC_URLS || env.VITE_SOLANA_FALLBACK_RPC_URLS || '',
    magicblockErRpcUrl: env.MAGICBLOCK_ER_RPC_URL || env.VITE_MAGICBLOCK_ER_RPC_URL || '',
    magicblockErWsUrl: env.MAGICBLOCK_ER_WS_URL || env.VITE_MAGICBLOCK_ER_WS_URL || '',
    pythHermesUrl: env.PYTH_HERMES_URL || env.VITE_PYTH_HERMES_URL || ''
  });
}

export function handleHealthGet(env = {}) {
  const transport = buildTransportFromEnv(env);
  return {
    status: 200,
    headers: { 'content-type': 'application/json', 'Cache-Control': 'public, max-age=5', ...CORS_HEADERS },
    body: {
      ok: true,
      protocol: 'bitmae',
      cluster: transport.config.id,
      programId: transport.config.bitmaeCoreProgramId,
      matcherProgramId: transport.config.bitmaeMatcherProgramId,
      liveProgram: isLiveDeployedProgram(transport.config.bitmaeCoreProgramId),
      mainnetEngine: resolveActiveEngine('mainnet-beta', env),
      activeEngine: resolveActiveEngine(transport.config.id, env),
      writeProvider: transport.config.writeProvider,
      readProvider: transport.config.readProvider,
      marketsCount: BITMAE_MARKETS.length,
      dynamicMarketsEnabled: true
    }
  };
}

export async function handleVenuesGet() {
  const now = Date.now();
  if (!venueCache.data || now - venueCache.ts > 10_000) {
    const data = await singleFlight('venues', () => fetchMainnetVenueSnapshots());
    venueCache = { ts: Date.now(), data };
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_MED, ...CORS_HEADERS },
    body: venueCache.data
  };
}

export async function handlePricesGet(env = {}) {
  const now = Date.now();
  if (!pricesCache.data || now - pricesCache.ts > 2_000) {
    const payload = await singleFlight('prices', async () => {
      const hermesUrl = env.PYTH_HERMES_URL || env.VITE_PYTH_HERMES_URL || undefined;
      const pythApiKey = env.PYTH_API_KEY || env.VITE_PYTH_API_KEY || '';
      const heliusKey = String(env.HELIUS_API_KEY || env.VITE_HELIUS_API_KEY || '').trim();
      const explicitMainRpc = String(env.HELIUS_RPC_URL || env.VITE_HELIUS_RPC_URL || '').trim();
      const solanaRpcUrl = heliusKey
        ? `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`
        : explicitMainRpc.includes('mainnet')
          ? explicitMainRpc
          : buildTransportFromEnv(env).config.readRpcUrl;

      const allMarkets = await getMergedPerpMarkets(env);
      const stats = await fetchGlobalTickerStats(allMarkets, {
        hermesUrl,
        pythApiKey,
        solanaRpcUrl
      });
      const entries = Object.values(stats);
      const count = entries.length;
      const firstSource = entries[0]?.priceSource;
      const fetchedAt = Date.now();
      return {
        ok: true,
        fetchedAt,
        source: firstSource || (count > 0 ? 'Pyth L1 + Live Book' : 'Seeded Fallback'),
        count,
        prices: stats
      };
    });
    pricesCache = { ts: payload.fetchedAt, data: payload };
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_FAST, ...CORS_HEADERS },
    body: pricesCache.data
  };
}

export async function handleCandlesGet(reqUrl, origin, env = {}) {
  const url = new URL(reqUrl, origin);
  const market = await resolvePerpMarket(url.searchParams.get('market') || 'SOL-PERP', env);
  const rawInt = url.searchParams.get('interval') || '1h';
  const interval = VALID_CANDLE_INTERVALS.has(rawInt) ? rawInt : '1h';
  const limit = Math.min(500, Math.max(20, Math.round(Number(url.searchParams.get('limit') || 300))));
  const before = Math.floor(Number(url.searchParams.get('before') || 0));
  const beforeSec = Number.isFinite(before) && before > 0 ? before : 0;
  const key = `${market.id}:${interval}:${limit}:${beforeSec}`;
  const now = Date.now();
  const cacheTtlMs = beforeSec > 0 ? 300_000 : 15_000;

  const hit = candlesCache.get(key);
  if (hit && now - hit.ts <= cacheTtlMs) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_SLOW, ...CORS_HEADERS },
      body: hit.data
    };
  }

  const payload = await singleFlight(`candles:${key}`, async () => {
    const { source, candles } = await fetchMarketCandlesWithSource(market, interval, limit, {
      ...(beforeSec > 0 ? { before: beforeSec } : {})
    });
    return {
      marketId: market.id,
      interval,
      before: beforeSec || undefined,
      source,
      candles
    };
  });

  const hasCandles = Array.isArray(payload?.candles) && payload.candles.length > 0;
  if (hasCandles) {
    if (candlesCache.size >= 100) {
      const oldestKey = candlesCache.keys().next().value;
      if (oldestKey) candlesCache.delete(oldestKey);
    }
    candlesCache.set(key, { ts: Date.now(), data: payload });
  }

  return {
    status: 200,
    headers: { 'content-type': 'application/json', 'Cache-Control': hasCandles ? CACHE_SLOW : CACHE_PRIVATE, ...CORS_HEADERS },
    body: payload
  };
}

export async function handleBookGet(reqUrl, origin, env = {}) {
  const url = new URL(reqUrl, origin);
  const market = await resolvePerpMarket(url.searchParams.get('market') || 'SOL-PERP', env);
  const depth = Math.min(40, Math.max(8, Math.round(Number(url.searchParams.get('depth') || 16))));
  const midPrice = Number(url.searchParams.get('midPrice') || 0) || undefined;
  const key = `${market.id}:${depth}`;
  const now = Date.now();

  const hit = bookCache.get(key);
  if (hit && now - hit.ts <= 1_500 && market.marketKind !== 1) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_FAST, ...CORS_HEADERS },
      body: hit.data
    };
  }

  const payload = await singleFlight(`book:${key}`, async () => {
    const book = await fetchLiveOrderBook(market, depth, { midPrice });
    return { ok: true, marketId: market.id, ...book };
  });
  const hasLevels = (Array.isArray(payload?.asks) && payload.asks.length > 0) || (Array.isArray(payload?.bids) && payload.bids.length > 0);
  if (hasLevels && market.marketKind !== 1) {
    if (bookCache.size >= 30) {
      const oldest = bookCache.keys().next().value;
      if (oldest) bookCache.delete(oldest);
    }
    bookCache.set(key, { ts: Date.now(), data: payload });
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json', 'Cache-Control': hasLevels ? CACHE_FAST : CACHE_PRIVATE, ...CORS_HEADERS },
    body: payload
  };
}

export async function handleTradesGet(reqUrl, origin, env = {}) {
  const url = new URL(reqUrl, origin);
  const market = await resolvePerpMarket(url.searchParams.get('market') || 'SOL-PERP', env);
  const limit = Math.min(100, Math.max(5, Math.round(Number(url.searchParams.get('limit') || 24))));
  const key = `${market.id}:${limit}`;
  const now = Date.now();

  const hit = tradesCache.get(key);
  if (hit && now - hit.ts <= 1_500) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_FAST, ...CORS_HEADERS },
      body: hit.data
    };
  }

  const payload = await singleFlight(`trades:${key}`, async () => {
    const out = await fetchLiveRecentTrades(market, limit);
    return { ok: true, marketId: market.id, ...out };
  });
  const hasTrades = Array.isArray(payload?.trades) && payload.trades.length > 0;
  if (hasTrades) {
    if (tradesCache.size >= 30) {
      const oldest = tradesCache.keys().next().value;
      if (oldest) tradesCache.delete(oldest);
    }
    tradesCache.set(key, { ts: Date.now(), data: payload });
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json', 'Cache-Control': hasTrades ? CACHE_FAST : CACHE_PRIVATE, ...CORS_HEADERS },
    body: payload
  };
}

function resolveClusterRpcUrl(cluster = 'mainnet-beta', env = {}) {
  const transport = buildTransportFromEnv({ ...env, BITMAE_CLUSTER: cluster });
  if (cluster === 'mainnet-beta') {
    const heliusKey = String(env.HELIUS_API_KEY || env.VITE_HELIUS_API_KEY || '').trim();
    const explicitMainRpc = String(env.HELIUS_RPC_URL || env.VITE_HELIUS_RPC_URL || '').trim();
    const rpcUrl = heliusKey
      ? `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`
      : explicitMainRpc.includes('mainnet')
        ? explicitMainRpc
        : transport.config.readRpcUrl;
    const rpcPool = Array.from(new Set([rpcUrl, ...(transport.config.readRpcPool || [])].filter(Boolean)));
    return { rpcUrl, rpcPool, config: transport.config };
  }
  const rpcUrl = transport.config.readRpcUrl;
  const rpcPool = Array.from(new Set([rpcUrl, ...(transport.config.readRpcPool || [])].filter(Boolean)));
  return { rpcUrl, rpcPool, config: transport.config };
}

const rpcRateBuckets = new Map();

const RPC_READ_CACHE_TTL_MS = {
  getSlot: 1500,
  getLatestBlockhash: 2000,
  getRecentPrioritizationFees: 8000,
  getEpochInfo: 15000,
  getMinimumBalanceForRentExemption: 60000
};

export function resetRpcRateLimitForTests() {
  rpcRateBuckets.clear();
  waitlistRateBuckets.clear();
  apiWriteRateBuckets.clear();
  rpcEndpointCooldown.clear();
  rpcReadCache.clear();
  balancesCache.clear();
  spotBalancesCache.clear();
  swapQuoteCache.clear();
  spotSearchCache.clear();
}

function getHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || '').trim();
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v !== undefined && v !== null) {
      return Array.isArray(v) ? String(v[0] || '').trim() : String(v).trim();
    }
  }
  return '';
}

function resolveRpcCorsOrigin(reqUrl, origin, env = {}, reqHeaders = {}) {
  const expectedOrigin = new URL(reqUrl, origin).origin;
  const allowed = new Set([expectedOrigin, 'https://bitmae.xyz', 'https://www.bitmae.xyz']);
  for (const extra of String(env?.BITMAE_ALLOWED_ORIGINS || '').split(',')) {
    const clean = extra.trim();
    if (clean) allowed.add(clean);
  }
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(expectedOrigin);
  const reqOrigin = getHeader(reqHeaders, 'origin');
  const reqReferer = getHeader(reqHeaders, 'referer');

  if (reqOrigin) {
    return allowed.has(reqOrigin) ? { allowed: true, allowOrigin: reqOrigin } : { allowed: false, allowOrigin: null };
  }
  if (reqReferer) {
    try {
      const refOrigin = new URL(reqReferer).origin;
      return allowed.has(refOrigin) ? { allowed: true, allowOrigin: refOrigin } : { allowed: false, allowOrigin: null };
    } catch {
      return { allowed: false, allowOrigin: null };
    }
  }
  return isLocal ? { allowed: true, allowOrigin: expectedOrigin } : { allowed: false, allowOrigin: null };
}

function resolveClientIp(reqHeaders = {}) {
  return (
    getHeader(reqHeaders, 'cf-connecting-ip') ||
    getHeader(reqHeaders, 'x-forwarded-for').split(',')[0].trim() ||
    'local'
  );
}

function checkRateBucket(bucketMap, clientKey, maxReq = 90, windowMs = 10_000) {
  const now = Date.now();
  if (bucketMap.size > 500) {
    for (const [k, b] of bucketMap) {
      if (now - b.windowStart >= windowMs) bucketMap.delete(k);
    }
  }
  const cur = bucketMap.get(clientKey);
  if (!cur || now - cur.windowStart >= windowMs) {
    bucketMap.set(clientKey, { windowStart: now, count: 1 });
    return true;
  }
  if (cur.count >= maxReq) {
    return false;
  }
  cur.count += 1;
  return true;
}

function checkRpcRateLimit(clientKey, maxReq = 90, windowMs = 10_000) {
  return checkRateBucket(rpcRateBuckets, clientKey, maxReq, windowMs);
}

function isAllowedMutationOrigin(reqOrigin, env = {}, originHint = '') {
  if (!reqOrigin) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(reqOrigin)) return true;
  const allowed = new Set(['https://bitmae.xyz', 'https://www.bitmae.xyz']);
  if (originHint) {
    try {
      allowed.add(new URL(originHint).origin);
    } catch {}
  }
  if (env?.BITMAE_SITE_URL) {
    try {
      allowed.add(new URL(String(env.BITMAE_SITE_URL)).origin);
    } catch {}
  }
  for (const extra of String(env?.BITMAE_ALLOWED_ORIGINS || '').split(',')) {
    const clean = extra.trim();
    if (clean) allowed.add(clean);
  }
  return allowed.has(reqOrigin);
}

function enforceMutationGuard(reqHeaders = {}, env = {}, bucketPrefix = 'write', maxReq = 60, windowMs = 60_000, originHint = '') {
  const reqOrigin = getHeader(reqHeaders, 'origin');
  if (reqOrigin && !isAllowedMutationOrigin(reqOrigin, env, originHint)) {
    return {
      status: 403,
      headers: { 'content-type': 'application/json', Vary: 'Origin', ...CORS_HEADERS },
      body: { ok: false, error: 'Origin not allowed for mutation request.' }
    };
  }
  const ip = resolveClientIp(reqHeaders);
  if (!checkRateBucket(apiWriteRateBuckets, `${bucketPrefix}:${ip}`, maxReq, windowMs)) {
    return {
      status: 429,
      headers: { 'content-type': 'application/json', 'Retry-After': '60', ...CORS_HEADERS },
      body: { ok: false, error: 'Too many requests. Please slow down.' }
    };
  }
  return null;
}

export function handleRpcProxyOptions(reqUrl, origin, env = {}, reqHeaders = {}) {
  const { allowed, allowOrigin } = resolveRpcCorsOrigin(reqUrl, origin, env, reqHeaders);
  if (!allowed) {
    return {
      status: 403,
      headers: { 'content-type': 'application/json', Vary: 'Origin' },
      body: { error: 'Origin not allowed' }
    };
  }
  return {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': allowOrigin,
      'Access-Control-Allow-Methods': 'POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin'
    },
    body: null
  };
}

export async function handleRpcProxyPost(reqUrl, origin, bodyJson = {}, env = {}, reqHeaders = {}) {
  const { allowed, allowOrigin } = resolveRpcCorsOrigin(reqUrl, origin, env, reqHeaders);
  if (!allowed) {
    return {
      status: 403,
      headers: { 'content-type': 'application/json', Vary: 'Origin' },
      body: { jsonrpc: '2.0', id: bodyJson?.id ?? null, error: { code: -32003, message: 'Origin not allowed' } }
    };
  }

  const rpcHeaders = {
    'content-type': 'application/json',
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin'
  };

  const clientIp =
    getHeader(reqHeaders, 'cf-connecting-ip') ||
    getHeader(reqHeaders, 'x-forwarded-for').split(',')[0].trim() ||
    'local';
  if (!checkRpcRateLimit(clientIp, 180, 10_000)) {
    return {
      status: 429,
      headers: { ...rpcHeaders, 'Retry-After': '10' },
      body: { jsonrpc: '2.0', id: bodyJson?.id ?? null, error: { code: -32029, message: 'RPC rate limit exceeded' } }
    };
  }

  if (!bodyJson || typeof bodyJson !== 'object' || Array.isArray(bodyJson) || typeof bodyJson.method !== 'string') {
    return {
      status: 400,
      headers: rpcHeaders,
      body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } }
    };
  }

  const method = bodyJson.method.trim();
  if (!ALLOWED_RPC_METHODS.has(method)) {
    return {
      status: 403,
      headers: rpcHeaders,
      body: { jsonrpc: '2.0', id: bodyJson.id ?? null, error: { code: -32601, message: 'RPC method not allowed' } }
    };
  }

  const url = new URL(reqUrl, origin);
  const cluster = url.searchParams.get('cluster') === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
  const lane = url.searchParams.get('lane') === 'write' ? 'write' : 'read';
  const senderParam = url.searchParams.get('sender');
  const jitoParam = url.searchParams.get('jito');
  const swqosParam = url.searchParams.get('swqos');
  const cfg = buildTransportFromEnv({ ...env, BITMAE_CLUSTER: cluster }).config;

  if (method === 'getProgramAccounts') {
    const requestedProgram = Array.isArray(bodyJson.params) ? String(bodyJson.params[0] || '').trim() : '';
    if (requestedProgram !== cfg.bitmaeCoreProgramId && requestedProgram !== cfg.bitmaeMatcherProgramId) {
      return {
        status: 403,
        headers: rpcHeaders,
        body: { jsonrpc: '2.0', id: bodyJson.id ?? null, error: { code: -32602, message: 'Program ID not allowed for getProgramAccounts' } }
      };
    }
  }

  const targetUrl =
    method === 'getPriorityFeeEstimate'
      ? (cfg.heliusRpcUrl || cfg.writeRpcUrl)
      : lane === 'write' || method === 'sendTransaction' || method === 'simulateTransaction'
        ? cfg.writeRpcUrl
        : cfg.readRpcUrl;

  if (cluster === 'mainnet-beta' && method === 'sendTransaction') {
    const rawOpts =
      bodyJson.params?.[1] && typeof bodyJson.params[1] === 'object' ? bodyJson.params[1] : {};
    const fastParams = [
      bodyJson.params?.[0],
      {
        ...rawOpts,
        encoding: rawOpts.encoding || 'base64',
        skipPreflight: true,
        maxRetries: 0
      }
    ];

    if (jitoParam === '1') {
      try {
        const jitoUrl = env.JITO_BLOCK_ENGINE_URL || JITO_BLOCK_ENGINE_URL;
        const jitoRes = await fetch(jitoUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: bodyJson.id ?? 1,
            method,
            params: fastParams
          }),
          signal: AbortSignal.timeout(2500)
        });
        if (jitoRes.ok) {
          const jitoJson = await jitoRes.json().catch(() => null);
          if (jitoJson && !jitoJson.error && jitoJson.result) {
            return {
              status: 200,
              headers: rpcHeaders,
              body: jitoJson
            };
          }
        }
      } catch {
        // Fallback transparently to Sender / writeRpcUrl below
      }
    }

    if (cfg.heliusSenderUrl && senderParam !== '0') {
      try {
        const senderUrl =
          swqosParam === '1' && !cfg.heliusSenderUrl.includes('swqos_only')
            ? `${cfg.heliusSenderUrl}${cfg.heliusSenderUrl.includes('?') ? '&' : '?'}swqos_only=true`
            : cfg.heliusSenderUrl;
        const senderRes = await fetch(senderUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: bodyJson.id ?? 1,
            method,
            params: fastParams
          }),
          signal: AbortSignal.timeout(2500)
        });
        if (senderRes.ok) {
          const senderJson = await senderRes.json().catch(() => null);
          if (senderJson && !senderJson.error && senderJson.result) {
            return {
              status: 200,
              headers: rpcHeaders,
              body: senderJson
            };
          }
        }
      } catch {
        // Fallback transparently to writeRpcUrl below
      }
    }
  }

  const cacheTtlMs = RPC_READ_CACHE_TTL_MS[method] || 0;
  const cacheKey = cacheTtlMs > 0 ? `${cluster}:${method}:${JSON.stringify(bodyJson.params ?? [])}` : '';
  if (cacheKey) {
    const hit = rpcReadCache.get(cacheKey);
    if (hit && Date.now() - hit.ts <= cacheTtlMs) {
      return {
        status: 200,
        headers: rpcHeaders,
        body: { ...hit.data, id: bodyJson.id ?? hit.data.id ?? null }
      };
    }
  }

  const basePool =
    lane === 'write' || method === 'sendTransaction' || method === 'simulateTransaction'
      ? (cfg.writeRpcPool || [])
      : (cfg.readRpcPool || []);
  const allCandidates = Array.from(new Set([targetUrl, ...basePool].filter(Boolean)));
  const now = Date.now();
  const readyCandidates = allCandidates.filter((u) => now >= (rpcEndpointCooldown.get(u) || 0));
  const candidates = readyCandidates.length > 0 ? readyCandidates : allCandidates;

  const dispatchRpc = async () => {
    let lastStatus = 502;
    let lastErrMsg = 'Upstream RPC unavailable';
    for (let i = 0; i < candidates.length; i++) {
      const ep = candidates[i];
      try {
        const upstream = await fetch(ep, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: bodyJson.id ?? 1,
            method,
            params: bodyJson.params ?? []
          })
        });
        const text = await upstream.text();
        let parsed = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = null;
        }
        if (upstream.status === 429) {
          rpcEndpointCooldown.set(ep, Date.now() + 15_000);
          lastStatus = 429;
          lastErrMsg = 'Upstream RPC HTTP 429';
          continue;
        }
        if (!upstream.ok || !parsed) {
          lastStatus = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
          lastErrMsg = `Upstream RPC HTTP ${upstream.status}`;
          if (i < candidates.length - 1 && (upstream.status >= 500 || upstream.status === 403 || upstream.status === 408)) {
            continue;
          }
          return {
            status: lastStatus,
            headers: rpcHeaders,
            body: { jsonrpc: '2.0', id: bodyJson.id ?? null, error: { code: -32000, message: lastErrMsg } }
          };
        }
        if (cacheKey && parsed && !parsed.error) {
          if (rpcReadCache.size >= 40) {
            const oldest = rpcReadCache.keys().next().value;
            if (oldest) rpcReadCache.delete(oldest);
          }
          rpcReadCache.set(cacheKey, { ts: Date.now(), data: parsed });
        }
        return {
          status: 200,
          headers: rpcHeaders,
          body: { ...parsed, id: bodyJson.id ?? parsed.id ?? null }
        };
      } catch {
        lastStatus = 502;
        lastErrMsg = 'Upstream RPC unavailable';
      }
    }
    return {
      status: lastStatus,
      headers: rpcHeaders,
      body: { jsonrpc: '2.0', id: bodyJson.id ?? null, error: { code: -32000, message: lastErrMsg } }
    };
  };

  if (cacheKey) {
    const out = await singleFlight(`rpc-read:${cacheKey}`, dispatchRpc);
    return {
      ...out,
      body: out?.body && !out.body.error ? { ...out.body, id: bodyJson.id ?? out.body.id ?? null } : out.body
    };
  }
  return dispatchRpc();
}

export async function handleMainnetPoolInfoGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const market = findMarket(url.searchParams.get('market') || 'SOL-PERP') || BITMAE_MARKETS[0];
  const now = Date.now();
  const hit = poolInfoCache.get(market.id);
  if (hit && now - hit.ts <= 8_000) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_MED, ...CORS_HEADERS },
      body: hit.data
    };
  }
  try {
    const info = await fetchJupiterPoolInfo(market);
    const payload = { ok: true, supported: Boolean(info), marketId: market.id, info };
    poolInfoCache.set(market.id, { ts: now, data: payload });
    return { status: 200, headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_MED, ...CORS_HEADERS }, body: payload };
  } catch (err) {
    return {
      status: err?.status || 502,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load Mainnet pool info' }
    };
  }
}

export async function handleMainnetPositionsGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const wallet = String(url.searchParams.get('wallet') || url.searchParams.get('walletAddress') || '').trim();
  if (!wallet) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: { ok: true, walletAddress: null, positions: [] }
    };
  }
  try {
    const positions = await fetchJupiterPositions(wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: { ok: true, walletAddress: wallet, positions }
    };
  } catch (err) {
    return {
      status: err?.status || 502,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, walletAddress: wallet, positions: [], error: err?.message || 'Failed to load Mainnet positions' }
    };
  }
}

export async function handleMainnetTradesGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const wallet = String(url.searchParams.get('wallet') || url.searchParams.get('walletAddress') || '').trim();
  if (!wallet) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: { ok: true, walletAddress: null, trades: [] }
    };
  }
  try {
    const trades = await fetchJupiterTrades(wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: { ok: true, walletAddress: wallet, trades }
    };
  } catch (err) {
    return {
      status: err?.status || 502,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, walletAddress: wallet, trades: [], error: err?.message || 'Failed to load Mainnet trades' }
    };
  }
}

export async function handleMainnetBalancesGet(reqUrl, origin, env = {}) {
  const url = new URL(reqUrl, origin);
  const wallet = String(url.searchParams.get('wallet') || url.searchParams.get('walletAddress') || '').trim();
  const cluster = url.searchParams.get('cluster') === 'devnet' ? 'devnet' : 'mainnet-beta';
  const refresh = url.searchParams.get('refresh') === '1';
  const cacheKey = `${cluster}:${wallet}`;
  if (wallet && !refresh) {
    const hit = balancesCache.get(cacheKey);
    if (hit && Date.now() - hit.ts <= 4000) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
        body: hit.data
      };
    }
  }
  const { rpcPool, config } = resolveClusterRpcUrl(cluster, env);
  const load = async () => {
    const balances = await fetchSolanaWalletBalances(rpcPool, wallet, {
      usdcMint: config.mints.USDC,
      jitosolMint: config.mints.JITOSOL
    });
    const body = { ok: true, cluster, ...balances };
    if (wallet && !balances?.degraded) {
      if (balancesCache.size >= 80) {
        const oldest = balancesCache.keys().next().value;
        if (oldest) balancesCache.delete(oldest);
      }
      balancesCache.set(cacheKey, { ts: Date.now(), data: body });
    }
    return body;
  };
  const body = wallet && !refresh ? await singleFlight(`bal:${cacheKey}`, load) : await load();
  return {
    status: 200,
    headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
    body
  };
}

function detectPerpComplianceProduct(market) {
  if (market?.complianceCategory) return market.complianceCategory;
  const cat = String(market?.category || '').toUpperCase();
  if (cat === 'STOCKS' || cat === 'INDICES') return 'equity_perps';
  if (cat === 'COMMODITIES' || cat === 'FOREX') return 'commodity_fx_perps';
  return 'crypto_perps';
}

export async function handleMainnetIncreasePost(bodyJson = {}, env = {}, reqHeaders = {}) {
  const market = findMarket(bodyJson?.marketId || bodyJson?.market || 'SOL-PERP');
  if (!market) {
    return {
      status: 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: 'Unknown marketId.' }
    };
  }
  try {
    await checkProductCompliance(env, {
      wallet: String(bodyJson?.walletAddress || bodyJson?.wallet || '').trim(),
      productKey: detectPerpComplianceProduct(market),
      countryHeader: getHeader(reqHeaders, 'cf-ipcountry')
    });
    const res = await buildJupiterIncreaseTx({ ...bodyJson, market });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, ...res }
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Mainnet increase request failed' }
    };
  }
}

export async function handleMainnetDecreasePost(bodyJson = {}) {
  try {
    const res = await buildJupiterDecreaseTx(bodyJson);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, ...res }
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Mainnet decrease request failed' }
    };
  }
}

async function resolveSwapFeeEnv(env = {}, taker = '') {
  const cfg = await getPlatformConfig(env);
  const wallet = String(cfg.swapFeeWallet || '').trim();
  let feeBps = wallet ? Math.min(200, Math.max(0, Math.round(Number(cfg.swapFeeBps || 0)))) : 0;
  if (wallet && taker) {
    try {
      const profile = await resolveUserFeeProfile(env, taker);
      feeBps = Math.min(200, Math.max(0, Math.round(Number(profile.effectiveSwapFeeBps ?? feeBps))));
    } catch {
      // fall back to configured base swap fee
    }
  }
  const apiKey = String(env?.JUPITER_API_KEY || '').trim();
  return { feeWallet: wallet, feeBps, apiKey };
}

export async function handleMainnetSwapQuoteGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const inputMint = url.searchParams.get('inputMint') || url.searchParams.get('from') || '';
    const outputMint = url.searchParams.get('outputMint') || url.searchParams.get('to') || '';
    const amountRaw = url.searchParams.get('amount') || url.searchParams.get('amountRaw') || '';
    const slippageBps = Number(url.searchParams.get('slippageBps') || 50);
    const taker = url.searchParams.get('taker') || '';
    const feeCfg = await resolveSwapFeeEnv(env, taker);

    const canCacheKey =
      `${inputMint}:${outputMint}:${amountRaw}:${slippageBps}:${feeCfg.feeBps}:${feeCfg.feeWallet || ''}:${feeCfg.apiKey ? 'pro' : 'lite'}`;
    if (!taker) {
      const hit = swapQuoteCache.get(canCacheKey);
      if (hit && Date.now() - hit.ts <= 3000) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
          body: hit.data
        };
      }
    }

    const runQuote = async () => {
      const quote = await fetchMainnetSwapQuote({
        inputMint,
        outputMint,
        amountRaw,
        slippageBps,
        taker,
        ...feeCfg
      });
      if (!quote?.transaction) {
        if (swapQuoteCache.size >= 80) {
          const oldest = swapQuoteCache.keys().next().value;
          if (oldest) swapQuoteCache.delete(oldest);
        }
        swapQuoteCache.set(canCacheKey, { ts: Date.now(), data: quote });
      }
      return quote;
    };

    const quote = taker ? await runQuote() : await singleFlight(`swap-q:${canCacheKey}`, runQuote);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: quote
    };
  } catch (err) {
    return {
      status: 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Swap quote request failed' }
    };
  }
}

function detectSpotComplianceProduct(inMintOrSym, outMintOrSym) {
  const inTok = findSpotToken(inMintOrSym);
  const outTok = findSpotToken(outMintOrSym);
  if (inTok?.assetClass === 'stock' || outTok?.assetClass === 'stock') {
    return 'stock_spot';
  }
  return 'crypto_spot';
}

export async function handleMainnetSwapTxPost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const taker = String(bodyJson?.userPublicKey || bodyJson?.walletAddress || '').trim();
    const rawIn = bodyJson?.inputMint || bodyJson?.quoteResponse?.inputMint || '';
    const rawOut = bodyJson?.outputMint || bodyJson?.quoteResponse?.outputMint || '';
    await checkProductCompliance(env, {
      wallet: taker,
      productKey: detectSpotComplianceProduct(rawIn, rawOut),
      countryHeader: getHeader(reqHeaders, 'cf-ipcountry')
    });
    const feeCfg = await resolveSwapFeeEnv(env, taker);
    const tx = await buildMainnetSwapTx({
      quoteResponse: bodyJson?.quoteResponse || null,
      userPublicKey: taker,
      inputMint: bodyJson?.inputMint || '',
      outputMint: bodyJson?.outputMint || '',
      amountRaw: bodyJson?.amountRaw || bodyJson?.amount || '',
      slippageBps: Number(bodyJson?.slippageBps || 50),
      priorityLamports: bodyJson?.priorityLamports ?? 'auto',
      priorityTier: bodyJson?.priorityTier || 'High',
      jitoTipLamports: Number(bodyJson?.jitoTipLamports || 0),
      bumpPriority: Boolean(bodyJson?.bumpPriority),
      ...feeCfg
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: tx
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Swap transaction build failed' }
    };
  }
}

export async function handleMainnetHistoryGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const owner = (url.searchParams.get('owner') || url.searchParams.get('wallet') || url.searchParams.get('account') || '').trim();
    const userAccount = (url.searchParams.get('userAccount') || '').trim();
    const limit = Number(url.searchParams.get('limit') || 50);
    if (!owner && !userAccount) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Missing owner or account query parameter.' }
      };
    }
    const history = await fetchPacificaUserHistory(owner || userAccount, {
      limit,
      apiUrl: env?.PACIFICA_API_URL
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: history
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load Mainnet history' }
    };
  }
}

export async function handleMainnetPacificaInfoGet(env = {}) {
  try {
    const now = Date.now();
    if (pacificaInfoCache.data && now - pacificaInfoCache.ts < 15_000) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_SLOW, ...CORS_HEADERS },
        body: pacificaInfoCache.data
      };
    }
    const body = await singleFlight('pacifica-info', async () => {
      const apiUrl = env?.PACIFICA_API_URL;
      const [infoRes, pricesRes] = await Promise.allSettled([
        fetchPacificaInfo({ apiUrl, timeoutMs: 4500 }),
        fetchPacificaPrices({ apiUrl, timeoutMs: 4500 })
      ]);
      const markets = infoRes.status === 'fulfilled' ? infoRes.value : [];
      const prices = pricesRes.status === 'fulfilled' ? pricesRes.value : [];
      const perpetualCount = markets.filter((m) => !m?.instrument_type || m.instrument_type === 'perpetual').length;
      let catalogState = await getMarketCatalogState(env).catch(() => ({
        activeCount: 0,
        delistedCount: 0,
        newSymbols: [],
        delistedSymbols: [],
        bySymbol: {},
        rows: []
      }));
      const lastCatalogSyncAge = Date.now() - Number(lastLazyCatalogSyncTs || 0);
      if (markets.length >= 10 && (catalogState.activeCount === 0 || lastCatalogSyncAge > 900_000)) {
        lastLazyCatalogSyncTs = Date.now();
        const synced = await syncPacificaCatalogDiff(env, { specs: markets }).catch(() => null);
        if (synced?.catalogState) {
          catalogState = synced.catalogState;
        }
      }
      const mergedMarkets = mergeDynamicPacificaMarkets(BITMAE_MARKETS, markets, prices, catalogState.bySymbol || null);
      if (markets.length > 0) {
        mergedPerpMarketsCache = { ts: Date.now(), markets: mergedMarkets };
      }
      return {
        ok: true,
        count: markets.length,
        perpetualCount,
        mergedCount: mergedMarkets.length,
        markets,
        prices,
        catalogMeta: catalogState.bySymbol || {},
        newSymbols: catalogState.newSymbols || [],
        delistedSymbols: catalogState.delistedSymbols || [],
        fetchedAt: Date.now()
      };
    });
    if (body.markets.length > 0 || body.prices.length > 0) {
      pacificaInfoCache = { ts: body.fetchedAt, data: body };
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_SLOW, ...CORS_HEADERS },
      body
    };
  } catch (err) {
    return {
      status: err?.status || 502,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to fetch Mainnet market specs' }
    };
  }
}

export async function handleMainnetPacificaSnapshotGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const account = (url.searchParams.get('account') || url.searchParams.get('owner') || url.searchParams.get('wallet') || '').trim();
    if (!account) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Missing account query parameter.' }
      };
    }
    const snapshot = await fetchPacificaAccountSnapshot(account, {
      apiUrl: env?.PACIFICA_API_URL,
      timeoutMs: 6500
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: snapshot
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load Cross-Margin account snapshot' }
    };
  }
}

export async function handleMainnetPacificaActionPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'pacifica-action', 120, 60_000, origin);
  if (guard) return guard;
  try {
    const actionPath = bodyJson?.path || bodyJson?.actionPath || '';
    const payload = bodyJson?.payload && typeof bodyJson.payload === 'object'
      ? bodyJson.payload
      : bodyJson;
    const cleanPath = String(actionPath || '').trim().toLowerCase();
    if (
      (cleanPath === '/orders/create' ||
        cleanPath === '/orders/create_market' ||
        cleanPath === '/orders/stop/create' ||
        cleanPath === '/orders/twap/create') &&
      !payload?.reduce_only
    ) {
      const market = getPacificaMarketBySymbol(payload?.symbol) || resolveDynamicMarket(payload?.symbol);
      await checkProductCompliance(env, {
        wallet: String(payload?.account || '').trim(),
        productKey: detectPerpComplianceProduct(market),
        countryHeader: getHeader(reqHeaders, 'cf-ipcountry')
      });
    }
    const res = await forwardPacificaSignedPost(actionPath, payload, {
      apiUrl: env?.PACIFICA_API_URL,
      apiKey: env?.PACIFICA_API_KEY
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 502,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Signed Mainnet action failed' }
    };
  }
}

export async function handleMainnetSwiftOrderPost(bodyJson = {}, env = {}) {
  try {
    const res = await submitSwiftOrderPayload(bodyJson, {
      swiftUrl: env?.DRIFT_SWIFT_URL
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 502,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Swift order submission failed' }
    };
  }
}

export async function handleActionsTradeGet(reqUrl, origin, env = {}) {
  const url = new URL(reqUrl, origin);
  const mQuery = url.searchParams.get('market') || 'SOL-PERP';
  const market = findMarket(mQuery) || BITMAE_MARKETS[0];
  const side = String(url.searchParams.get('side') || 'LONG').toUpperCase();
  const sizeUsd = Number(url.searchParams.get('sizeUsd') || 100);
  const leverage = Number(url.searchParams.get('leverage') || Math.min(10, market.maxLeverage));
  const ref = String(url.searchParams.get('ref') || '').trim();
  const entry = String(url.searchParams.get('entry') || '').trim();

  let oraclePx = market.initialPrice;
  try {
    const prices = await fetchPythLatestPrices([market]);
    if (prices[market.id]?.oraclePrice) oraclePx = prices[market.id].oraclePrice;
  } catch {
    // keep initial fallback
  }

  const refQs = `${ref ? `&ref=${encodeURIComponent(ref)}` : ''}${entry ? `&entry=${encodeURIComponent(entry)}` : ''}`;
  const basePost = `${origin}/api/actions/trade?market=${encodeURIComponent(market.id)}`;
  const isCopyTrade = ref.length >= 8;
  const shortRef = isCopyTrade ? `${ref.slice(0, 4)}...${ref.slice(-4)}` : '';
  const iconPath = /\.(png|jpe?g|webp)$/i.test(market.logo || '') ? market.logo : '/tokens/sol.png';

  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...getActionHeaders(env) },
    body: {
      type: 'action',
      icon: `${origin}${iconPath}`,
      title: isCopyTrade
        ? `Bitmae Copy-Trade — ${side} ${market.pair}`
        : `Bitmae — ${market.pair} Perpetual`,
      description: isCopyTrade
        ? `Mirror trader ${shortRef} (${leverage}x ${side} ${market.pair}${entry ? ` @ $${entry}` : ''}) via Bitmae Pinocchio Slab. Live Oracle: $${oraclePx}.`
        : `Trade ${market.pair} on Solana via Pinocchio zero-copy Sharded Slab & Prop-AMM. Live Oracle: $${oraclePx}.`,
      label: isCopyTrade ? `Mirror ${side} ${market.pair}` : `${side} ${market.pair}`,
      links: {
        actions: [
          { label: `${isCopyTrade ? 'Mirror ' : ''}Long $${sizeUsd} (${leverage}x)`, href: `${basePost}&side=LONG&sizeUsd=${sizeUsd}&leverage=${leverage}${refQs}` },
          { label: `${isCopyTrade ? 'Mirror ' : ''}Short $${sizeUsd} (${leverage}x)`, href: `${basePost}&side=SHORT&sizeUsd=${sizeUsd}&leverage=${leverage}${refQs}` },
          {
            label: 'Custom Order',
            href: `${basePost}&side={side}&sizeUsd={sizeUsd}&leverage={leverage}${refQs}`,
            parameters: [
              { name: 'side', label: 'Direction (LONG or SHORT)', required: true },
              { name: 'sizeUsd', label: 'Size in USD', required: true },
              { name: 'leverage', label: `Leverage (1-${market.maxLeverage})`, required: true }
            ]
          }
        ]
      }
    }
  };
}

export async function handleActionsTradePost(reqUrl, origin, bodyJson = {}, env = {}) {
  const url = new URL(reqUrl, origin);
  const market = findMarket(url.searchParams.get('market') || 'SOL-PERP') || BITMAE_MARKETS[0];
  const sideStr = String(url.searchParams.get('side') || 'LONG').toUpperCase();
  const side = sideStr === 'SHORT' ? 1 : 0;
  const sizeUsd = Math.max(1, Number(url.searchParams.get('sizeUsd') || 100));
  const leverage = Math.min(market.maxLeverage, Math.max(1, Number(url.searchParams.get('leverage') || 10)));
  const ref = String(url.searchParams.get('ref') || '').trim();
  const account = String(bodyJson?.account || '').trim();
  const actionHeaders = getActionHeaders(env);
  if (!account) {
    return {
      status: 400,
      headers: { 'content-type': 'application/json', ...actionHeaders },
      body: { error: 'Missing account public key in Solana Action POST payload.' }
    };
  }

  const transport = buildTransportFromEnv(env);
  let oraclePx = market.initialPrice;
  let oracleConf = oraclePx * 0.00025;
  try {
    const prices = await fetchPythLatestPrices([market], transport.config.pythHermesUrl);
    if (prices[market.id]) {
      oraclePx = prices[market.id].oraclePrice;
      oracleConf = prices[market.id].oracleConf;
    }
  } catch {
    // keep fallback
  }

  const sizeBase = sizeUsd / Math.max(0.000001, oraclePx);
  const ix = await transport.buildPlaceOrderIx({
    owner: account,
    signerPubkey: account,
    marketId: market.marketId,
    side,
    orderType: 0,
    tif: 0,
    reduceOnly: false,
    leverage,
    isCross: true,
    limitPrice: 0,
    sizeBase,
    oraclePrice: oraclePx,
    oracleConf
  });

  let blockhashObj = { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 0n };
  try {
    blockhashObj = await transport.fetchLatestBlockhash(false);
  } catch {
    // offline fallback
  }

  const msg = await transport.buildTransactionMessage({
    feePayer: account,
    instructions: [ix],
    computeUnitLimit: 36_000,
    microLamports: 1_500,
    blockhash: blockhashObj
  });
  const transaction = transport.compileToBase64(msg);

  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...actionHeaders },
    body: {
      transaction,
      message: ref.length >= 8
        ? `Copy-Trade (${ref.slice(0, 4)}...${ref.slice(-4)}): ${sideStr} $${sizeUsd} ${market.pair} (${leverage}x) on Bitmae`
        : `${sideStr} $${sizeUsd} ${market.pair} (${leverage}x) on Bitmae (${transport.config.label})`
    }
  };
}

export async function handlePublicConfigGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || '').trim();
    const [cfg, compliancePolicy] = await Promise.all([getPlatformConfig(env), getCompliancePolicy(env)]);
    const isAdmin = wallet ? isAdminWallet(wallet, env) : false;
    const userFeeProfile = wallet ? await resolveUserFeeProfile(env, wallet).catch(() => null) : null;
    return {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'Cache-Control': wallet ? CACHE_PRIVATE : CACHE_MED,
        ...CORS_HEADERS
      },
      body: {
        ok: true,
        ...cfg,
        compliancePolicy,
        isAdmin,
        ...(userFeeProfile ? { userFeeProfile } : {})
      }
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load public platform config' }
    };
  }
}

export async function handleLeaderboardGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = url.searchParams.get('wallet') || '';
    const res = await getLeaderboard(env, {
      window: url.searchParams.get('window') || '7d',
      sort: url.searchParams.get('sort') || 'points',
      wallet,
      limit: Number(url.searchParams.get('limit') || 50)
    });
    return {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'Cache-Control': wallet ? CACHE_PRIVATE : CACHE_MED,
        ...CORS_HEADERS
      },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to fetch leaderboard' }
    };
  }
}

export async function handleLeaderboardSyncPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'lb-sync', 30, 60_000, origin);
  if (guard) return guard;
  try {
    const wallet = String(bodyJson?.wallet || '').trim();
    const handle = String(bodyJson?.handle || '').trim();
    const trader = await syncTraderStats(env, wallet, { handle });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, trader }
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to sync trader stats' }
    };
  }
}

export async function handleReferralsMeGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || url.searchParams.get('owner') || '').trim();
    const dash = await getReferralDashboard(env, wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: dash
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load referral stats' }
    };
  }
}

export async function handleReferralsBindPost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'bind_referral'
    });
    const payload = bodyJson?.payload || bodyJson || {};
    const dash = await bindReferral(env, {
      wallet,
      referrerWallet: payload?.referrerWallet
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: dash
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to bind referral code' }
    };
  }
}

export async function handleFeedGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const res = await listFeedPosts(env, {
      marketId: url.searchParams.get('market') || '',
      parentId: url.searchParams.get('parentId') || '',
      wallet: url.searchParams.get('wallet') || '',
      sort: url.searchParams.get('sort') || 'latest',
      verifiedOnly: url.searchParams.get('verifiedOnly') === '1' || url.searchParams.get('verifiedOnly') === 'true',
      limit: Number(url.searchParams.get('limit') || 30)
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load community feed' }
    };
  }
}

export async function handleFeedPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'feed-post', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'create_post'
    });
    const res = await createFeedPost(env, {
      wallet,
      ...(bodyJson?.payload || bodyJson || {})
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to publish post' }
    };
  }
}

export async function handleFeedLikePost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'feed-like', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'like_post'
    });
    const payload = bodyJson?.payload || bodyJson || {};
    const res = await toggleFeedLike(env, {
      wallet,
      postId: payload?.postId
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to toggle like' }
    };
  }
}

export async function handleFeedDelete(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'feed-del', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'delete_post'
    });
    const payload = bodyJson?.payload || bodyJson || {};
    const res = await deleteFeedPost(env, {
      wallet,
      postId: payload?.postId,
      isAdmin: isAdminWallet(wallet, env)
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to delete post' }
    };
  }
}

export async function handleAdminOverviewGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || '').trim();
    if (!isAdminWallet(wallet, env)) {
      return {
        status: 403,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Wallet is not authorized for platform admin access.' }
      };
    }
    const overview = await getAdminOverview(env);
    let builderMetrics = null;
    if (overview?.config?.builderCode) {
      builderMetrics = await fetchPacificaBuilderHistory(overview.config.builderCode, {
        limit: 100,
        apiUrl: env?.PACIFICA_API_URL,
        apiKey: env?.PACIFICA_API_KEY,
        timeoutMs: 4000
      });
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: { ...overview, builderMetrics }
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load admin overview' }
    };
  }
}

export async function handleAdminFeeAtasGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || '').trim();
    if (!isAdminWallet(wallet, env)) {
      return {
        status: 403,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Wallet is not authorized for platform admin access.' }
      };
    }

    const rawTreasury = String(url.searchParams.get('treasury') || '').trim();
    const rawPreset = String(url.searchParams.get('preset') || 'core').trim().toLowerCase();
    const preset = rawPreset === 'all' || rawPreset === 'stocks' ? rawPreset : 'core';

    const cfg = await getPlatformConfig(env);
    const resolvedTreasury = String(
      rawTreasury || cfg?.swapFeeWallet || env?.BITMAE_SWAP_FEE_WALLET || env?.BITMAE_BUILDER_WALLET || wallet
    ).trim();

    if (!isValidSolanaPubkey(resolvedTreasury)) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Valid Solana treasury public key is required.' }
      };
    }

    const { rpcPool } = resolveClusterRpcUrl('mainnet-beta', env);
    const out = await fetchTreasuryFeeAtaStatus(rpcPool, resolvedTreasury, { preset });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: {
        ...out,
        configuredSwapFeeWallet: cfg?.swapFeeWallet || ''
      }
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to inspect treasury fee ATAs' }
    };
  }
}

export async function handleAdminConfigPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'admin', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const wallet = await verifySignedWalletAction({
      wallet: bodyJson?.wallet,
      action: 'admin_config',
      timestamp: bodyJson?.timestamp,
      signature: bodyJson?.signature,
      payload: bodyJson?.payload || {}
    }, env);
    const config = await savePlatformConfig(env, bodyJson?.payload || {}, wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, config }
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to save platform config' }
    };
  }
}

export async function handleAdminCompliancePolicyPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'admin', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const wallet = await verifySignedWalletAction({
      wallet: bodyJson?.wallet,
      action: 'admin_compliance_policy',
      timestamp: bodyJson?.timestamp,
      signature: bodyJson?.signature,
      payload: bodyJson?.payload || {}
    }, env);
    const compliancePolicy = await saveCompliancePolicy(env, bodyJson?.payload || {}, wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, compliancePolicy }
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to update compliance policy' }
    };
  }
}

export async function handleAdminAccountKycPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'admin', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const wallet = await verifySignedWalletAction({
      wallet: bodyJson?.wallet,
      action: 'admin_account_kyc',
      timestamp: bodyJson?.timestamp,
      signature: bodyJson?.signature,
      payload: bodyJson?.payload || {}
    }, env);
    const payload = bodyJson?.payload || {};
    const profile = await adminUpdateAccountCompliance(env, {
      adminWallet: wallet,
      targetWallet: payload.targetWallet,
      kycTier: payload.kycTier,
      kycStatus: payload.kycStatus,
      provider: payload.provider,
      jurisdictionCountry: payload.jurisdictionCountry,
      attestationPda: payload.attestationPda,
      externalRefId: payload.externalRefId
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: profile
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to update account compliance status' }
    };
  }
}

// ---------------------------------------------------------------------------
// Spot Terminal Handlers (Crypto + Tokenized xStocks + Limit + DCA)
// ---------------------------------------------------------------------------

export function resetSpotCachesForTests() {
  spotCatalogCache = { ts: 0, data: null };
  spotDynamicCache = { ts: 0, data: [] };
  globalStockCatalogCache = { ts: 0, data: [] };
  spotStocksScopeCache.clear();
  pacificaInfoCache = { ts: 0, data: null };
  mergedPerpMarketsCache = { ts: 0, markets: null };
  candlesCache.clear();
  bookCache.clear();
  tradesCache.clear();
  spotCandlesCache.clear();
  spotSearchCache.clear();
  spotBalancesCache.clear();
  balancesCache.clear();
  swapQuoteCache.clear();
  resetSpotEngineCachesForTests();
}

export async function handleSpotTokensGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const q = String(url.searchParams.get('q') || url.searchParams.get('query') || '').trim();
    const scope = String(url.searchParams.get('scope') || '').trim().toLowerCase();
    const mintsParam = String(url.searchParams.get('mints') || '').trim();
    const refresh = url.searchParams.get('refresh') === '1';
    const apiKey = String(env?.JUPITER_API_KEY || '').trim();

    if (scope === 'stocks') {
      const rawRegion = String(url.searchParams.get('region') || 'ALL').trim().toUpperCase();
      const region = ['ALL', 'US', 'PRE_IPO', 'HK', 'GLOBAL'].includes(rawRegion) ? rawRegion : 'ALL';
      const tradableOnly = url.searchParams.get('tradableOnly') === '1';
      const defaultLimit = region === 'ALL' || region === 'US' ? 250 : 150;
      const limitParam = Math.min(400, Math.max(20, Math.round(Number(url.searchParams.get('limit') || defaultLimit))));
      const scopeKey = `${region}:${tradableOnly ? 1 : 0}:${limitParam}`;

      if (!refresh) {
        const sHit = spotStocksScopeCache.get(scopeKey);
        if (sHit && Date.now() - sHit.ts <= 60_000) {
          return {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
              ...CORS_HEADERS
            },
            body: sHit.data
          };
        }
      }

      const payload = await singleFlight(
        refresh ? `spot-stocks-scope-refresh:${scopeKey}:${Date.now()}` : `spot-stocks-scope:${scopeKey}`,
        async () => {
          const reuseDyn = !refresh && spotDynamicCache.data?.length > 0 && Date.now() - spotDynamicCache.ts <= 60_000;
          const [officialRes, dynRes] = await Promise.allSettled([
            getCachedGlobalStocks({ refresh }),
            reuseDyn ? Promise.resolve(spotDynamicCache.data) : fetchDynamicSpotCatalog({ apiKey, limit: 50 })
          ]);
          const officialStocks = officialRes.status === 'fulfilled' && Array.isArray(officialRes.value) ? officialRes.value : [];
          const discovered = dynRes.status === 'fulfilled' && Array.isArray(dynRes.value) ? dynRes.value : [];
          if (!reuseDyn && discovered.length > 0) {
            spotDynamicCache = { ts: Date.now(), data: discovered };
          }

          const cachedCatalogByMint = new Map();
          for (const row of Array.isArray(spotCatalogCache.data?.tokens) ? spotCatalogCache.data.tokens : []) {
            if (row?.mint) cachedCatalogByMint.set(row.mint, row);
          }

          const discByMint = new Map();
          for (const d of discovered) {
            if (d?.mint && !discByMint.has(d.mint)) discByMint.set(d.mint, d);
          }
          const staticStocks = SPOT_TOKEN_CATALOG.filter((t) => t.assetClass === 'stock');
          const staticByMint = new Map(staticStocks.map((t) => [t.mint, t]));

          const universeByMint = new Map();
          // 1) Official global xStocks catalog (US + HKEX + UK/EU)
          for (const off of officialStocks) {
            if (!off?.mint) continue;
            const disc = discByMint.get(off.mint);
            const cachedTok = cachedCatalogByMint.get(off.mint);
            const st = staticByMint.get(off.mint);
            const liq = Number(disc?.liquidity || cachedTok?.liquidity || 0);
            const usdPrice = disc?.usdPrice ?? cachedTok?.usdPrice ?? st?.initialPrice ?? null;
            const hasLiq = liq > 0;
            const isPreLaunch = Boolean(!hasLiq && !st);
            const isLowLiquidity = Boolean(hasLiq && liq < 5000);
            universeByMint.set(off.mint, {
              ...off,
              ...(st || {}),
              underlyingTicker: off.underlyingTicker || st?.underlyingTicker || '',
              yahooTicker: off.yahooTicker || st?.yahooTicker || '',
              stockRegion: off.stockRegion || st?.stockRegion || 'US',
              exchangeCode: off.exchangeCode || st?.exchangeCode || 'US',
              exchangeCountry: off.exchangeCountry || '',
              marketOpenNow: off.marketOpenNow ?? null,
              tradingHoursMode: off.tradingHoursMode || '',
              isTradingHalted: Boolean(off.isTradingHalted),
              usdPrice,
              priceChange24h: disc?.priceChange24h ?? cachedTok?.priceChange24h ?? null,
              volume24h: disc?.volume24h ?? cachedTok?.volume24h ?? null,
              mcap: disc?.mcap ?? cachedTok?.mcap ?? null,
              liquidity: liq,
              holderCount: disc?.holderCount ?? null,
              isTrending: Boolean(disc?.isTrending || cachedTok?.isTrending),
              trendingRank: disc?.trendingRank ?? cachedTok?.trendingRank ?? null,
              audit: disc?.audit ?? cachedTok?.audit ?? null,
              logoUrl: disc?.logoUrl || off.logoUrl || cachedTok?.logoUrl || '',
              isVerified: true,
              isPreLaunch,
              isTradable: !isPreLaunch,
              isLowLiquidity,
              dynamicDiscovered: !st
            });
          }

          // 2) Ensure static curated US stocks are always present even if upstream xStocks API is down
          for (const st of staticStocks) {
            if (universeByMint.has(st.mint)) continue;
            const disc = discByMint.get(st.mint);
            const cachedTok = cachedCatalogByMint.get(st.mint);
            const liq = Number(disc?.liquidity || cachedTok?.liquidity || 0);
            universeByMint.set(st.mint, {
              ...st,
              usdPrice: disc?.usdPrice ?? cachedTok?.usdPrice ?? st.initialPrice ?? null,
              priceChange24h: disc?.priceChange24h ?? cachedTok?.priceChange24h ?? null,
              volume24h: disc?.volume24h ?? cachedTok?.volume24h ?? null,
              mcap: disc?.mcap ?? cachedTok?.mcap ?? null,
              liquidity: liq,
              isTrending: Boolean(disc?.isTrending || cachedTok?.isTrending),
              trendingRank: disc?.trendingRank ?? cachedTok?.trendingRank ?? null,
              logoUrl: disc?.logoUrl || cachedTok?.logoUrl || '',
              isVerified: true,
              isPreLaunch: false,
              isTradable: true,
              isLowLiquidity: Boolean(liq > 0 && liq < 5000),
              dynamicDiscovered: false
            });
          }

          // 3) Merge live PreStocks (OPENAI, ANTHROPIC, ANDURIL, etc.) and Backpack equities not in xStocks API
          for (const disc of discovered) {
            if (!disc?.mint || disc.assetClass !== 'stock' || !disc.isVerified || universeByMint.has(disc.mint)) continue;
            const liq = Number(disc.liquidity || 0);
            universeByMint.set(disc.mint, {
              ...disc,
              stockRegion: disc.stockRegion || 'US',
              exchangeCode: disc.exchangeCode || (disc.stockRegion === 'PRE_IPO' ? 'PRE-IPO' : 'US'),
              isPreLaunch: Boolean(liq <= 0 && !(Number(disc.usdPrice || 0) > 0)),
              isTradable: Boolean(liq > 0 || Number(disc.usdPrice || 0) > 0),
              isLowLiquidity: Boolean(liq > 0 && liq < 5000),
              dynamicDiscovered: true
            });
          }

          const allStocks = Array.from(universeByMint.values());
          const counts = {
            ALL: allStocks.length,
            US: 0,
            PRE_IPO: 0,
            HK: 0,
            GLOBAL: 0,
            tradableCount: 0
          };
          for (const s of allStocks) {
            const reg = s.stockRegion || 'US';
            if (counts[reg] !== undefined) counts[reg]++;
            if (Number(s.liquidity || 0) >= 5000 || !s.dynamicDiscovered) counts.tradableCount++;
          }

          let filtered = allStocks.filter((s) => {
            if (region !== 'ALL' && (s.stockRegion || 'US') !== region) return false;
            if (tradableOnly && !(Number(s.liquidity || 0) >= 5000 || !s.dynamicDiscovered)) return false;
            return true;
          });

          filtered.sort((a, b) => {
            const aLiq = Number(a.liquidity || 0);
            const bLiq = Number(b.liquidity || 0);
            const aTier = aLiq >= 5000 || !a.dynamicDiscovered ? 3 : aLiq > 0 ? 2 : 1;
            const bTier = bLiq >= 5000 || !b.dynamicDiscovered ? 3 : bLiq > 0 ? 2 : 1;
            if (aTier !== bTier) return bTier - aTier;
            if (aTier >= 2) {
              if (bLiq !== aLiq) return bLiq - aLiq;
            }
            const aFeat = FEATURED_HK_SYMBOLS.has(String(a.symbol || '').toUpperCase()) ? 1 : 0;
            const bFeat = FEATURED_HK_SYMBOLS.has(String(b.symbol || '').toUpperCase()) ? 1 : 0;
            if (aFeat !== bFeat) return bFeat - aFeat;
            return String(a.symbol || '').localeCompare(String(b.symbol || ''));
          });

          const sliced = filtered.slice(0, limitParam);

          // Backfill reference stockData prices for first 15 visible pre-launch tokens (single chunk to stay inside rate limits)
          if (region === 'HK' || sliced.length <= 120) {
            const missingPxMints = sliced
              .filter((t) => t.isPreLaunch && !(Number(t.usdPrice || 0) > 0))
              .map((t) => t.mint)
              .slice(0, 15);
            if (missingPxMints.length > 0) {
              try {
                const pxMap = await fetchSpotTokenPrices(missingPxMints, { apiKey });
                for (const tok of sliced) {
                  const px = pxMap?.[tok.mint];
                  if (!px) continue;
                  if (px.usdPrice > 0) tok.usdPrice = px.usdPrice;
                  if (tok.mcap === null && px.mcap) tok.mcap = px.mcap;
                  if (px.hasStockOraclePrice) tok.hasStockOraclePrice = true;
                }
              } catch {
                // keep rows even if oracle price backfill fails
              }
            }
          }

          return {
            ok: true,
            scope: 'stocks',
            region,
            tradableOnly,
            fetchedAt: Date.now(),
            counts,
            totalCount: filtered.length,
            tokens: sliced
          };
        }
      );

      if (Array.isArray(payload?.tokens) && payload.tokens.length > 0 && payload.counts?.PRE_IPO > 0) {
        if (spotStocksScopeCache.size >= 20) {
          const oldest = spotStocksScopeCache.keys().next().value;
          if (oldest) spotStocksScopeCache.delete(oldest);
        }
        spotStocksScopeCache.set(scopeKey, { ts: Date.now(), data: payload });
      }

      return {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
          ...CORS_HEADERS
        },
        body: payload
      };
    }

    if (mintsParam) {
      const mints = Array.from(
        new Set(
          mintsParam
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
        )
      ).slice(0, 30);
      const byMint =
        mints.length > 0
          ? await singleFlight(`spot-mints:${mints.join(',')}`, () =>
              enrichSpotTokensByMints(mints, { apiKey })
            )
          : {};
      const tokens = Object.values(byMint || {});
      return {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'Cache-Control': tokens.length > 0 ? CACHE_FAST : CACHE_PRIVATE,
          ...CORS_HEADERS
        },
        body: { ok: true, fetchedAt: Date.now(), tokens, byMint: byMint || {} }
      };
    }

    if (q) {
      const sKey = q.toLowerCase();
      const sHit = spotSearchCache.get(sKey);
      if (sHit && Date.now() - sHit.ts <= 15_000) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_SLOW, ...CORS_HEADERS },
          body: sHit.data
        };
      }
      const body = await singleFlight(`spot-search:${sKey}`, async () => {
        const officialStocks = await getCachedGlobalStocks();
        const results = await searchSpotTokens(q, { apiKey, officialStocks });
        const payload = { ok: true, query: q, tokens: results };
        if (results.length > 0) {
          if (spotSearchCache.size >= 50) {
            const oldest = spotSearchCache.keys().next().value;
            if (oldest) spotSearchCache.delete(oldest);
          }
          spotSearchCache.set(sKey, { ts: Date.now(), data: payload });
        }
        return payload;
      });
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'Cache-Control': body.tokens.length > 0 ? CACHE_SLOW : CACHE_PRIVATE, ...CORS_HEADERS },
        body
      };
    }

    const now = Date.now();
    if (!refresh && spotCatalogCache.data && now - spotCatalogCache.ts <= 10_000) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_MED, ...CORS_HEADERS },
        body: spotCatalogCache.data
      };
    }

    const { payload, liveCount, dynamicFreshCount } = await singleFlight(
      refresh ? `spot-catalog-refresh-${now}` : 'spot-catalog',
      async () => {
        const reuseDyn = !refresh && spotDynamicCache.data?.length > 0 && Date.now() - spotDynamicCache.ts <= 60_000;
        const [priceRes, dynRes] = await Promise.allSettled([
          fetchSpotTokenPrices(SPOT_TOKEN_CATALOG.map((t) => t.mint), { apiKey }),
          reuseDyn
            ? Promise.resolve(spotDynamicCache.data)
            : fetchDynamicSpotCatalog({ apiKey, limit: 50 })
        ]);

      const priceMap = priceRes.status === 'fulfilled' && priceRes.value ? priceRes.value : {};
      const discovered = dynRes.status === 'fulfilled' && Array.isArray(dynRes.value) ? dynRes.value : [];
      if (!reuseDyn && discovered.length > 0) {
        spotDynamicCache = { ts: Date.now(), data: discovered };
      }

      const tokens = mergeDynamicSpotCatalog(SPOT_TOKEN_CATALOG, discovered, priceMap, { maxTotal: 160 });
      const fetchedAt = Date.now();
      return {
        liveCount: Object.keys(priceMap).length,
        dynamicFreshCount: discovered.length,
        payload: {
          ok: true,
          fetchedAt,
          curatedCount: SPOT_TOKEN_CATALOG.length,
          dynamicCount: Math.max(0, tokens.length - SPOT_TOKEN_CATALOG.length),
          totalCount: tokens.length,
          tokens
        }
      };
    });

    if (liveCount > 0 || dynamicFreshCount > 0) {
      spotCatalogCache = { ts: payload.fetchedAt, data: payload };
    }

    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_MED, ...CORS_HEADERS },
      body: payload
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load spot token catalog' }
    };
  }
}

export async function handleSpotCandlesGet(reqUrl, origin) {
  try {
    const url = new URL(reqUrl, origin);
    const mintOrSym = String(url.searchParams.get('mint') || 'NVDAx').trim();
    const known = findSpotToken(mintOrSym);
    const mint = known?.mint || mintOrSym;
    const rawInt = url.searchParams.get('interval') || '1h';
    const interval = VALID_CANDLE_INTERVALS.has(rawInt) ? rawInt : '1h';
    const limit = Math.min(500, Math.max(20, Math.round(Number(url.searchParams.get('limit') || 120))));
    const rawBefore = Math.floor(Number(url.searchParams.get('before') || 0));
    const beforeSec = Number.isFinite(rawBefore) && rawBefore > 0 ? rawBefore : 0;
    const hintSymbol = String(url.searchParams.get('symbol') || '').trim().slice(0, 24);
    const hintName = String(url.searchParams.get('name') || '').trim().slice(0, 80);
    const hintTicker = String(url.searchParams.get('ticker') || '').trim().slice(0, 16);
    const key = `${mint}:${interval}:${limit}:${beforeSec}:${!known && hintSymbol ? hintSymbol.toUpperCase() : ''}:${!known && hintTicker ? hintTicker.toUpperCase() : ''}`;
    const now = Date.now();
    const cacheTtlMs = beforeSec > 0 ? 300_000 : 30_000;

    const hit = spotCandlesCache.get(key);
    if (hit && now - hit.ts <= cacheTtlMs) {
      return {
        status: 200,
        headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_SLOW, ...CORS_HEADERS },
        body: hit.data
      };
    }

    const payload = await singleFlight(`spot-candles:${key}`, async () => {
      const res = await fetchSpotTokenCandles(mint, interval, limit, {
        ...(beforeSec > 0 ? { before: beforeSec } : {}),
        ...(hintSymbol ? { symbol: hintSymbol } : {}),
        ...(hintName ? { name: hintName } : {}),
        ...(hintTicker ? { ticker: hintTicker } : {})
      });
      return { ok: true, mint, interval, before: beforeSec || undefined, ...res };
    });
    const hasCandles = Array.isArray(payload?.candles) && payload.candles.length > 0;
    if (hasCandles) {
      if (spotCandlesCache.size >= 80) {
        const oldest = spotCandlesCache.keys().next().value;
        if (oldest) spotCandlesCache.delete(oldest);
      }
      spotCandlesCache.set(key, { ts: Date.now(), data: payload });
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': hasCandles ? CACHE_SLOW : CACHE_PRIVATE, ...CORS_HEADERS },
      body: payload
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load spot candles' }
    };
  }
}

export async function handleSpotBalancesGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || url.searchParams.get('owner') || '').trim();
    const cluster = url.searchParams.get('cluster') === 'devnet' ? 'devnet' : 'mainnet-beta';
    const refresh = url.searchParams.get('refresh') === '1';
    const cacheKey = `${cluster}:${wallet}`;
    if (wallet && !refresh) {
      const hit = spotBalancesCache.get(cacheKey);
      if (hit && Date.now() - hit.ts <= 4000) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
          body: hit.data
        };
      }
    }
    const { rpcPool } = resolveClusterRpcUrl(cluster, env);
    const apiKey = String(env?.JUPITER_API_KEY || '').trim();
    const load = async () => {
      const out = await fetchWalletSpotBalances(rpcPool, wallet, { apiKey, enrichUnknown: true });
      const body = { ok: true, cluster, ...out };
      if (wallet) {
        if (spotBalancesCache.size >= 80) {
          const oldest = spotBalancesCache.keys().next().value;
          if (oldest) spotBalancesCache.delete(oldest);
        }
        spotBalancesCache.set(cacheKey, { ts: Date.now(), data: body });
      }
      return body;
    };
    const body = wallet && !refresh ? await singleFlight(`spot-bal:${cacheKey}`, load) : await load();
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to fetch wallet spot balances' }
    };
  }
}

export async function handleSpotLimitOrdersGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const user = String(url.searchParams.get('wallet') || url.searchParams.get('user') || '').trim();
    const orderStatus = url.searchParams.get('status') || url.searchParams.get('orderStatus') || 'active';
    const page = Number(url.searchParams.get('page') || 1);
    const res = await fetchSpotLimitOrders({
      user,
      orderStatus,
      page,
      apiKey: String(env?.JUPITER_API_KEY || '').trim()
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to fetch spot limit orders' }
    };
  }
}

export async function handleSpotLimitCreatePost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const maker = String(bodyJson?.maker || bodyJson?.userPublicKey || bodyJson?.wallet || '').trim();
    const productKey = detectSpotComplianceProduct(bodyJson?.inputMint, bodyJson?.outputMint);
    await checkProductCompliance(env, {
      wallet: maker,
      productKey,
      countryHeader: getHeader(reqHeaders, 'cf-ipcountry')
    });
    const feeCfg = await resolveSwapFeeEnv(env, maker);
    const out = await buildSpotLimitOrderTx({
      maker,
      payer: bodyJson?.payer || maker,
      inputMint: bodyJson?.inputMint,
      outputMint: bodyJson?.outputMint,
      makingAmount: bodyJson?.makingAmount,
      takingAmount: bodyJson?.takingAmount,
      expiredAt: bodyJson?.expiredAt || null,
      feeWallet: feeCfg.feeWallet,
      feeBps: feeCfg.feeBps,
      apiKey: feeCfg.apiKey
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to build spot limit order' }
    };
  }
}

export async function handleSpotLimitCancelPost(bodyJson = {}, env = {}) {
  try {
    const out = await buildCancelSpotLimitOrderTx({
      maker: bodyJson?.maker || bodyJson?.wallet,
      order: bodyJson?.order || bodyJson?.orderKey,
      apiKey: String(env?.JUPITER_API_KEY || '').trim()
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to cancel spot limit order' }
    };
  }
}

export async function handleSpotDcaOrdersGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const user = String(url.searchParams.get('wallet') || url.searchParams.get('user') || '').trim();
    const orderStatus = url.searchParams.get('status') || url.searchParams.get('orderStatus') || 'active';
    const page = Number(url.searchParams.get('page') || 1);
    const res = await fetchSpotDcaOrders({
      user,
      orderStatus,
      page,
      apiKey: String(env?.JUPITER_API_KEY || '').trim()
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: res
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to fetch recurring DCA plans' }
    };
  }
}

export async function handleSpotDcaCreatePost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const user = String(bodyJson?.user || bodyJson?.userPublicKey || bodyJson?.wallet || '').trim();
    const productKey = detectSpotComplianceProduct(bodyJson?.inputMint, bodyJson?.outputMint);
    await checkProductCompliance(env, {
      wallet: user,
      productKey,
      countryHeader: getHeader(reqHeaders, 'cf-ipcountry')
    });
    const out = await buildSpotDcaCreateTx({
      user,
      inputMint: bodyJson?.inputMint,
      outputMint: bodyJson?.outputMint,
      inAmount: bodyJson?.inAmount,
      numberOfOrders: bodyJson?.numberOfOrders,
      intervalSec: bodyJson?.intervalSec,
      minPrice: bodyJson?.minPrice ?? null,
      maxPrice: bodyJson?.maxPrice ?? null,
      startAt: bodyJson?.startAt ?? null,
      apiKey: String(env?.JUPITER_API_KEY || '').trim()
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to create recurring DCA plan' }
    };
  }
}

export async function handleSpotDcaCancelPost(bodyJson = {}, env = {}) {
  try {
    const out = await buildSpotDcaCancelTx({
      user: bodyJson?.user || bodyJson?.wallet,
      order: bodyJson?.order || bodyJson?.orderKey,
      apiKey: String(env?.JUPITER_API_KEY || '').trim()
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to cancel recurring DCA plan' }
    };
  }
}

async function fetchConfirmedTransaction(txSignature, rpcPool = []) {
  const urls = Array.isArray(rpcPool) && rpcPool.length > 0 ? rpcPool : ['https://api.mainnet-beta.solana.com'];
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: 'spot-fill-verify',
    method: 'getTransaction',
    params: [txSignature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    for (const rpcUrl of urls) {
      try {
        const res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payload
        });
        if (!res.ok) continue;
        const json = await res.json();
        if (json?.result) return json.result;
      } catch {
        // try next RPC in pool
      }
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  return null;
}

export async function handleSpotRecordFillPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'spot-fill', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const wallet = String(bodyJson?.wallet || bodyJson?.userPublicKey || '').trim();
    const txSignature = String(bodyJson?.txSignature || bodyJson?.signature || '').trim();
    const inputMint = String(bodyJson?.inputMint || '').trim();
    const outputMint = String(bodyJson?.outputMint || '').trim();
    const notionalUsd = Number(bodyJson?.notionalUsd || 0);
    const feeBps = Number(bodyJson?.feeBps ?? 0);

    if (!isValidSolanaPubkey(wallet)) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Valid Solana wallet address is required.' }
      };
    }

    let sigBytesLen = 0;
    try {
      sigBytesLen = base58ToBytes(txSignature, 64).length;
    } catch {
      sigBytesLen = 0;
    }
    if (!txSignature || sigBytesLen !== 64) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Valid 64-byte Base58 txSignature is required.' }
      };
    }
    if (!Number.isFinite(notionalUsd) || notionalUsd <= 0) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Positive notionalUsd is required.' }
      };
    }

    const { rpcPool } = resolveClusterRpcUrl('mainnet-beta', env);
    const txResult = await fetchConfirmedTransaction(txSignature, rpcPool);
    if (!txResult) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Swap transaction not confirmed on Solana Mainnet yet.' }
      };
    }
    if (txResult?.meta?.err !== null) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Swap transaction failed on-chain and cannot be credited.' }
      };
    }

    const msg = txResult?.transaction?.message || {};
    const accountKeys = Array.isArray(msg.accountKeys) ? msg.accountKeys : [];
    const signerMatched = accountKeys.some(
      (k) => k === wallet || (typeof k === 'object' && k?.pubkey === wallet && k?.signer !== false)
    );
    if (!signerMatched) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Connected wallet is not a verified signer on this transaction.' }
      };
    }

    const out = await recordSpotSwapFill(env, {
      wallet,
      txSignature,
      inputMint,
      outputMint,
      notionalUsd,
      feeBps
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to record spot swap fill' }
    };
  }
}

export async function handleSpotSwapsGet(requestUrl, origin = 'http://localhost', env = {}) {
  try {
    const url = new URL(requestUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || '').trim();
    const limit = Number(url.searchParams.get('limit') || 100);
    if (!isValidSolanaPubkey(wallet)) {
      return {
        status: 400,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Valid Solana wallet address is required.' }
      };
    }
    const swaps = await listSpotSwaps(env, { wallet, limit });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, wallet, swaps }
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load spot swap history' }
    };
  }
}

// ---------------------------------------------------------------------------
// Unified DeFi / CeDeFi Account Handlers
// ---------------------------------------------------------------------------

export async function handleAccountMeGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || url.searchParams.get('owner') || '').trim();
    const profile = await getAccountProfile(env, wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: profile
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load account profile' }
    };
  }
}

export async function handleAccountSessionPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'session-login', 30, 60_000, origin);
  if (guard) return guard;
  try {
    const out = await createSiwsSession(env, {
      wallet: bodyJson?.wallet,
      timestamp: bodyJson?.timestamp,
      signature: bodyJson?.signature,
      payload: bodyJson?.payload || {}
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 401,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'SIWS login failed' }
    };
  }
}

export async function handleAccountSessionRevokePost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const out = await revokeSiwsSession(env, {
      reqHeaders,
      bodyJson,
      revokeAll: Boolean(bodyJson?.revokeAll || bodyJson?.payload?.revokeAll)
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to revoke session' }
    };
  }
}

export async function handleAccountProfilePost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'update_profile'
    });
    const payload = bodyJson?.payload || bodyJson || {};
    const profile = await updateAccountProfile(env, {
      wallet,
      handle: payload.handle,
      jurisdictionCountry: payload.jurisdictionCountry
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: profile
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to update account profile' }
    };
  }
}

export async function handleAccountWalletLinkPost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'link_wallet_primary'
    });
    const payload = bodyJson?.payload || bodyJson || {};
    const profile = await linkSecondaryWallet(env, {
      primaryWallet: wallet,
      secondaryWallet: payload.secondaryWallet,
      secondaryTimestamp: payload.secondaryTimestamp,
      secondarySignature: payload.secondarySignature,
      label: payload.label,
      custodyType: payload.custodyType
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: profile
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to link wallet' }
    };
  }
}

export async function handleAccountWalletUnlinkPost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'unlink_wallet'
    });
    const payload = bodyJson?.payload || bodyJson || {};
    const profile = await unlinkSecondaryWallet(env, {
      wallet,
      targetWallet: payload.targetWallet
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: profile
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to unlink wallet' }
    };
  }
}

export async function handleAccountComplianceRequestPost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const { wallet } = await verifyAuthOrSignedAction(env, {
      reqHeaders,
      bodyJson,
      action: 'request_compliance'
    });
    const payload = bodyJson?.payload || bodyJson || {};
    const profile = await submitComplianceRequest(env, {
      wallet,
      provider: payload.provider,
      targetTier: payload.targetTier,
      jurisdictionCountry: payload.jurisdictionCountry,
      attestationPda: payload.attestationPda,
      externalRefId: payload.externalRefId
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: profile
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to submit compliance attestation request' }
    };
  }
}

export async function handleAccountComplianceWebhookPost(rawBody = '', env = {}, reqHeaders = {}) {
  try {
    const sigHeader =
      getHeader(reqHeaders, 'x-bitmae-webhook-signature') ||
      getHeader(reqHeaders, 'x-hub-signature-256') ||
      getHeader(reqHeaders, 'x-payload-digest');
    const profile = await processComplianceWebhook(env, { rawBody, signatureHeader: sigHeader });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: profile
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Compliance webhook verification failed' }
    };
  }
}

// ---------------------------------------------------------------------------
// Waitlist & Invite-Code Access Gate Handlers
// ---------------------------------------------------------------------------

export async function handleWaitlistStatsGet(env = {}) {
  try {
    const out = await getWaitlistStats(env);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_FAST, ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load waitlist status' }
    };
  }
}

export async function handleWaitlistJoinPost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const ip = resolveClientIp(reqHeaders);
    if (!checkRateBucket(waitlistRateBuckets, `join:${ip}`, 30, 60_000)) {
      return {
        status: 429,
        headers: { 'content-type': 'application/json', 'Retry-After': '60', ...CORS_HEADERS },
        body: { ok: false, error: 'Too many waitlist submissions. Try again shortly.' }
      };
    }
    const out = await joinWaitlist(env, bodyJson || {});
    let emailDelivery = null;
    if (!out?.alreadyRegistered && out?.entry?.email) {
      emailDelivery = await sendWaitlistConfirmationEmail(env, {
        to: out.entry.email,
        position: out.position,
        priorityScore: out.entry.priorityScore,
        referralCode: out.referralCode,
        role: out.entry.role,
        monthlyVolumeBand: out.entry.monthlyVolumeBand
      });
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ...out, emailDelivery }
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to join waitlist' }
    };
  }
}

export async function handleWaitlistVerifyCodePost(bodyJson = {}, env = {}, reqHeaders = {}) {
  try {
    const ip = resolveClientIp(reqHeaders);
    if (!checkRateBucket(waitlistRateBuckets, `verify:${ip}`, 25, 60_000)) {
      return {
        status: 429,
        headers: { 'content-type': 'application/json', 'Retry-After': '60', ...CORS_HEADERS },
        body: { ok: false, error: 'Too many verification attempts. Please wait a minute.' }
      };
    }
    const out = await verifyInviteCode(env, {
      code: bodyJson?.code,
      wallet: bodyJson?.wallet,
      email: bodyJson?.email
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to verify invite code' }
    };
  }
}

export async function handleWaitlistAccessGet(reqUrl, origin, env = {}, reqHeaders = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const passToken =
      getHeader(reqHeaders, 'x-bitmae-access-token') ||
      String(url.searchParams.get('token') || '').trim();
    const wallet =
      String(url.searchParams.get('wallet') || '').trim() ||
      getHeader(reqHeaders, 'x-bitmae-wallet');
    const out = await checkWaitlistAccess(env, { passToken, wallet });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to check access status' }
    };
  }
}

export async function handleAdminWaitlistGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || '').trim();
    if (!isAdminWallet(wallet, env)) {
      return {
        status: 403,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Wallet is not authorized for platform admin access.' }
      };
    }
    const out = await getAdminWaitlistOverview(env);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load admin waitlist overview' }
    };
  }
}

export async function handleAdminInviteCodePost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'admin', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const wallet = await verifySignedWalletAction({
      wallet: bodyJson?.wallet,
      action: 'admin_invite_code',
      timestamp: bodyJson?.timestamp,
      signature: bodyJson?.signature,
      payload: bodyJson?.payload || {}
    }, env);
    if (!isAdminWallet(wallet, env)) {
      return {
        status: 403,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Wallet is not authorized for platform admin access.' }
      };
    }
    const payload = bodyJson?.payload || {};
    const out = await adminManageInviteAccess(env, {
      actor: wallet,
      action: payload.action,
      payload
    });
    let emailDelivery = null;
    if (
      (payload.action === 'approve_applicant' || payload.action === 'resend_invite_email') &&
      out?.applicant?.email &&
      out?.inviteCode?.code
    ) {
      emailDelivery = await sendInviteApprovalEmail(env, {
        to: out.applicant.email,
        code: out.inviteCode.code,
        tierLabel: out.inviteCode.tierLabel || 'PRIME',
        position: out.applicant.position || 0
      });
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: emailDelivery ? { ...out, emailDelivery } : out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to manage waitlist & invite access' }
    };
  }
}

export async function handleNotificationsGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 40)));
    const out = await listPlatformNotifications(env, { limit, includeInactive: false });
    return {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
        ...CORS_HEADERS
      },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load notifications' }
    };
  }
}

export async function handleAdminNotificationsGet(reqUrl, origin, env = {}) {
  try {
    const url = new URL(reqUrl, origin);
    const wallet = String(url.searchParams.get('wallet') || '').trim();
    if (!isAdminWallet(wallet, env)) {
      return {
        status: 403,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Wallet is not authorized for platform admin access.' }
      };
    }
    const [notifOut, catalogState] = await Promise.all([
      listPlatformNotifications(env, { limit: 80, includeInactive: true }),
      getMarketCatalogState(env)
    ]);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'Cache-Control': CACHE_PRIVATE, ...CORS_HEADERS },
      body: {
        ...notifOut,
        catalogRows: catalogState.rows || [],
        webhooks: {
          telegramConfigured: Boolean(env?.TELEGRAM_BOT_TOKEN && env?.TELEGRAM_ADMIN_CHAT_ID),
          discordConfigured: Boolean(env?.DISCORD_WEBHOOK_URL)
        }
      }
    };
  } catch (err) {
    return {
      status: err?.status || 500,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to load admin notifications' }
    };
  }
}

export async function handleAdminNotificationsPost(bodyJson = {}, env = {}, reqHeaders = {}, origin = '') {
  const guard = enforceMutationGuard(reqHeaders, env, 'admin', 60, 60_000, origin);
  if (guard) return guard;
  try {
    const wallet = await verifySignedWalletAction({
      wallet: bodyJson?.wallet,
      action: 'admin_notifications',
      timestamp: bodyJson?.timestamp,
      signature: bodyJson?.signature,
      payload: bodyJson?.payload || {}
    }, env);
    if (!isAdminWallet(wallet, env)) {
      return {
        status: 403,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { ok: false, error: 'Wallet is not authorized for platform admin access.' }
      };
    }
    const payload = bodyJson?.payload || {};
    const out = await adminManageNotifications(env, {
      actor: wallet,
      action: payload.action,
      payload
    });
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: out
    };
  } catch (err) {
    return {
      status: err?.status || 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: err?.message || 'Failed to manage notifications' }
    };
  }
}
