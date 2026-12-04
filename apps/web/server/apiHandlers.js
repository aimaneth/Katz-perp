import {
  KATZ_MARKETS,
  KatzTransport,
  buildJupiterDecreaseTx,
  buildJupiterIncreaseTx,
  fetchGlobalTickerStats,
  fetchJupiterPoolInfo,
  fetchJupiterPositions,
  fetchJupiterTrades,
  fetchLiveOrderBook,
  fetchLiveRecentTrades,
  fetchMainnetVenueSnapshots,
  fetchMarketCandlesWithSource,
  fetchPythLatestPrices,
  fetchSolanaWalletBalances,
  findMarket,
  isLiveDeployedProgram,
  resolveActiveEngine
} from '@katz/sdk';

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,Accept-Encoding,x-katz-cluster,x-katz-wallet,x-katz-session-key,x-katz-max-notional,x-katz-max-leverage,x-katz-allowed-markets',
  'X-Action-Version': '2.1.3',
  'X-Blockchain-Ids': 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'
};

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
  'simulateTransaction',
  'sendTransaction'
]);

let venueCache = { ts: 0, data: null };
let pricesCache = { ts: 0, data: null };
const candlesCache = new Map();
const bookCache = new Map();
const tradesCache = new Map();
const poolInfoCache = new Map();

export function buildTransportFromEnv(env = {}) {
  const cluster = env.KATZ_CLUSTER || env.VITE_SOLANA_CLUSTER || 'devnet';
  return new KatzTransport(cluster, {
    katzCoreProgramId: env.KATZ_PROGRAM_ID || env.VITE_KATZ_PROGRAM_ID || '',
    katzMatcherProgramId: env.KATZ_MATCHER_PROGRAM_ID || env.VITE_KATZ_MATCHER_PROGRAM_ID || '',
    heliusApiKey: env.HELIUS_API_KEY || env.VITE_HELIUS_API_KEY || '',
    heliusRpcUrl: env.HELIUS_RPC_URL || env.VITE_HELIUS_RPC_URL || '',
    heliusSenderUrl: env.HELIUS_SENDER_URL || env.VITE_HELIUS_SENDER_URL || '',
    orbitflareRpcUrl: env.ORBITFLARE_RPC_URL || env.VITE_ORBITFLARE_RPC_URL || '',
    orbitflareWsUrl: env.ORBITFLARE_WS_URL || env.VITE_ORBITFLARE_WS_URL || '',
    orbitflareApiKey: env.ORBITFLARE_API_KEY || env.VITE_ORBITFLARE_API_KEY || '',
    orbitflareDevnetRpcUrl: env.ORBITFLARE_DEVNET_RPC_URL || env.VITE_ORBITFLARE_DEVNET_RPC_URL || '',
    orbitflareDevnetWsUrl: env.ORBITFLARE_DEVNET_WS_URL || env.VITE_ORBITFLARE_DEVNET_WS_URL || '',
    orbitflareCluster: env.ORBITFLARE_CLUSTER || env.VITE_ORBITFLARE_CLUSTER || '',
    magicblockErRpcUrl: env.MAGICBLOCK_ER_RPC_URL || env.VITE_MAGICBLOCK_ER_RPC_URL || '',
    magicblockErWsUrl: env.MAGICBLOCK_ER_WS_URL || env.VITE_MAGICBLOCK_ER_WS_URL || '',
    pythHermesUrl: env.PYTH_HERMES_URL || env.VITE_PYTH_HERMES_URL || ''
  });
}

export function handleHealthGet(env = {}) {
  const transport = buildTransportFromEnv(env);
  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: {
      ok: true,
      protocol: 'katz',
      cluster: transport.config.id,
      programId: transport.config.katzCoreProgramId,
      matcherProgramId: transport.config.katzMatcherProgramId,
      liveProgram: isLiveDeployedProgram(transport.config.katzCoreProgramId),
      mainnetEngine: resolveActiveEngine('mainnet-beta', env),
      activeEngine: resolveActiveEngine(transport.config.id, env),
      writeProvider: transport.config.writeProvider,
      readProvider: transport.config.readProvider,
      marketsCount: KATZ_MARKETS.length
    }
  };
}

export async function handleVenuesGet() {
  const now = Date.now();
  if (!venueCache.data || now - venueCache.ts > 10_000) {
    venueCache = {
      ts: now,
      data: await fetchMainnetVenueSnapshots()
    };
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: venueCache.data
  };
}

