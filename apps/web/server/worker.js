import { handleMcpRequest } from '@katz/mcp';
import {
  CORS_HEADERS,
  handleActionsTradeGet,
  handleActionsTradePost,
  handleBookGet,
  handleCandlesGet,
  handleHealthGet,
  handleMainnetBalancesGet,
  handleMainnetDecreasePost,
  handleMainnetIncreasePost,
  handleMainnetPoolInfoGet,
  handleMainnetPositionsGet,
  handleMainnetTradesGet,
  handlePricesGet,
  handleRpcProxyPost,
  handleTradesGet,
  handleVenuesGet
} from './apiHandlers.js';

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS, ...extraHeaders }
  });
}

async function handleApiRequest(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const { pathname, origin } = url;

  if (pathname === '/api/health') {
    const out = handleHealthGet(env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/prices') {
    const out = await handlePricesGet(env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/candles') {
    const out = await handleCandlesGet(request.url, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/book') {
    const out = await handleBookGet(request.url, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/trades') {
    const out = await handleTradesGet(request.url, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/venues') {
    const out = await handleVenuesGet();
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/rpc' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleRpcProxyPost(request.url, origin, body, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/actions/trade') {
    const out =
      request.method === 'POST'
        ? await handleActionsTradePost(request.url, origin, await request.json().catch(() => ({})), env)
        : await handleActionsTradeGet(request.url, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/mcp') {
    if (request.method === 'GET') {
      return jsonResponse({ name: 'katz-perps-mcp', transport: 'streamable-http', endpoint: `${origin}/api/mcp` });
    }
    const body = await request.json().catch(() => ({}));
    const headers = Object.fromEntries(request.headers.entries());
    const result = await handleMcpRequest(body, { headers, origin });
    if (result === null) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonResponse(result, 200);
  }
  if (pathname.startsWith('/api/mainnet/')) {
    const action = pathname.slice('/api/mainnet/'.length).split('/')[0] || '';
    if (action === 'pool-info') {
      const out = await handleMainnetPoolInfoGet(request.url, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'positions') {
      const out = await handleMainnetPositionsGet(request.url, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'trades') {
      const out = await handleMainnetTradesGet(request.url, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'balances') {
      const out = await handleMainnetBalancesGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'increase' && request.method === 'POST') {
      const out = await handleMainnetIncreasePost(await request.json().catch(() => ({})));
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'decrease' && request.method === 'POST') {
      const out = await handleMainnetDecreasePost(await request.json().catch(() => ({})));
      return jsonResponse(out.body, out.status, out.headers);
    }
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApiRequest(request, env);
      } catch (err) {
        return jsonResponse({ ok: false, error: err?.message || 'Internal error' }, 500);
      }
    }
    if (env?.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};
