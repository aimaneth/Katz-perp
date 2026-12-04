import { handleRpcProxyPost } from '../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env } = context;
  const origin = new URL(request.url).origin;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      }
    });
  }
  const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
  const out = await handleRpcProxyPost(request.url, origin, body, env || {});
  return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
}
