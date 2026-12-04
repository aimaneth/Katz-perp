import { handleActionsTradeGet, handleActionsTradePost } from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request } = context;
  const origin = new URL(request.url).origin;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } });
  }
  const res =
    request.method === 'POST'
      ? await handleActionsTradePost(request.url, origin, await request.json().catch(() => ({})), context.env || {})
      : await handleActionsTradeGet(request.url, origin);
  return new Response(JSON.stringify(res.body), { status: res.status, headers: res.headers });
}
