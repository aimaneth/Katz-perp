import { CORS_HEADERS, handleLeaderboardGet, handleLeaderboardSyncPost } from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/leaderboard\/?/, '').split('/').filter(Boolean);
  const action = parts[0] || '';

  if (!action && request.method === 'GET') {
    const out = await handleLeaderboardGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'sync' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleLeaderboardSyncPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
