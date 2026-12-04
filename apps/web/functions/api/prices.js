import { handlePricesGet } from '../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      }
    });
  }
  const out = await handlePricesGet(context.env || {});
  return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
}