export async function handlePricesGet(env = {}) {
  const now = Date.now();
  if (!pricesCache.data || now - pricesCache.ts > 2_000) {
    const hermesUrl = env.PYTH_HERMES_URL || env.VITE_PYTH_HERMES_URL || undefined;
    const pythApiKey = env.PYTH_API_KEY || env.VITE_PYTH_API_KEY || '';
    const heliusKey = String(env.HELIUS_API_KEY || env.VITE_HELIUS_API_KEY || '').trim();
    const explicitMainRpc = String(env.HELIUS_RPC_URL || env.VITE_HELIUS_RPC_URL || '').trim();
    const solanaRpcUrl = heliusKey
      ? `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`
      : explicitMainRpc.includes('mainnet')
        ? explicitMainRpc
        : buildTransportFromEnv(env).config.readRpcUrl;

    const stats = await fetchGlobalTickerStats(KATZ_MARKETS, {
      hermesUrl,
      pythApiKey,
      solanaRpcUrl
    });
    const entries = Object.values(stats);
    const count = entries.length;
    const firstSource = entries[0]?.priceSource;
    pricesCache = {
      ts: now,
      data: {
        ok: true,
        fetchedAt: now,
        source: firstSource || (count > 0 ? 'Pyth L1 + Live Book' : 'Seeded Fallback'),
        count,
        prices: stats
      }
    };
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: pricesCache.data
  };
}

export async function handleCandlesGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const market = findMarket(url.searchParams.get('market') || 'SOL-PERP') || KATZ_MARKETS[0];
  const rawInt = url.searchParams.get('interval') || '1h';
  const interval = VALID_CANDLE_INTERVALS.has(rawInt) ? rawInt : '1h';
  const limit = Math.min(500, Math.max(20, Math.round(Number(url.searchParams.get('limit') || 300))));
  const key = `${market.id}:${interval}:${limit}`;
  const now = Date.now();

  const hit = candlesCache.get(key);
  if (hit && now - hit.ts <= 15_000) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: hit.data
    };
  }

  const { source, candles } = await fetchMarketCandlesWithSource(market, interval, limit);
  const payload = {
    marketId: market.id,
    interval,
    source,
    candles
  };

  if (candlesCache.size >= 100) {
    const oldestKey = candlesCache.keys().next().value;
    if (oldestKey) candlesCache.delete(oldestKey);
  }
  candlesCache.set(key, { ts: now, data: payload });

  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: payload
  };
}

export async function handleBookGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const market = findMarket(url.searchParams.get('market') || 'SOL-PERP') || KATZ_MARKETS[0];
  const depth = Math.min(40, Math.max(8, Math.round(Number(url.searchParams.get('depth') || 16))));
  const midPrice = Number(url.searchParams.get('midPrice') || 0) || undefined;
  const key = `${market.id}:${depth}`;
  const now = Date.now();

  const hit = bookCache.get(key);
  if (hit && now - hit.ts <= 1_500 && market.marketKind !== 1) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: hit.data
    };
  }

  const book = await fetchLiveOrderBook(market, depth, { midPrice });
  const payload = { ok: true, marketId: market.id, ...book };
  if (market.marketKind !== 1) {
    if (bookCache.size >= 30) {
      const oldest = bookCache.keys().next().value;
      if (oldest) bookCache.delete(oldest);
    }
    bookCache.set(key, { ts: now, data: payload });
  }
  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: payload
  };
}

export async function handleTradesGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const market = findMarket(url.searchParams.get('market') || 'SOL-PERP') || KATZ_MARKETS[0];
  const limit = Math.min(100, Math.max(5, Math.round(Number(url.searchParams.get('limit') || 24))));
  const key = `${market.id}:${limit}`;
  const now = Date.now();

  const hit = tradesCache.get(key);
  if (hit && now - hit.ts <= 1_500) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: hit.data
    };
  }

  const out = await fetchLiveRecentTrades(market, limit);
  const payload = { ok: true, marketId: market.id, ...out };
  if (tradesCache.size >= 30) {
    const oldest = tradesCache.keys().next().value;
    if (oldest) tradesCache.delete(oldest);
  }
  tradesCache.set(key, { ts: now, data: payload });
  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: payload
  };
}

function resolveClusterRpcUrl(cluster = 'mainnet-beta', env = {}) {
  const transport = buildTransportFromEnv({ ...env, KATZ_CLUSTER: cluster });
  if (cluster === 'mainnet-beta') {
    const heliusKey = String(env.HELIUS_API_KEY || env.VITE_HELIUS_API_KEY || '').trim();
    const explicitMainRpc = String(env.HELIUS_RPC_URL || env.VITE_HELIUS_RPC_URL || '').trim();
    const rpcUrl = heliusKey
      ? `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`
      : explicitMainRpc.includes('mainnet')
        ? explicitMainRpc
        : transport.config.readRpcUrl;
    return { rpcUrl, config: transport.config };
  }
  return { rpcUrl: transport.config.readRpcUrl, config: transport.config };
}

