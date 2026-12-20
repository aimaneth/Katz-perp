import { handleMcpRequest } from '@bitmae/mcp';
import {
  CORS_HEADERS,
  getActionHeaders,
  handleAccountComplianceRequestPost,
  handleAccountComplianceWebhookPost,
  handleAccountMeGet,
  handleAccountProfilePost,
  handleAccountSessionPost,
  handleAccountSessionRevokePost,
  handleAccountWalletLinkPost,
  handleAccountWalletUnlinkPost,
  handleActionsTradeGet,
  handleActionsTradePost,
  handleAdminAccountKycPost,
  handleAdminCompliancePolicyPost,
  handleAdminConfigPost,
  handleAdminFeeAtasGet,
  handleAdminInviteCodePost,
  handleAdminNotificationsGet,
  handleAdminNotificationsPost,
  handleAdminOverviewGet,
  handleAdminWaitlistGet,
  handleBookGet,
  handleCandlesGet,
  handleFeedDelete,
  handleFeedGet,
  handleFeedLikePost,
  handleFeedPost,
  handleHealthGet,
  handleLeaderboardGet,
  handleLeaderboardSyncPost,
  handleMainnetBalancesGet,
  handleMainnetDecreasePost,
  handleMainnetHistoryGet,
  handleMainnetIncreasePost,
  handleMainnetPacificaActionPost,
  handleMainnetPacificaInfoGet,
  handleMainnetPacificaSnapshotGet,
  handleMainnetPoolInfoGet,
  handleMainnetPositionsGet,
  handleMainnetSwapQuoteGet,
  handleMainnetSwapTxPost,
  handleMainnetSwiftOrderPost,
  handleMainnetTradesGet,
  handleNotificationsGet,
  handlePricesGet,
  handlePublicConfigGet,
  handleReferralsBindPost,
  handleReferralsMeGet,
  handleRpcProxyOptions,
  handleRpcProxyPost,
  handleSpotBalancesGet,
  handleSpotCandlesGet,
  handleSpotDcaCancelPost,
  handleSpotDcaCreatePost,
  handleSpotDcaOrdersGet,
  handleSpotLimitCancelPost,
  handleSpotLimitCreatePost,
  handleSpotLimitOrdersGet,
  handleSpotRecordFillPost,
  handleSpotSwapsGet,
  handleSpotTokensGet,
  handleTradesGet,
  handleVenuesGet,
  handleWaitlistAccessGet,
  handleWaitlistJoinPost,
  handleWaitlistStatsGet,
  handleWaitlistVerifyCodePost
} from './apiHandlers.js';
import { runScheduledLeaderboardSync, syncPacificaCatalogDiff } from './platformStore.js';
import { injectRouteSeoHtml } from './seoMeta.js';

const EDGE_CACHEABLE_PATHS = new Set([
  '/api/prices',
  '/api/venues',
  '/api/candles',
  '/api/book',
  '/api/trades',
  '/api/spot/tokens',
  '/api/spot/candles',
  '/api/mainnet/pacifica/info',
  '/api/mainnet/pool-info',
  '/api/config/public',
  '/api/leaderboard'
]);

const PRIVATE_CACHE_QUERY_PARAMS = ['wallet', 'account', 'owner', 'user', 'taker', 'refresh'];

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS, ...extraHeaders }
  });
}

