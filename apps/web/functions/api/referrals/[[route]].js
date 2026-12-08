import { CORS_HEADERS, handleReferralsBindPost, handleReferralsMeGet } from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/referrals\/?/, '').split('/').filter(Boolean);
  const action = parts[0] || 'me';

  if (action === 'me' && request.method === 'GET') {
    const out = await handleReferralsMeGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'bind' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleReferralsBindPost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