export async function handleRpcProxyPost(reqUrl, origin, bodyJson = {}, env = {}) {
  if (!bodyJson || typeof bodyJson !== 'object' || Array.isArray(bodyJson) || typeof bodyJson.method !== 'string') {
    return {
      status: 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } }
    };
  }

  const method = bodyJson.method.trim();
  if (!ALLOWED_RPC_METHODS.has(method)) {
    return {
      status: 403,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { jsonrpc: '2.0', id: bodyJson.id ?? null, error: { code: -32601, message: 'RPC method not allowed' } }
    };
  }

  const url = new URL(reqUrl, origin);
  const cluster = url.searchParams.get('cluster') === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
  const lane = url.searchParams.get('lane') === 'write' ? 'write' : 'read';
  const cfg = buildTransportFromEnv({ ...env, KATZ_CLUSTER: cluster }).config;

  const targetUrl =
    method === 'getPriorityFeeEstimate'
      ? (cfg.heliusRpcUrl || cfg.writeRpcUrl)
      : lane === 'write' || method === 'sendTransaction' || method === 'simulateTransaction'
        ? cfg.writeRpcUrl
        : cfg.readRpcUrl;

  try {
    const upstream = await fetch(targetUrl, {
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
    if (!upstream.ok || !parsed) {
      return {
        status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
        headers: { 'content-type': 'application/json', ...CORS_HEADERS },
        body: { jsonrpc: '2.0', id: bodyJson.id ?? null, error: { code: -32000, message: `Upstream RPC HTTP ${upstream.status}` } }
      };
    }
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: parsed
    };
  } catch {
    return {
      status: 502,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { jsonrpc: '2.0', id: bodyJson.id ?? null, error: { code: -32000, message: 'Upstream RPC unavailable' } }
    };
  }
}

export async function handleMainnetPoolInfoGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const market = findMarket(url.searchParams.get('market') || 'SOL-PERP') || KATZ_MARKETS[0];
  const now = Date.now();
  const hit = poolInfoCache.get(market.id);
  if (hit && now - hit.ts <= 8_000) {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: hit.data
    };
  }
  try {
    const info = await fetchJupiterPoolInfo(market);
    const payload = { ok: true, supported: Boolean(info), marketId: market.id, info };
    poolInfoCache.set(market.id, { ts: now, data: payload });
    return { status: 200, headers: { 'content-type': 'application/json', ...CORS_HEADERS }, body: payload };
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
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, walletAddress: null, positions: [] }
    };
  }
  try {
    const positions = await fetchJupiterPositions(wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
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
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: true, walletAddress: null, trades: [] }
    };
  }
  try {
    const trades = await fetchJupiterTrades(wallet);
    return {
      status: 200,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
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
  const { rpcUrl, config } = resolveClusterRpcUrl(cluster, env);
  const balances = await fetchSolanaWalletBalances(rpcUrl, wallet, {
    usdcMint: config.mints.USDC,
    jitosolMint: config.mints.JITOSOL
  });
  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: { ok: true, cluster, ...balances }
  };
}

export async function handleMainnetIncreasePost(bodyJson = {}) {
  const market = findMarket(bodyJson?.marketId || bodyJson?.market || 'SOL-PERP');
  if (!market) {
    return {
      status: 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
      body: { ok: false, error: 'Unknown marketId.' }
    };
  }
  try {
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

export async function handleActionsTradeGet(reqUrl, origin) {
  const url = new URL(reqUrl, origin);
  const mQuery = url.searchParams.get('market') || 'SOL-PERP';
  const market = findMarket(mQuery) || KATZ_MARKETS[0];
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

  return {
    status: 200,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: {
      type: 'action',
      icon: `${origin}/favicon.svg`,
      title: isCopyTrade
        ? `Katz Copy-Trade — ${side} ${market.pair}`
        : `Katz — ${market.pair} Perpetual`,
      description: isCopyTrade
        ? `Mirror trader ${shortRef} (${leverage}x ${side} ${market.pair}${entry ? ` @ $${entry}` : ''}) via Katz Pinocchio Slab. Live Oracle: $${oraclePx}.`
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
  const market = findMarket(url.searchParams.get('market') || 'SOL-PERP') || KATZ_MARKETS[0];
  const sideStr = String(url.searchParams.get('side') || 'LONG').toUpperCase();
  const side = sideStr === 'SHORT' ? 1 : 0;
  const sizeUsd = Math.max(1, Number(url.searchParams.get('sizeUsd') || 100));
  const leverage = Math.min(market.maxLeverage, Math.max(1, Number(url.searchParams.get('leverage') || 10)));
  const ref = String(url.searchParams.get('ref') || '').trim();
  const account = String(bodyJson?.account || '').trim();
  if (!account) {
    return {
      status: 400,
      headers: { 'content-type': 'application/json', ...CORS_HEADERS },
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
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
    body: {
      transaction,
      message: ref.length >= 8
        ? `Copy-Trade (${ref.slice(0, 4)}...${ref.slice(-4)}): ${sideStr} $${sizeUsd} ${market.pair} (${leverage}x) on Katz`
        : `${sideStr} $${sizeUsd} ${market.pair} (${leverage}x) on Katz (${transport.config.label})`
    }
  };
}
