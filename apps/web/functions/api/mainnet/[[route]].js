import {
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
  handleMainnetTradesGet
} from '../../../server/apiHandlers.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

export async function onRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const origin = url.origin;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/mainnet\/?/, '').split('/').filter(Boolean);
  const action = parts[0] || '';
  const subAction = parts[1] || '';

  if (action === 'pacifica') {
    if (subAction === 'info') {
      const out = await handleMainnetPacificaInfoGet(env);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (subAction === 'snapshot') {
      const out = await handleMainnetPacificaSnapshotGet(request.url, origin, env);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (subAction === 'action' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const out = await handleMainnetPacificaActionPost(body, env);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
  }

  if (action === 'pool-info') {
    const out = await handleMainnetPoolInfoGet(request.url, origin);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'positions') {
    const out = await handleMainnetPositionsGet(request.url, origin);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'trades') {
    const out = await handleMainnetTradesGet(request.url, origin);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'balances') {
    const out = await handleMainnetBalancesGet(request.url, origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'increase' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleMainnetIncreasePost(body);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'decrease' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleMainnetDecreasePost(body);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'swap-quote') {
    const out = await handleMainnetSwapQuoteGet(request.url, origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'swap-tx' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleMainnetSwapTxPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'history') {
    const out = await handleMainnetHistoryGet(request.url, origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'swift-order' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleMainnetSwiftOrderPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
