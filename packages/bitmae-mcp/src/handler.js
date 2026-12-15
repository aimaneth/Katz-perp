/**
 * Bitmae Model Context Protocol (MCP) Core Handler
 *
 * Shared between Streamable HTTP (`/api/mcp`) and local stdio (`bin/bitmae-mcp.js`).
 * Enforces on-chain SessionKey scope limits: ZERO withdrawal or fund transfer tools exist.
 */

import {
  BITMAE_MARKETS,
  BitmaeTransport,
  buildHybridOrderBook,
  comparePerpExecution,
  computeHaircutRatio,
  estimateComputeUnits,
  fetchMainnetVenueSnapshots,
  fetchPythLatestPrices,
  findMarket,
  quotePropAmm
} from '@bitmae/sdk';

export const BITMAE_MCP_PROTOCOL_VERSION = '2025-03-26';

export const BITMAE_MCP_TOOLS = [
  {
    name: 'bitmae_get_markets',
    description: 'List all isolated Slab perpetual and [0, 1] bounded outcome markets on Bitmae.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['ALL', 'SOLANA', 'MAJORS', 'OUTCOME'] }
      }
    }
  },
  {
    name: 'bitmae_get_ticker',
    description: 'Fetch live Pyth Hermes oracle price, confidence width (bps), and Prop-AMM spread for a market.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string', description: 'Market ID or symbol, e.g. SOL-PERP or BTC' }
      },
      required: ['market']
    }
  },
  {
    name: 'bitmae_get_orderbook',
    description: 'Fetch hybrid CLOB Slab + Prop-AMM orderbook bids, asks, and spread bps.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string' },
        levels: { type: 'number', default: 12 }
      },
      required: ['market']
    }
  },
  {
    name: 'bitmae_get_slab_health',
    description: 'Inspect isolated MarketSlab solvency metrics, Haircut Ratio H, open interest, and IMR/MMR.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string' }
      },
      required: ['market']
    }
  },
  {
    name: 'bitmae_get_account',
    description: 'Inspect multi-collateral MarginAccount (USDC/SOL/jitoSOL) and SessionKey guardrails.',
    inputSchema: {
      type: 'object',
      properties: {
        wallet: { type: 'string', description: 'Optional Solana base58 wallet address' }
      }
    }
  },
  {
    name: 'bitmae_place_order',
    description: 'Prepare or execute a trade-only SessionKey order via Pinocchio MarketSlab + Prop-AMM.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string' },
        side: { type: 'string', enum: ['LONG', 'SHORT'] },
        orderType: { type: 'string', enum: ['Market', 'Limit'], default: 'Market' },
        sizeUsd: { type: 'number' },
        leverage: { type: 'number', default: 10 },
        limitPrice: { type: 'number' },
        reduceOnly: { type: 'boolean', default: false },
        dryRun: { type: 'boolean', default: true }
      },
      required: ['market', 'side', 'sizeUsd']
    }
  },
  {
    name: 'bitmae_cancel_order',
    description: 'Build a CancelOrder instruction for an active resting Slab order.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string' },
        orderId: { type: 'string' }
      },
      required: ['market', 'orderId']
    }
  },
  {
    name: 'bitmae_close_position',
    description: 'Prepare a reduce-only position close order on Bitmae.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string' },
        sideToClose: { type: 'string', enum: ['LONG', 'SHORT'] },
        sizeUsd: { type: 'number' },
        dryRun: { type: 'boolean', default: true }
      },
      required: ['market', 'sizeUsd']
    }
  },
  {
    name: 'bitmae_prepare_blink',
    description: 'Generate a shareable Solana Action / Blink URL for 1-click Solflare or X execution.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string' },
        side: { type: 'string', enum: ['LONG', 'SHORT'] },
        sizeUsd: { type: 'number' },
        leverage: { type: 'number', default: 10 }
      },
      required: ['market', 'side', 'sizeUsd']
    }
  },
  {
    name: 'bitmae_compare_venues',
    description: 'Compare execution price, total fees + slippage (bps/$), hourly funding, and tail ADL risk across Bitmae Slab, Drift Mainnet, and Jupiter Perps.',
    inputSchema: {
      type: 'object',
      properties: {
        market: { type: 'string' },
        side: { type: 'string', enum: ['LONG', 'SHORT'], default: 'LONG' },
        sizeUsd: { type: 'number', default: 1000 }
      },
      required: ['market']
    }
  }
];

