import { handleMcpRequest } from '@katz/mcp';
import {
  CORS_HEADERS,
  getActionHeaders,
  handleActionsTradeGet,
  handleActionsTradePost,
  handleAdminConfigPost,
  handleAdminOverviewGet,
  handleBookGet,
  handleCandlesGet,
  handleFeedDelete,
  handleFeedGet,
  handleFeedLikePost,
  handleFeedPost,
  handleHealthGet,
  handleLeaderboardGet,
  handleLeaderboardSyncPost,
  handleMainnetBalancesGet,
  handleMainnetDecreasePost,
  handleMainnetHistoryGet,
  handleMainnetIncreasePost,
  handleMainnetPacificaActionPost,
  handleMainnetPacificaInfoGet,
  handleMainnetPacificaSnapshotGet,
  handleMainnetPoolInfoGet,
  handleMainnetPositionsGet,
  handleMainnetSwapQuoteGet,
  handleMainnetSwapTxPost,
  handleMainnetSwiftOrderPost,
  handleMainnetTradesGet,
  handlePricesGet,
  handlePublicConfigGet,
  handleReferralsBindPost,
  handleReferralsMeGet,
  handleRpcProxyOptions,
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
  const url = new URL(request.url);
  const { pathname, origin } = url;
  const headers = Object.fromEntries(request.headers.entries());

  if (pathname === '/api/rpc') {
    if (request.method === 'OPTIONS') {
      const out = handleRpcProxyOptions(request.url, origin, env, headers);
      return new Response(out.body === null ? null : JSON.stringify(out.body), {
        status: out.status,
        headers: out.headers
      });
    }
    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const out = await handleRpcProxyPost(request.url, origin, body, env, headers);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
  }

  if (pathname === '/api/actions/trade') {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getActionHeaders(env) });
    }
    const out =
      request.method === 'POST'
        ? await handleActionsTradePost(request.url, origin, await request.json().catch(() => ({})), env)
        : await handleActionsTradeGet(request.url, origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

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
  if (pathname === '/api/mcp') {
    if (request.method === 'GET') {
      return jsonResponse({ name: 'katz-perps-mcp', transport: 'streamable-http', endpoint: `${origin}/api/mcp` });
    }
    const body = await request.json().catch(() => ({}));
    const result = await handleMcpRequest(body, { headers, origin, env: env || {} });
    if (result === null) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonResponse(result, 200);
  }
  if (pathname.startsWith('/api/mainnet/')) {
    const parts = pathname.slice('/api/mainnet/'.length).split('/').filter(Boolean);
    const action = parts[0] || '';
    const subAction = parts[1] || '';
    if (action === 'pacifica') {
      if (subAction === 'info') {
        const out = await handleMainnetPacificaInfoGet(env);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'snapshot') {
        const out = await handleMainnetPacificaSnapshotGet(request.url, origin, env);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'action' && request.method === 'POST') {
        const out = await handleMainnetPacificaActionPost(await request.json().catch(() => ({})), env);
        return jsonResponse(out.body, out.status, out.headers);
      }
    }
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
    if (action === 'swap-quote') {
      const out = await handleMainnetSwapQuoteGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'swap-tx' && request.method === 'POST') {
      const out = await handleMainnetSwapTxPost(await request.json().catch(() => ({})), env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'history') {
      const out = await handleMainnetHistoryGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'swift-order' && request.method === 'POST') {
      const out = await handleMainnetSwiftOrderPost(await request.json().catch(() => ({})), env);
      return jsonResponse(out.body, out.status, out.headers);
    }
  }
  if (pathname === '/api/config/public') {
    const out = await handlePublicConfigGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/leaderboard') {
    const out = await handleLeaderboardGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/leaderboard/sync' && request.method === 'POST') {
    const out = await handleLeaderboardSyncPost(await request.json().catch(() => ({})), env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/referrals/me') {
    const out = await handleReferralsMeGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/referrals/bind' && request.method === 'POST') {
    const out = await handleReferralsBindPost(await request.json().catch(() => ({})), env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/feed') {
    const out = await handleFeedGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/feed/post') {
    if (request.method === 'POST') {
      const out = await handleFeedPost(await request.json().catch(() => ({})), env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (request.method === 'DELETE') {
      const out = await handleFeedDelete(await request.json().catch(() => ({})), env);
      return jsonResponse(out.body, out.status, out.headers);
    }
  }
  if (pathname === '/api/feed/delete' && request.method === 'POST') {
    const out = await handleFeedDelete(await request.json().catch(() => ({})), env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/feed/like' && request.method === 'POST') {
    const out = await handleFeedLikePost(await request.json().catch(() => ({})), env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/overview') {
    const out = await handleAdminOverviewGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/config' && request.method === 'POST') {
    const out = await handleAdminConfigPost(await request.json().catch(() => ({})), env);
    return jsonResponse(out.body, out.status, out.headers);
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
