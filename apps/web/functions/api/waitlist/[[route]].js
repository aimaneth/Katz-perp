import {
  CORS_HEADERS,
  handleWaitlistAccessGet,
  handleWaitlistJoinPost,
  handleWaitlistStatsGet,
  handleWaitlistVerifyCodePost
} from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/waitlist\/?/, '').split('/').filter(Boolean);
  const action = parts[0] || 'stats';

  if (action === 'stats' && request.method === 'GET') {
    const out = await handleWaitlistStatsGet(env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'access' && request.method === 'GET') {
    const out = await handleWaitlistAccessGet(request.url, url.origin, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'join' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleWaitlistJoinPost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'verify-code' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleWaitlistVerifyCodePost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