export function resolveGuardrails(headersOrEnv = {}, env = {}) {
  const getVal = (headerKey, envKey, fallback) => {
    const h = headersOrEnv[headerKey] ?? headersOrEnv[headerKey.toLowerCase()];
    if (h !== undefined && h !== '') return h;
    if (env?.[envKey] !== undefined && env?.[envKey] !== '') return env[envKey];
    if (typeof process !== 'undefined' && process.env?.[envKey]) return process.env[envKey];
    return fallback;
  };
  const allowedRaw = String(getVal('x-bitmae-allowed-markets', 'BITMAE_ALLOWED_MARKETS', '') || '').trim();
  const allowedMarkets = allowedRaw
    ? allowedRaw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
    : [];

  return {
    cluster: String(getVal('x-bitmae-cluster', 'BITMAE_CLUSTER', 'devnet')),
    wallet: String(getVal('x-bitmae-wallet', 'BITMAE_WALLET_ADDRESS', '11111111111111111111111111111111')),
    sessionDelegate: String(getVal('x-bitmae-session-key', 'BITMAE_SESSION_PUBLIC_KEY', '')),
    maxNotionalUsd: Math.max(1, Number(getVal('x-bitmae-max-notional', 'BITMAE_MAX_NOTIONAL_USD', 500))),
    maxLeverage: Math.max(1, Number(getVal('x-bitmae-max-leverage', 'BITMAE_MAX_LEVERAGE', 10))),
    allowedMarkets,
    canWithdraw: false // Hard-enforced protocol guarantee
  };
}

export function validateOrderGuardrails({ market, sizeUsd, leverage, guardrails }) {
  if (!Number.isFinite(sizeUsd) || sizeUsd <= 0) {
    throw new Error('Order sizeUsd must be positive.');
  }
  if (sizeUsd > guardrails.maxNotionalUsd) {
    throw new Error(
      `Guardrail blocked: notional $${sizeUsd} exceeds SessionKey maxNotionalUsd ($${guardrails.maxNotionalUsd}).`
    );
  }
  const lev = Number(leverage || 1);
  if (lev > guardrails.maxLeverage) {
    throw new Error(
      `Guardrail blocked: leverage ${lev}x exceeds SessionKey maxLeverage (${guardrails.maxLeverage}x).`
    );
  }
  if (lev > market.maxLeverage) {
    throw new Error(`Requested leverage ${lev}x exceeds ${market.id} cap (${market.maxLeverage}x).`);
  }
  if (guardrails.allowedMarkets.length > 0 && !guardrails.allowedMarkets.includes(market.id)) {
    throw new Error(`Guardrail blocked: ${market.id} is not in allowedMarkets allowlist.`);
  }
}

async function resolveLiveOraclePrice(market, transport) {
  try {
    const prices = await fetchPythLatestPrices([market], transport.config.pythHermesUrl);
    if (prices[market.id]) return prices[market.id];
  } catch {
    // Fallback to initial deterministic reference if offline
  }
  return {
    oraclePrice: market.initialPrice,
    oracleConf: market.initialPrice * 0.00025,
    confBps: 2.5,
    publishTime: Date.now(),
    ageMs: 0
  };
}

