import {
  CORS_HEADERS,
  handleFeedDelete,
  handleFeedGet,
  handleFeedLikePost,
  handleFeedPost
} from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/feed\/?/, '').split('/').filter(Boolean);
  const action = parts[0] || '';

  if (!action && request.method === 'GET') {
    const out = await handleFeedGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'post') {
    const body = await request.json().catch(() => ({}));
    if (request.method === 'POST') {
      const out = await handleFeedPost(body, env, request.headers);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
    if (request.method === 'DELETE') {
      const out = await handleFeedDelete(body, env, request.headers);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
  }
  if (action === 'delete' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleFeedDelete(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'like' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleFeedLikePost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
