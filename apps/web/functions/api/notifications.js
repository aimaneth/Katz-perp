import { CORS_HEADERS, handleNotificationsGet } from '../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const out = await handleNotificationsGet(request.url, url.origin, env || {});
  return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
}