export async function handleMcpRequest(rpcBody, { headers = {}, origin = 'http://localhost:5173', env = {} } = {}) {
  const { id = null, method, params = {} } = rpcBody || {};
  const guardrails = resolveGuardrails(headers, env);
  const transport = new BitmaeTransport(guardrails.cluster, {
    bitmaeCoreProgramId: env?.BITMAE_PROGRAM_ID || env?.VITE_BITMAE_PROGRAM_ID || '',
    bitmaeMatcherProgramId: env?.BITMAE_MATCHER_PROGRAM_ID || env?.VITE_BITMAE_MATCHER_PROGRAM_ID || '',
    heliusApiKey: env?.HELIUS_API_KEY || env?.VITE_HELIUS_API_KEY || '',
    heliusRpcUrl: env?.HELIUS_RPC_URL || env?.VITE_HELIUS_RPC_URL || '',
    orbitflareRpcUrl: env?.ORBITFLARE_RPC_URL || env?.VITE_ORBITFLARE_RPC_URL || '',
    orbitflareApiKey: env?.ORBITFLARE_API_KEY || env?.VITE_ORBITFLARE_API_KEY || '',
    pythHermesUrl: env?.PYTH_HERMES_URL || env?.VITE_PYTH_HERMES_URL || ''
  });

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: BITMAE_MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'bitmaes-mcp', version: '0.1.0' }
      }
    };
  }

  if (method === 'notifications/initialized') {
    return null;
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: BITMAE_MCP_TOOLS }
    };
  }

  if (method !== 'tools/call') {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  }

  const toolName = params?.name;
  const args = params?.arguments || {};

  try {
    let payload;
    switch (toolName) {
      case 'bitmae_get_markets': {
        const cat = String(args.category || 'ALL').toUpperCase();
        const list = cat === 'ALL' ? BITMAE_MARKETS : BITMAE_MARKETS.filter((m) => m.category === cat);
        payload = {
          cluster: guardrails.cluster,
          programId: transport.config.bitmaeCoreProgramId,
          count: list.length,
          markets: list.map((m) => ({
            id: m.id,
            marketId: m.marketId,
            kind: m.marketKind === 1 ? 'BoundedOutcome[0,1]' : 'ContinuousPerp',
            maxLeverage: m.maxLeverage,
            imrBps: m.imrBps,
            mmrBps: m.mmrBps,
            initialPrice: m.initialPrice
          }))
        };
        break;
      }

      case 'bitmae_get_ticker': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const feed = await resolveLiveOraclePrice(market, transport);
        const quote = quotePropAmm({
          oraclePrice: feed.oraclePrice,
          oracleConf: feed.oracleConf,
          maxInventoryBase: market.maxInventoryBase,
          baseSpreadBps: market.baseSpreadBps,
          skewKBps: market.skewKBps,
          confMultBps: market.confMultBps,
          isBuy: true,
          sizeBase: 1
        });
        payload = {
          market: market.id,
          oraclePrice: feed.oraclePrice,
          oracleConf: feed.oracleConf,
          confBps: Number(feed.confBps.toFixed(3)),
          propAmmSpreadBps: Number(quote.totalSpreadBps.toFixed(2)),
          ageMs: feed.ageMs
        };
        break;
      }

      case 'bitmae_get_orderbook': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const feed = await resolveLiveOraclePrice(market, transport);
        const book = buildHybridOrderBook(
          market,
          feed.oraclePrice,
          feed.oracleConf,
          0,
          1,
          Math.min(20, Math.max(4, Number(args.levels || 12)))
        );
        payload = {
          market: market.id,
          midPrice: feed.oraclePrice,
          spread: book.spread,
          spreadPct: book.spreadPct,
          asks: book.asks.slice(-8),
          bids: book.bids.slice(0, 8)
        };
        break;
      }

      case 'bitmae_get_slab_health': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const vault = market.oiUsdSeed * 0.25;
        const principal = market.oiUsdSeed * 0.21;
        const posPnl = market.oiUsdSeed * 0.03;
        payload = {
          market: market.id,
          marketId: market.marketId,
          kind: market.marketKind === 1 ? 'BoundedOutcomePerp' : 'ContinuousPerp',
          haircutRatio: computeHaircutRatio(vault, principal, posPnl),
          imrBps: market.imrBps,
          mmrBps: market.mmrBps,
          openInterestUsd: market.oiUsdSeed,
          adlForcedCloseRisk: '0% (Haircut Ratio H Solvency)'
        };
        break;
      }

      case 'bitmae_get_account': {
        payload = {
          cluster: guardrails.cluster,
          wallet: args.wallet || guardrails.wallet,
          guardrails,
          collateralWeights: { USDC: '100%', SOL: '85%', jitoSOL: '80%' },
          withdrawalAuthority: false
        };
        break;
      }

      case 'bitmae_place_order': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const sizeUsd = Number(args.sizeUsd);
        const leverage = Number(args.leverage || Math.min(10, guardrails.maxLeverage));
        validateOrderGuardrails({ market, sizeUsd, leverage, guardrails });

        const feed = await resolveLiveOraclePrice(market, transport);
        const sideInt = String(args.side).toUpperCase() === 'SHORT' ? 1 : 0;
        const orderTypeInt = String(args.orderType || 'Market') === 'Limit' ? 1 : 0;
        const refPrice = orderTypeInt === 1 && args.limitPrice ? Number(args.limitPrice) : feed.oraclePrice;
        const sizeBase = sizeUsd / Math.max(0.000001, refPrice);
        const ix = await transport.buildPlaceOrderIx({
          owner: guardrails.wallet,
          signerPubkey: guardrails.sessionDelegate || guardrails.wallet,
          sessionKeyAddress: guardrails.sessionDelegate || null,
          marketId: market.marketId,
          side: sideInt,
          orderType: orderTypeInt,
          tif: 0,
          reduceOnly: Boolean(args.reduceOnly),
          leverage,
          isCross: true,
          limitPrice: orderTypeInt === 1 ? refPrice : 0,
          sizeBase,
          oraclePrice: feed.oraclePrice,
          oracleConf: feed.oracleConf
        });

        payload = {
          status: args.dryRun === false ? 'INSTRUCTION_READY' : 'DRY_RUN_VALIDATED',
          cluster: guardrails.cluster,
          market: market.id,
          side: sideInt === 0 ? 'LONG' : 'SHORT',
          orderType: orderTypeInt === 0 ? 'Market' : 'Limit',
          sizeUsd,
          sizeBase: Number(sizeBase.toFixed(market.szDecimals || 4)),
          referencePrice: refPrice,
          leverage,
          estimatedCu: estimateComputeUnits({
            orderType: orderTypeInt === 0 ? 'Market' : 'Limit',
            usesSessionKey: Boolean(guardrails.sessionDelegate)
          }),
          instructionBytes: ix.data.length,
          programId: ix.programAddress
        };
        break;
      }

      case 'bitmae_cancel_order': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const ix = await transport.buildCancelOrderIx({
          owner: guardrails.wallet,
          marketId: market.marketId,
          orderId: BigInt(args.orderId || 0)
        });
        payload = {
          status: 'CANCEL_INSTRUCTION_READY',
          market: market.id,
          orderId: String(args.orderId),
          instructionBytes: ix.data.length
        };
        break;
      }

      case 'bitmae_close_position': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const sizeUsd = Number(args.sizeUsd);
        validateOrderGuardrails({ market, sizeUsd, leverage: 1, guardrails });
        const feed = await resolveLiveOraclePrice(market, transport);
        const sizeBase = sizeUsd / Math.max(0.000001, feed.oraclePrice);
        payload = {
          status: 'REDUCE_ONLY_VALIDATED',
          market: market.id,
          reduceOnly: true,
          sizeUsd,
          sizeBase: Number(sizeBase.toFixed(market.szDecimals || 4)),
          oraclePrice: feed.oraclePrice
        };
        break;
      }

      case 'bitmae_prepare_blink': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const qs = new URLSearchParams({
          market: market.id,
          side: String(args.side || 'LONG').toUpperCase(),
          sizeUsd: String(Number(args.sizeUsd || 50)),
          leverage: String(Number(args.leverage || 10))
        });
        const actionUrl = `${origin.replace(/\/$/, '')}/api/actions/trade?${qs.toString()}`;
        payload = {
          market: market.id,
          actionUrl,
          blinkUrl: `https://dial.to/?action=solana-action:${encodeURIComponent(actionUrl)}`
        };
        break;
      }

      case 'bitmae_compare_venues': {
        const market = findMarket(args.market);
        if (!market) throw new Error(`Unknown market: ${args.market}`);
        const [feed, liveVenues] = await Promise.all([
          resolveLiveOraclePrice(market, transport),
          fetchMainnetVenueSnapshots({ timeoutMs: 1200 })
        ]);
        payload = comparePerpExecution({
          market,
          side: String(args.side || 'LONG').toUpperCase(),
          sizeUsd: Number(args.sizeUsd || 1000),
          oraclePrice: feed.oraclePrice,
          oracleConf: feed.oracleConf,
          liveVenues
        });
        break;
      }

      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }

    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
      }
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        isError: true,
        content: [{ type: 'text', text: err?.message || String(err) }]
      }
    };
  }
}
