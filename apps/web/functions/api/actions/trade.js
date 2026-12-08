import { getActionHeaders, handleActionsTradeGet, handleActionsTradePost } from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request } = context;
  const env = context.env || {};
  const origin = new URL(request.url).origin;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getActionHeaders(env) });
  }
  const res =
    request.method === 'POST'
      ? await handleActionsTradePost(request.url, origin, await request.json().catch(() => ({})), env)
      : await handleActionsTradeGet(request.url, origin, env);
  return new Response(JSON.stringify(res.body), { status: res.status, headers: res.headers });
}
