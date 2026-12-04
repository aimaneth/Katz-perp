import { handleHealthGet } from '../../server/apiHandlers.js';

export async function onRequest(context) {
  const out = handleHealthGet(context.env || {});
  return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
}
