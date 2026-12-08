import {
  CORS_HEADERS,
  handleAccountComplianceRequestPost,
  handleAccountComplianceWebhookPost,
  handleAccountMeGet,
  handleAccountProfilePost,
  handleAccountSessionPost,
  handleAccountSessionRevokePost,
  handleAccountWalletLinkPost,
  handleAccountWalletUnlinkPost
} from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/account\/?/, '').split('/').filter(Boolean);
  const sub = parts.join('/');

  if (sub === 'me' && request.method === 'GET') {
    const out = await handleAccountMeGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (sub === 'session' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAccountSessionPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (sub === 'session/revoke' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAccountSessionRevokePost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (sub === 'profile' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAccountProfilePost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (sub === 'wallets/link' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAccountWalletLinkPost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (sub === 'wallets/unlink' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAccountWalletUnlinkPost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (sub === 'compliance/request' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAccountComplianceRequestPost(body, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (sub === 'compliance/webhook' && request.method === 'POST') {
    const rawBody = await request.text();
    const out = await handleAccountComplianceWebhookPost(rawBody, env, request.headers);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
