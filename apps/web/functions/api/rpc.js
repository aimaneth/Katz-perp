import { handleRpcProxyOptions, handleRpcProxyPost } from '../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env } = context;
  const origin = new URL(request.url).origin;
  const headers = Object.fromEntries(request.headers.entries());
  if (request.method === 'OPTIONS') {
    const out = handleRpcProxyOptions(request.url, origin, env || {}, headers);
    return new Response(out.body === null ? null : JSON.stringify(out.body), {
      status: out.status,
      headers: out.headers
    });
  }
  const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
  const out = await handleRpcProxyPost(request.url, origin, body, env || {}, headers);
  return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
}
