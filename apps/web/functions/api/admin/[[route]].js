import {
  CORS_HEADERS,
  handleAdminAccountKycPost,
  handleAdminCompliancePolicyPost,
  handleAdminConfigPost,
  handleAdminFeeAtasGet,
  handleAdminInviteCodePost,
  handleAdminNotificationsGet,
  handleAdminNotificationsPost,
  handleAdminOverviewGet,
  handleAdminWaitlistGet
} from '../../../server/apiHandlers.js';

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const url = new URL(request.url);
  const parts = Array.isArray(params?.route)
    ? params.route
    : url.pathname.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);
  const action = parts[0] || 'overview';

  if (action === 'overview' && request.method === 'GET') {
    const out = await handleAdminOverviewGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'fee-atas' && request.method === 'GET') {
    const out = await handleAdminFeeAtasGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'config' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAdminConfigPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'compliance-policy' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAdminCompliancePolicyPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'account-kyc' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAdminAccountKycPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'waitlist' && request.method === 'GET') {
    const out = await handleAdminWaitlistGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'invite-code' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAdminInviteCodePost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'notifications' && request.method === 'GET') {
    const out = await handleAdminNotificationsGet(request.url, url.origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }
  if (action === 'notifications' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await handleAdminNotificationsPost(body, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS }
  });
}
