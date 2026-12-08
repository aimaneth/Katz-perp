import { handleMcpRequest } from '@katz/mcp';
import {
  CORS_HEADERS,
  getActionHeaders,
  handleActionsTradeGet,
  handleActionsTradePost,
  handleAdminConfigPost,
  handleAdminOverviewGet,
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
  handlePricesGet,
  handlePublicConfigGet,
  handleReferralsBindPost,
  handleReferralsMeGet,
  handleRpcProxyOptions,
  handleRpcProxyPost,
  handleTradesGet,
  handleVenuesGet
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

function readNodeBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const txt = Buffer.concat(chunks).toString('utf8');
        resolve(txt ? JSON.parse(txt) : {});
      } catch {
        resolve({});
      }
    });
  });
}

export function katzApiVitePlugin() {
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
          const out = await handleCandlesGet(req.url, origin);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/book') {
          const out = await handleBookGet(req.url, origin);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/trades') {
          const out = await handleTradesGet(req.url, origin);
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
          const out = await handleMainnetIncreasePost(await readNodeBody(req));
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
          const out = await handleMainnetSwapTxPost(await readNodeBody(req), resolvedEnv);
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
          const out = await handleMainnetPacificaActionPost(await readNodeBody(req), resolvedEnv);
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
                name: 'katz-perps-mcp',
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
          const out = await handleLeaderboardSyncPost(await readNodeBody(req), resolvedEnv);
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
          const out = await handleReferralsBindPost(await readNodeBody(req), resolvedEnv);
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
            const out = await handleFeedPost(await readNodeBody(req), resolvedEnv);
            res.writeHead(out.status, out.headers);
            res.end(JSON.stringify(out.body));
            return;
          }
          if (req.method === 'DELETE') {
            const out = await handleFeedDelete(await readNodeBody(req), resolvedEnv);
            res.writeHead(out.status, out.headers);
            res.end(JSON.stringify(out.body));
            return;
          }
        }

        if (urlPath === '/api/feed/delete' && req.method === 'POST') {
          const out = await handleFeedDelete(await readNodeBody(req), resolvedEnv);
          res.writeHead(out.status, out.headers);
          res.end(JSON.stringify(out.body));
          return;
        }

        if (urlPath === '/api/feed/like' && req.method === 'POST') {
          const out = await handleFeedLikePost(await readNodeBody(req), resolvedEnv);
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

        if (urlPath === '/api/admin/config' && req.method === 'POST') {
          const out = await handleAdminConfigPost(await readNodeBody(req), resolvedEnv);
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
    name: 'katz-api-middleware',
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
