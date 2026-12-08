import { handleMcpRequest } from '@katz/mcp';

export async function onRequest(context) {
  const { request } = context;
  const origin = new URL(request.url).origin;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,x-katz-cluster,x-katz-wallet,x-katz-session-key,x-katz-max-notional,x-katz-max-leverage,x-katz-allowed-markets'
      }
    });
  }
  if (request.method === 'GET') {
    return Response.json({ name: 'katz-perps-mcp', transport: 'streamable-http', endpoint: `${origin}/api/mcp` });
  }
  const body = await request.json().catch(() => ({}));
  const headers = Object.fromEntries(request.headers.entries());
  const out = await handleMcpRequest(body, { headers, origin, env: context.env || {} });
  if (out === null) return new Response(null, { status: 202 });
  return Response.json(out);
}