async function handleApiRequest(request, env) {
  const url = new URL(request.url);
  const { pathname, origin } = url;
  const headers = Object.fromEntries(request.headers.entries());

  if (pathname === '/api/rpc') {
    if (request.method === 'OPTIONS') {
      const out = handleRpcProxyOptions(request.url, origin, env, headers);
      return new Response(out.body === null ? null : JSON.stringify(out.body), {
        status: out.status,
        headers: out.headers
      });
    }
    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const out = await handleRpcProxyPost(request.url, origin, body, env, headers);
      return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
    }
  }

  if (pathname === '/api/actions/trade') {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getActionHeaders(env) });
    }
    const out =
      request.method === 'POST'
        ? await handleActionsTradePost(request.url, origin, await request.json().catch(() => ({})), env)
        : await handleActionsTradeGet(request.url, origin, env);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: out.headers });
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (pathname === '/api/health') {
    const out = handleHealthGet(env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/prices') {
    const out = await handlePricesGet(env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/candles') {
    const out = await handleCandlesGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/book') {
    const out = await handleBookGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/trades') {
    const out = await handleTradesGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/venues') {
    const out = await handleVenuesGet();
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/mcp') {
    if (request.method === 'GET') {
      return jsonResponse({ name: 'bitmaes-mcp', transport: 'streamable-http', endpoint: `${origin}/api/mcp` });
    }
    const body = await request.json().catch(() => ({}));
    const result = await handleMcpRequest(body, { headers, origin, env: env || {} });
    if (result === null) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonResponse(result, 200);
  }
  if (pathname.startsWith('/api/mainnet/')) {
    const parts = pathname.slice('/api/mainnet/'.length).split('/').filter(Boolean);
    const action = parts[0] || '';
    const subAction = parts[1] || '';
    if (action === 'pacifica') {
      if (subAction === 'info') {
        const out = await handleMainnetPacificaInfoGet(env);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'snapshot') {
        const out = await handleMainnetPacificaSnapshotGet(request.url, origin, env);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'action' && request.method === 'POST') {
        const out = await handleMainnetPacificaActionPost(await request.json().catch(() => ({})), env, headers, origin);
        return jsonResponse(out.body, out.status, out.headers);
      }
    }
    if (action === 'pool-info') {
      const out = await handleMainnetPoolInfoGet(request.url, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'positions') {
      const out = await handleMainnetPositionsGet(request.url, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'trades') {
      const out = await handleMainnetTradesGet(request.url, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'balances') {
      const out = await handleMainnetBalancesGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'increase' && request.method === 'POST') {
      const out = await handleMainnetIncreasePost(await request.json().catch(() => ({})), env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'decrease' && request.method === 'POST') {
      const out = await handleMainnetDecreasePost(await request.json().catch(() => ({})));
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'swap-quote') {
      const out = await handleMainnetSwapQuoteGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'swap-tx' && request.method === 'POST') {
      const out = await handleMainnetSwapTxPost(await request.json().catch(() => ({})), env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'history') {
      const out = await handleMainnetHistoryGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'swift-order' && request.method === 'POST') {
      const out = await handleMainnetSwiftOrderPost(await request.json().catch(() => ({})), env);
      return jsonResponse(out.body, out.status, out.headers);
    }
  }
  if (pathname.startsWith('/api/spot/')) {
    const parts = pathname.slice('/api/spot/'.length).split('/').filter(Boolean);
    const action = parts[0] || '';
    const subAction = parts[1] || '';
    if (action === 'tokens') {
      const out = await handleSpotTokensGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'candles') {
      const out = await handleSpotCandlesGet(request.url, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'balances') {
      const out = await handleSpotBalancesGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'limit') {
      if (subAction === 'orders') {
        const out = await handleSpotLimitOrdersGet(request.url, origin, env);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'create' && request.method === 'POST') {
        const out = await handleSpotLimitCreatePost(await request.json().catch(() => ({})), env, headers);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'cancel' && request.method === 'POST') {
        const out = await handleSpotLimitCancelPost(await request.json().catch(() => ({})), env);
        return jsonResponse(out.body, out.status, out.headers);
      }
    }
    if (action === 'dca') {
      if (subAction === 'orders') {
        const out = await handleSpotDcaOrdersGet(request.url, origin, env);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'create' && request.method === 'POST') {
        const out = await handleSpotDcaCreatePost(await request.json().catch(() => ({})), env, headers);
        return jsonResponse(out.body, out.status, out.headers);
      }
      if (subAction === 'cancel' && request.method === 'POST') {
        const out = await handleSpotDcaCancelPost(await request.json().catch(() => ({})), env);
        return jsonResponse(out.body, out.status, out.headers);
      }
    }
    if (action === 'record-fill' && request.method === 'POST') {
      const out = await handleSpotRecordFillPost(await request.json().catch(() => ({})), env, headers, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (action === 'swaps' && request.method === 'GET') {
      const out = await handleSpotSwapsGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
  }
  if (pathname.startsWith('/api/account/')) {
    const sub = pathname.slice('/api/account/'.length);
    if (sub === 'me' && request.method === 'GET') {
      const out = await handleAccountMeGet(request.url, origin, env);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (sub === 'session' && request.method === 'POST') {
      const out = await handleAccountSessionPost(await request.json().catch(() => ({})), env, headers, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (sub === 'session/revoke' && request.method === 'POST') {
      const out = await handleAccountSessionRevokePost(await request.json().catch(() => ({})), env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (sub === 'profile' && request.method === 'POST') {
      const out = await handleAccountProfilePost(await request.json().catch(() => ({})), env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (sub === 'wallets/link' && request.method === 'POST') {
      const out = await handleAccountWalletLinkPost(await request.json().catch(() => ({})), env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (sub === 'wallets/unlink' && request.method === 'POST') {
      const out = await handleAccountWalletUnlinkPost(await request.json().catch(() => ({})), env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (sub === 'compliance/request' && request.method === 'POST') {
      const out = await handleAccountComplianceRequestPost(await request.json().catch(() => ({})), env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (sub === 'compliance/webhook' && request.method === 'POST') {
      const rawBody = await request.text();
      const out = await handleAccountComplianceWebhookPost(rawBody, env, headers);
      return jsonResponse(out.body, out.status, out.headers);
    }
  }
  if (pathname === '/api/config/public') {
    const out = await handlePublicConfigGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/leaderboard') {
    const out = await handleLeaderboardGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/leaderboard/sync' && request.method === 'POST') {
    const out = await handleLeaderboardSyncPost(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/referrals/me') {
    const out = await handleReferralsMeGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/referrals/bind' && request.method === 'POST') {
    const out = await handleReferralsBindPost(await request.json().catch(() => ({})), env, headers);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/feed') {
    const out = await handleFeedGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/feed/post') {
    if (request.method === 'POST') {
      const out = await handleFeedPost(await request.json().catch(() => ({})), env, headers, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
    if (request.method === 'DELETE') {
      const out = await handleFeedDelete(await request.json().catch(() => ({})), env, headers, origin);
      return jsonResponse(out.body, out.status, out.headers);
    }
  }
  if (pathname === '/api/feed/delete' && request.method === 'POST') {
    const out = await handleFeedDelete(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/feed/like' && request.method === 'POST') {
    const out = await handleFeedLikePost(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/overview') {
    const out = await handleAdminOverviewGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/fee-atas') {
    const out = await handleAdminFeeAtasGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/config' && request.method === 'POST') {
    const out = await handleAdminConfigPost(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/compliance-policy' && request.method === 'POST') {
    const out = await handleAdminCompliancePolicyPost(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/account-kyc' && request.method === 'POST') {
    const out = await handleAdminAccountKycPost(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/waitlist') {
    const out = await handleAdminWaitlistGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/invite-code' && request.method === 'POST') {
    const out = await handleAdminInviteCodePost(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/notifications') {
    const out = await handleNotificationsGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/notifications' && request.method === 'GET') {
    const out = await handleAdminNotificationsGet(request.url, origin, env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/admin/notifications' && request.method === 'POST') {
    const out = await handleAdminNotificationsPost(await request.json().catch(() => ({})), env, headers, origin);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/waitlist/stats') {
    const out = await handleWaitlistStatsGet(env);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/waitlist/access') {
    const out = await handleWaitlistAccessGet(request.url, origin, env, headers);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/waitlist/join' && request.method === 'POST') {
    const out = await handleWaitlistJoinPost(await request.json().catch(() => ({})), env, headers);
    return jsonResponse(out.body, out.status, out.headers);
  }
  if (pathname === '/api/waitlist/verify-code' && request.method === 'POST') {
    const out = await handleWaitlistVerifyCodePost(await request.json().catch(() => ({})), env, headers);
    return jsonResponse(out.body, out.status, out.headers);
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname === 'www.bitmae.xyz') {
      const targetUrl = new URL(request.url);
      targetUrl.protocol = 'https:';
      targetUrl.hostname = 'bitmae.xyz';
      return Response.redirect(targetUrl.toString(), 301);
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        const edgeCacheable =
          request.method === 'GET' &&
          EDGE_CACHEABLE_PATHS.has(url.pathname) &&
          !request.headers.get('authorization') &&
          !PRIVATE_CACHE_QUERY_PARAMS.some((k) => url.searchParams.has(k));

        const edgeCache =
          edgeCacheable && typeof caches !== 'undefined' && caches?.default ? caches.default : null;
        const cacheKey = edgeCache ? new Request(url.toString(), { method: 'GET' }) : null;

        if (edgeCache && cacheKey) {
          const hit = await edgeCache.match(cacheKey).catch(() => null);
          if (hit) {
            const hitHeaders = new Headers(hit.headers);
            hitHeaders.set('X-Bitmae-Cache', 'HIT');
            return new Response(hit.body, {
              status: hit.status,
              statusText: hit.statusText,
              headers: hitHeaders
            });
          }
        }

        const response = await handleApiRequest(request, env);
        if (
          edgeCache &&
          cacheKey &&
          response.status === 200 &&
          (response.headers.get('cache-control') || '').includes('public')
        ) {
          const missHeaders = new Headers(response.headers);
          missHeaders.set('X-Bitmae-Cache', 'MISS');
          const outRes = new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: missHeaders
          });
          const putPromise = edgeCache.put(cacheKey, outRes.clone()).catch(() => {});
          if (typeof ctx?.waitUntil === 'function') {
            ctx.waitUntil(putPromise);
          }
          return outRes;
        }
        return response;
      } catch (err) {
        return jsonResponse({ ok: false, error: err?.message || 'Internal error' }, 500);
      }
    }
    if (env?.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      const ct = String(assetRes.headers.get('content-type') || '').toLowerCase();
      if (request.method === 'GET' && ct.includes('text/html')) {
        const html = await assetRes.text();
        const enriched = injectRouteSeoHtml(html, url.pathname);
        const headers = new Headers(assetRes.headers);
        headers.delete('content-length');
        return new Response(enriched, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers
        });
      }
      return assetRes;
    }
    return new Response('Not found', { status: 404 });
  },

  async scheduled(controller, env, ctx) {
    const task = Promise.allSettled([
      runScheduledLeaderboardSync(env),
      syncPacificaCatalogDiff(env)
    ]).catch(() => null);
    if (typeof ctx?.waitUntil === 'function') {
      ctx.waitUntil(task);
      return;
    }
    return task;
  }
};
