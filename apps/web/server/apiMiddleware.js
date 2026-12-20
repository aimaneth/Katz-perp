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
  handleSpotTokensGet,
  handleTradesGet,
  handleVenuesGet,
  handleWaitlistAccessGet,
  handleWaitlistJoinPost,
  handleWaitlistStatsGet,
  handleWaitlistVerifyCodePost
} from './apiHandlers.js';

export * from './apiHandlers.js';

function mergeNonEmptyEnv(base = {}, extra = {}) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      out[k] = String(v);
    }
  }
  return out;
}

function readNodeRawBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

async function readNodeBody(req) {
  try {
    const txt = await readNodeRawBody(req);
    return txt ? JSON.parse(txt) : {};
  } catch {
    return {};
  }
}

export function bitmaeApiVitePlugin() {
  let resolvedEnv = { ...process.env };

  function attachMiddleware(server) {
    server.middlewares.use(async (req, res, next) => {
      const urlPath = (req.url || '').split('?')[0];
      if (!urlPath.startsWith('/api/')) return next();

      const host = req.headers.host || 'localhost:5173';
      const origin = `http://${host}`;

      if (req.method === 'OPTIONS') {
        if (urlPath === '/api/rpc') {
          const out = handleRpcProxyOptions(req.url, origin, resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(out.body === null ? undefined : JSON.stringify(out.body));
          return;
        }
        if (urlPath === '/api/actions/trade') {
          res.writeHead(204, getActionHeaders(resolvedEnv));
          res.end();
          return;
        }
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }

      try {
        if (urlPath === '/api/health') {
          const out = handleHealthGet(resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/prices') {
          const out = await handlePricesGet(resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/candles') {
          const out = await handleCandlesGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/book') {
          const out = await handleBookGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/trades') {
          const out = await handleTradesGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/rpc' && req.method === 'POST') {
          const out = await handleRpcProxyPost(req.url, origin, await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/pool-info') {
          const out = await handleMainnetPoolInfoGet(req.url, origin);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/positions') {
          const out = await handleMainnetPositionsGet(req.url, origin);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/trades') {
          const out = await handleMainnetTradesGet(req.url, origin);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/balances') {
          const out = await handleMainnetBalancesGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/increase' && req.method === 'POST') {
          const out = await handleMainnetIncreasePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/decrease' && req.method === 'POST') {
          const out = await handleMainnetDecreasePost(await readNodeBody(req));
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/swap-quote') {
          const out = await handleMainnetSwapQuoteGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/swap-tx' && req.method === 'POST') {
          const out = await handleMainnetSwapTxPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/tokens') {
          const out = await handleSpotTokensGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/candles') {
          const out = await handleSpotCandlesGet(req.url, origin);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/balances') {
          const out = await handleSpotBalancesGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/limit/orders') {
          const out = await handleSpotLimitOrdersGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/limit/create' && req.method === 'POST') {
          const out = await handleSpotLimitCreatePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/limit/cancel' && req.method === 'POST') {
          const out = await handleSpotLimitCancelPost(await readNodeBody(req), resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/dca/orders') {
          const out = await handleSpotDcaOrdersGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/dca/create' && req.method === 'POST') {
          const out = await handleSpotDcaCreatePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/dca/cancel' && req.method === 'POST') {
          const out = await handleSpotDcaCancelPost(await readNodeBody(req), resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/spot/record-fill' && req.method === 'POST') {
          const out = await handleSpotRecordFillPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/me' && req.method === 'GET') {
          const out = await handleAccountMeGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/session' && req.method === 'POST') {
          const out = await handleAccountSessionPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/session/revoke' && req.method === 'POST') {
          const out = await handleAccountSessionRevokePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/profile' && req.method === 'POST') {
          const out = await handleAccountProfilePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/wallets/link' && req.method === 'POST') {
          const out = await handleAccountWalletLinkPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/wallets/unlink' && req.method === 'POST') {
          const out = await handleAccountWalletUnlinkPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/compliance/request' && req.method === 'POST') {
          const out = await handleAccountComplianceRequestPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/account/compliance/webhook' && req.method === 'POST') {
          const rawBody = await readNodeRawBody(req);
          const out = await handleAccountComplianceWebhookPost(rawBody, resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/pacifica/info') {
          const out = await handleMainnetPacificaInfoGet(resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/pacifica/snapshot') {
          const out = await handleMainnetPacificaSnapshotGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/pacifica/action' && req.method === 'POST') {
          const out = await handleMainnetPacificaActionPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/history') {
          const out = await handleMainnetHistoryGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mainnet/swift-order' && req.method === 'POST') {
          const out = await handleMainnetSwiftOrderPost(await readNodeBody(req), resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/venues') {
          const out = await handleVenuesGet();
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/actions/trade') {
          const out =
            req.method === 'POST'
              ? await handleActionsTradePost(req.url, origin, await readNodeBody(req), resolvedEnv)
              : await handleActionsTradeGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/mcp') {
          if (req.method === 'GET') {
            res.writeHead(200, { 'content-type': 'application/json', ...CORS_HEADERS });
            res.end(
              JSON.stringify({
                name: 'bitmaes-mcp',
                transport: 'streamable-http',
                endpoint: `${origin}/api/mcp`
              })
            );
            return;
          }
          const rpcBody = await readNodeBody(req);
          const result = await handleMcpRequest(rpcBody, { headers: req.headers, origin, env: resolvedEnv });
          if (result === null) {
            res.writeHead(202, CORS_HEADERS);
            res.end();
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json', ...CORS_HEADERS });
          res.end(JSON.stringify(result));
          return;
        }

        if (urlPath === '/api/config/public') {
          const out = await handlePublicConfigGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/leaderboard') {
          const out = await handleLeaderboardGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/leaderboard/sync' && req.method === 'POST') {
          const out = await handleLeaderboardSyncPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/referrals/me') {
          const out = await handleReferralsMeGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/referrals/bind' && req.method === 'POST') {
          const out = await handleReferralsBindPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/feed') {
          const out = await handleFeedGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/feed/post') {
          if (req.method === 'POST') {
            const out = await handleFeedPost(await readNodeBody(req), resolvedEnv, req.headers);
            res.writeHead(out.status, out.headers);
            res.end(JSON.stringify(out.body));
            return;
          }
          if (req.method === 'DELETE') {
            const out = await handleFeedDelete(await readNodeBody(req), resolvedEnv, req.headers);
            res.writeHead(out.status, out.headers);
            res.end(JSON.stringify(out.body));
            return;
          }
        }

        if (urlPath === '/api/feed/delete' && req.method === 'POST') {
          const out = await handleFeedDelete(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/feed/like' && req.method === 'POST') {
          const out = await handleFeedLikePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/overview') {
          const out = await handleAdminOverviewGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/fee-atas') {
          const out = await handleAdminFeeAtasGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/config' && req.method === 'POST') {
          const out = await handleAdminConfigPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/compliance-policy' && req.method === 'POST') {
          const out = await handleAdminCompliancePolicyPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/account-kyc' && req.method === 'POST') {
          const out = await handleAdminAccountKycPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/waitlist') {
          const out = await handleAdminWaitlistGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/invite-code' && req.method === 'POST') {
          const out = await handleAdminInviteCodePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/notifications') {
          const out = await handleNotificationsGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/notifications' && req.method === 'GET') {
          const out = await handleAdminNotificationsGet(req.url, origin, resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/admin/notifications' && req.method === 'POST') {
          const out = await handleAdminNotificationsPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/waitlist/stats') {
          const out = await handleWaitlistStatsGet(resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/waitlist/access') {
          const out = await handleWaitlistAccessGet(req.url, origin, resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/waitlist/join' && req.method === 'POST') {
          const out = await handleWaitlistJoinPost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/waitlist/verify-code' && req.method === 'POST') {
          const out = await handleWaitlistVerifyCodePost(await readNodeBody(req), resolvedEnv, req.headers);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        res.writeHead(404, { 'content-type': 'application/json', ...CORS_HEADERS });
        res.end(JSON.stringify({ error: 'Not found' }));
      } catch (err) {
        res.writeHead(500, { 'content-type': 'application/json', ...CORS_HEADERS });
        res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
      }
    });
  }

  return {
    name: 'bitmae-api-middleware',
    async configResolved(config) {
      try {
        const { loadEnv } = await import('vite');
        const fileEnv = loadEnv(config.mode, config.envDir || config.root, '');
        resolvedEnv = mergeNonEmptyEnv(fileEnv, process.env);
      } catch {
        resolvedEnv = { ...process.env };
      }
    },
    configureServer: attachMiddleware,
    configurePreviewServer: attachMiddleware
  };
}
