import {
  CORS_HEADERS,
  handleSpotBalancesGet,
  handleSpotCandlesGet,
  handleSpotDcaCancelPost,
  handleSpotDcaCreatePost,
  handleSpotDcaOrdersGet,
  handleSpotLimitCancelPost,
  handleSpotLimitCreatePost,
  handleSpotLimitOrdersGet,
  handleSpotRecordFillPost,
  handleSpotSwapsGet,
  handleSpotTokensGet
} from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/spot\/?/, '').split('/').filter(Boolean);
  const action = parts[0] || '';
  const subAction = parts[1] || '';

  if (action === 'tokens') {
    const out = await handleSpotTokensGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'candles') {
    const out = await handleSpotCandlesGet(request.url, url.origin);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'balances') {
    const out = await handleSpotBalancesGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'limit') {
    if (subAction === 'orders') {
      const out = await handleSpotLimitOrdersGet(request.url, url.origin, env);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (subAction === 'create' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const out = await handleSpotLimitCreatePost(body, env, request.headers);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (subAction === 'cancel' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const out = await handleSpotLimitCancelPost(body, env);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
  }
  if (action === 'dca') {
    if (subAction === 'orders') {
      const out = await handleSpotDcaOrdersGet(request.url, url.origin, env);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (subAction === 'create' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const out = await handleSpotDcaCreatePost(body, env, request.headers);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (subAction === 'cancel' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const out = await handleSpotDcaCancelPost(body, env);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
  }
  if (action === 'record-fill' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleSpotRecordFillPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'swaps' && request.method === 'GET') {
    const out = await handleSpotSwapsGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
