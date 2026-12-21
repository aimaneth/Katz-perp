import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { bytesToBase58, sortJsonKeysRecursive } from '@bitmae/sdk';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let workerMod;
let bundledBytes = 0;

test('bundles server/worker.js cleanly under Cloudflare workerd conditions with zero Node built-ins', async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(webDir, 'server', 'worker.js')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['browser', 'module', 'main'],
    conditions: ['workerd', 'worker', 'module', 'import']
  });
  assert.equal(result.errors.length, 0);
  const code = result.outputFiles[0].text;
  bundledBytes = code.length;
  assert.ok(bundledBytes > 50_000);
  assert.doesNotMatch(code, /\bfrom\s+['"](fs\/promises|path|events|ws|net|tls)['"]/);
  assert.doesNotMatch(code, /@drift-labs\/sdk|initializeRevenueShare|drift-vendor/);
  workerMod = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  assert.equal(typeof workerMod.default?.fetch, 'function');
});

function mockAssets(label = 'SPA') {
  return {
    fetch: async (req) => new Response(`${label}:${new URL(req.url).pathname}`, { status: 200 })
  };
}

test('GET /api/health and SPA fallback delegate cleanly through Worker fetch', async () => {
  const env = { ASSETS: mockAssets('DIST'), BITMAE_CLUSTER: 'mainnet-beta' };
  const healthRes = await workerMod.default.fetch(new Request('https://bitmae.example/api/health'), env);
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.cluster, 'mainnet-beta');
  assert.equal(healthJson.marketsCount, 63);

  const spaRes = await workerMod.default.fetch(new Request('https://bitmae.example/portfolio'), env);
  assert.equal(spaRes.status, 200);
  assert.equal(await spaRes.text(), 'DIST:/portfolio');

  const missingRes = await workerMod.default.fetch(new Request('https://bitmae.example/api/nope'), env);
  assert.equal(missingRes.status, 404);
});

test('GET & POST /api/mcp forward Cloudflare env guardrails', async () => {
  const env = {
    ASSETS: mockAssets(),
    BITMAE_CLUSTER: 'mainnet-beta',
    BITMAE_MAX_NOTIONAL_USD: '150',
    BITMAE_MAX_LEVERAGE: '5',
    BITMAE_ALLOWED_MARKETS: 'SOL-PERP'
  };
  const infoRes = await workerMod.default.fetch(new Request('https://bitmae.example/api/mcp'), env);
  assert.equal(infoRes.status, 200);
  const info = await infoRes.json();
  assert.equal(info.name, 'bitmaes-mcp');

  const initRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    }),
    env
  );
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.result.serverInfo.name, 'bitmaes-mcp');

  const blockedRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'bitmae_place_order', arguments: { market: 'SOL-PERP', side: 'LONG', sizeUsd: 500, leverage: 2 } }
      })
    }),
    env
  );
  assert.equal(blockedRes.status, 200);
  const blockedJson = await blockedRes.json();
  assert.equal(blockedJson.result.isError, true);
  assert.ok(blockedJson.result.content[0].text.includes('maxNotionalUsd'));
});

test('GET & POST /api/actions/trade return PNG icons, dynamic chain IDs, and compiled tx base64', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('hermes.pyth.network')) {
      return Response.json({
        parsed: [{ id: 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d', price: { price: '18500000000', conf: '5000000', expo: -8, publish_time: Math.floor(Date.now() / 1000) } }]
      });
    }
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.method === 'getLatestBlockhash') {
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: { context: { slot: 100 }, value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 500 } }
      });
    }
    return new Response('unexpected upstream ' + u, { status: 500 });
  };

  try {
    const devGet = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/actions/trade?market=SOL-PERP'),
      { ASSETS: mockAssets(), BITMAE_CLUSTER: 'devnet' }
    );
    assert.equal(devGet.status, 200);
    assert.equal(devGet.headers.get('X-Blockchain-Ids'), 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1');
    const devAction = await devGet.json();
    assert.equal(devAction.icon, 'https://bitmae.example/tokens/sol.png');

    const mainGet = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/actions/trade?market=BTC-PERP'),
      { ASSETS: mockAssets(), BITMAE_CLUSTER: 'mainnet-beta' }
    );
    assert.equal(mainGet.status, 200);
    assert.equal(mainGet.headers.get('X-Blockchain-Ids'), 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
    const mainAction = await mainGet.json();
    assert.equal(mainAction.icon, 'https://bitmae.example/tokens/btc.png');

    const badPost = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/actions/trade?market=SOL-PERP', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({})
      }),
      { ASSETS: mockAssets(), BITMAE_CLUSTER: 'devnet' }
    );
    assert.equal(badPost.status, 400);

    const okPost = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/actions/trade?market=SOL-PERP&side=LONG&sizeUsd=100&leverage=5', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ account: '11111111111111111111111111111111' })
      }),
      { ASSETS: mockAssets(), BITMAE_CLUSTER: 'devnet' }
    );
    assert.equal(okPost.status, 200);
    const txPayload = await okPost.json();
    assert.equal(typeof txPayload.transaction, 'string');
    assert.ok(txPayload.transaction.length > 50);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('OPTIONS & POST /api/rpc enforce strict origin, method/program allowlist, CORS reflection, and rate limit', async () => {
  const origFetch = globalThis.fetch;
  let capturedUpstreamUrl = '';
  globalThis.fetch = async (url, init) => {
    capturedUpstreamUrl = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    return Response.json({ jsonrpc: '2.0', id: body.id, result: 424242 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      HELIUS_API_KEY: 'secret-test-key',
      BITMAE_ALLOWED_ORIGINS: 'https://custom.bitmae.trade'
    };

    // 1) Cross-origin OPTIONS & POST blocked (403, never ACAO: *)
    const evilOpt = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc', {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example' }
      }),
      env
    );
    assert.equal(evilOpt.status, 403);
    assert.equal(evilOpt.headers.get('Access-Control-Allow-Origin'), null);

    const evilPost = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'cf-connecting-ip': '203.0.113.1' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot' })
      }),
      env
    );
    assert.equal(evilPost.status, 403);
    assert.equal(evilPost.headers.get('Access-Control-Allow-Origin'), null);

    // 2) Missing Origin & Referer on non-local host blocked (403)
    const curlPost = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.2' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot' })
      }),
      env
    );
    assert.equal(curlPost.status, 403);

    // 3) Same-origin preflight & POST allowed with exact reflected origin (never *)
    const okOpt = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc', {
        method: 'OPTIONS',
        headers: { origin: 'https://bitmae.example' }
      }),
      env
    );
    assert.equal(okOpt.status, 204);
    assert.equal(okOpt.headers.get('Access-Control-Allow-Origin'), 'https://bitmae.example');
    assert.equal(okOpt.headers.get('Vary'), 'Origin');

    const okPost = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc?cluster=mainnet-beta', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '203.0.113.10'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'getSlot' })
      }),
      env
    );
    assert.equal(okPost.status, 200);
    assert.equal(okPost.headers.get('Access-Control-Allow-Origin'), 'https://bitmae.example');
    assert.notEqual(okPost.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal((await okPost.json()).result, 424242);
    assert.ok(capturedUpstreamUrl.includes('secret-test-key'));

    // 4) Custom origin from BITMAE_ALLOWED_ORIGINS allowed
    const customRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://custom.bitmae.trade',
          'cf-connecting-ip': '203.0.113.11'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'getSlot' })
      }),
      env
    );
    assert.equal(customRes.status, 200);
    assert.equal(customRes.headers.get('Access-Control-Allow-Origin'), 'https://custom.bitmae.trade');

    // 5) Disallowed method rejected
    const badMethod = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '203.0.113.12'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'requestAirdrop' })
      }),
      env
    );
    assert.equal(badMethod.status, 403);

    // 6) Foreign program blocked for getProgramAccounts
    const foreignGpa = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '203.0.113.13'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 12,
          method: 'getProgramAccounts',
          params: ['PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu']
        })
      }),
      env
    );
    assert.equal(foreignGpa.status, 403);

    // 6b) Newly allowed read-only RPC methods needed by browser cross-margin SDK work
    for (const mName of ['getMinimumBalanceForRentExemption', 'getFeeForMessage', 'getEpochInfo', 'getParsedAccountInfo']) {
      const mRes = await workerMod.default.fetch(
        new Request('https://bitmae.example/api/rpc', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://bitmae.example',
            'cf-connecting-ip': '203.0.113.14'
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: mName, method: mName, params: [] })
        }),
        env
      );
      assert.equal(mRes.status, 200, `${mName} should be allowed`);
    }

    // 7) Per-IP rate limiter triggers 429 after 180 requests
    let lastStatus = 200;
    let retryAfter = null;
    for (let i = 0; i < 181; i++) {
      const r = await workerMod.default.fetch(
        new Request('https://bitmae.example/api/rpc', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://bitmae.example',
            'cf-connecting-ip': '203.0.113.77'
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'getSlot' })
        }),
        env
      );
      lastStatus = r.status;
      retryAfter = r.headers.get('Retry-After');
    }
    assert.equal(lastStatus, 429);
    assert.equal(retryAfter, '10');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('/api/mainnet/* routes handle empty wallets, validation errors, and mocked pool/tx builders', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/v1/pool-info')) {
      return Response.json({
        longAvailableLiquidity: 50000000,
        shortAvailableLiquidity: 40000000,
        openFeePercent: 0.06
      });
    }
    if (u.includes('/v1/positions/increase')) {
      return Response.json({ serializedTxBase64: 'AQAAAAAAAA==' });
    }
    return new Response('unexpected ' + u, { status: 500 });
  };

  try {
    const env = { ASSETS: mockAssets() };
    const posRes = await workerMod.default.fetch(new Request('https://bitmae.example/api/mainnet/positions'), env);
    assert.equal(posRes.status, 200);
    assert.deepEqual((await posRes.json()).positions, []);

    const trdRes = await workerMod.default.fetch(new Request('https://bitmae.example/api/mainnet/trades'), env);
    assert.equal(trdRes.status, 200);
    assert.deepEqual((await trdRes.json()).trades, []);

    const poolRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pool-info?market=SOL-PERP'),
      env
    );
    assert.equal(poolRes.status, 200);
    assert.equal((await poolRes.json()).info.longAvailableLiquidity, 50000000);

    const badInc = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/increase', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ marketId: 'UNKNOWN-PERP', walletAddress: '11111111111111111111111111111111', collateralUsd: 20 })
      }),
      env
    );
    assert.equal(badInc.status, 400);

    const okInc = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/increase', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ marketId: 'SOL-PERP', walletAddress: '11111111111111111111111111111111', collateralUsd: 20 })
      }),
      env
    );
    assert.equal(okInc.status, 200);
    assert.equal((await okInc.json()).serializedTxBase64, 'AQAAAAAAAA==');

    const badDec = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/decrease', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ walletAddress: '11111111111111111111111111111111' })
      }),
      env
    );
    assert.equal(badDec.status, 400);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('/api/mainnet/swap-quote and /api/mainnet/swap-tx support platform fees and validation', async () => {
  const origFetch = globalThis.fetch;
  let capturedSwapBody = null;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/swap/v1/quote')) {
      return Response.json({
        inputMint: 'So11111111111111111111111111111111111111112',
        outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        inAmount: '100000000',
        outAmount: '18500000',
        otherAmountThreshold: '18407500',
        priceImpactPct: '0.0001',
        platformFee: { feeBps: 20 },
        routePlan: [{ swapInfo: { label: 'Raydium' } }]
      });
    }
    if (u.includes('/swap/v1/swap')) {
      capturedSwapBody = JSON.parse(init.body);
      return Response.json({ swapTransaction: 'AQSWAPTX==', lastValidBlockHeight: 999 });
    }
    return new Response('unexpected ' + u, { status: 500 });
  };

  try {
    const feeWallet = '11111111111111111111111111111111';
    const env = {
      ASSETS: mockAssets(),
      BITMAE_SWAP_FEE_WALLET: feeWallet,
      BITMAE_SWAP_FEE_BPS: '20'
    };

    const badSwap = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-quote?inputMint=SOL&outputMint=SOL&amount=1000000'),
      env
    );
    assert.equal(badSwap.status, 400);

    const quoteRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-quote?inputMint=SOL&outputMint=USDC&amount=100000000'),
      env
    );
    assert.equal(quoteRes.status, 200);
    const quoteJson = await quoteRes.json();
    assert.equal(quoteJson.ok, true);
    assert.equal(quoteJson.feeBps, 20);
    assert.ok(quoteJson.feeAccount);

    const txRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-tx', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userPublicKey: feeWallet,
          quoteResponse: quoteJson.rawQuote,
          outputMint: 'USDC'
        })
      }),
      env
    );
    assert.equal(txRes.status, 200);
    const txJson = await txRes.json();
    assert.equal(txJson.ok, true);
    assert.equal(txJson.swapTransaction, 'AQSWAPTX==');
    assert.equal(txJson.feeBps, 20);
    assert.equal(capturedSwapBody.feeAccount, quoteJson.feeAccount);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('/api/mainnet/history, /api/mainnet/swift-order & HELIUS_SENDER_URL fallback work cleanly', async () => {
  const origFetch = globalThis.fetch;
  let senderAttempted = false;
  let writeFallbackCalled = false;
  let capturedSwiftBody = null;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('sender.example.com')) {
      senderAttempted = true;
      return new Response('Sender requires Jito tip', { status: 400 });
    }
    if (u.includes('rpc.example.com')) {
      writeFallbackCalled = true;
      const rpcReq = JSON.parse(init.body);
      return Response.json({ jsonrpc: '2.0', id: rpcReq.id, result: '5FallbackSig111' });
    }
    if (u.includes('/trades/history')) {
      return Response.json({
        data: [
          { history_id: 'p1', symbol: 'SOL', side: 'close_long', amount: '2', price: '59', fee: '0.04', pnl: '4.2', event_type: 'fulfill_taker', created_at: 1796000000000 }
        ]
      });
    }
    if (u.includes('/funding/history')) {
      return Response.json({ data: [{ history_id: 'pf1', symbol: 'SOL', payout: '0.05', rate: '-0.0001', amount: '2', created_at: 1796000000000 }] });
    }
    if (u.endsWith('/info')) {
      return Response.json({ data: [{ symbol: 'SOL', max_leverage: 50 }, { symbol: 'BTC', max_leverage: 50 }] });
    }
    if (u.endsWith('/info/prices')) {
      return Response.json({ data: [{ symbol: 'SOL', mark: '59.1', funding: '0.0000125' }] });
    }
    if (u.includes('/account?account=')) {
      return Response.json({
        data: { balance: '500', account_equity: '520', available_to_spend: '450', available_to_withdraw: '440', total_margin_used: '50', cross_mmr: '8' }
      });
    }
    if (u.includes('/positions?account=')) {
      return Response.json({
        data: [{ symbol: 'SOL', side: 'bid', amount: '5', entry_price: '55', liquidation_price: '42', margin: '50' }]
      });
    }
    if (u.includes('/orders?account=')) {
      return Response.json({
        data: [{ order_id: 77, symbol: 'SOL', side: 'ask', order_type: 'limit', initial_amount: '2', filled_amount: '0', cancelled_amount: '0', price: '65', reduce_only: true, tif: 'GTC' }]
      });
    }
    if (u.includes('/account/builder_codes/approvals?account=')) {
      return Response.json({ data: [{ builder_code: 'bitmae', max_fee_rate: '0.0005' }] });
    }
    if (u.endsWith('/orders/create_market')) {
      capturedSwiftBody = JSON.parse(init.body);
      return Response.json({ success: true, data: { order_id: 8899 } });
    }
    if (u.includes('swift.drift.trade/orders')) {
      capturedSwiftBody = JSON.parse(init.body);
      return Response.json({ uuid: 'swift-e2e-1' });
    }
    return new Response('unexpected ' + u, { status: 500 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta',
      HELIUS_RPC_URL: 'https://rpc.example.com',
      HELIUS_SENDER_URL: 'https://sender.example.com/fast'
    };

    const badHist = await workerMod.default.fetch(new Request('https://bitmae.example/api/mainnet/history'), env);
    assert.equal(badHist.status, 400);

    const histRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/history?owner=So11111111111111111111111111111111111111112'),
      env
    );
    assert.equal(histRes.status, 200);
    const histJson = await histRes.json();
    assert.equal(histJson.ok, true);
    assert.equal(histJson.trades.length, 1);
    assert.equal(histJson.trades[0].pair, 'SOL-PERP');
    assert.equal(histJson.fundingPayments.length, 1);

    const pacInfoRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/info'),
      env
    );
    assert.equal(pacInfoRes.status, 200);
    const pacInfo = await pacInfoRes.json();
    assert.equal(pacInfo.ok, true);
    assert.equal(pacInfo.markets.length, 2);

    const pacSnapRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/snapshot?account=So11111111111111111111111111111111111111112'),
      env
    );
    assert.equal(pacSnapRes.status, 200);
    const pacSnap = await pacSnapRes.json();
    assert.equal(pacSnap.ok, true);
    assert.equal(pacSnap.userExists, true);
    assert.equal(pacSnap.positions.length, 1);
    assert.equal(pacSnap.openOrders.length, 1);

    const badPacAction = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: '/not/allowed', payload: { account: '1111', signature: 'sig', timestamp: 1 } })
      }),
      env
    );
    assert.equal(badPacAction.status, 403);

    const okPacAction = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '/orders/create_market',
          payload: {
            account: 'So11111111111111111111111111111111111111112',
            signature: 'Base58SigTest',
            timestamp: 1796000000000,
            symbol: 'SOL',
            amount: '1',
            side: 'bid'
          }
        })
      }),
      env
    );
    assert.equal(okPacAction.status, 200);
    const pacActJson = await okPacAction.json();
    assert.equal(pacActJson.ok, true);
    assert.equal(pacActJson.data.order_id, 8899);

    const badSwift = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swift-order', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ market_index: 0 })
      }),
      env
    );
    assert.equal(badSwift.status, 400);

    const okSwift = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swift-order', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          market_type: 'perp',
          market_index: 0,
          message: 'abcd',
          signature: 'AAAA',
          taker_authority: 'So11111111111111111111111111111111111111112',
          signing_authority: '11111111111111111111111111111111',
          referrer: '11111111111111111111111111111111'
        })
      }),
      env
    );
    assert.equal(okSwift.status, 200);
    const swiftJson = await okSwift.json();
    assert.equal(swiftJson.ok, true);
    assert.equal(swiftJson.orderId, 'swift-e2e-1');
    assert.equal(capturedSwiftBody?.signing_authority, '11111111111111111111111111111111');
    assert.equal(capturedSwiftBody?.referrer, '11111111111111111111111111111111');

    const sendRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc?cluster=mainnet-beta&lane=write', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '203.0.113.55'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'sendTransaction', params: ['AQ=='] })
      }),
      env
    );
    assert.equal(sendRes.status, 200);
    const sendJson = await sendRes.json();
    assert.equal(senderAttempted, true);
    assert.equal(writeFallbackCalled, true);
    assert.equal(sendJson.result, '5FallbackSig111');
  } finally {
    globalThis.fetch = origFetch;
  }
});

async function makeSignedWallet() {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  return { kp, pubB58: bytesToBase58(rawPub) };
}

let lastTestAuthTs = 0;

async function signAuth(walletObj, action, payload = {}) {
  lastTestAuthTs = Math.max(Date.now(), lastTestAuthTs + 1);
  const ts = lastTestAuthTs;
  const msg = `BITMAE_AUTH_V1|${action}|${walletObj.pubB58}|${ts}|${JSON.stringify(sortJsonKeysRecursive(payload))}`;
  const sigBuf = await crypto.subtle.sign('Ed25519', walletObj.kp.privateKey, new TextEncoder().encode(msg));
  return {
    wallet: walletObj.pubB58,
    action,
    timestamp: ts,
    signature: bytesToBase58(new Uint8Array(sigBuf)),
    payload
  };
}

test('Cloudflare Worker platform suite: Admin fees, dynamic Swap bps, Referrals, Leaderboard & Feed', async () => {
  const admin = await makeSignedWallet();
  const trader = await makeSignedWallet();
  const referrer = await makeSignedWallet();

  const seenSwapUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/swap/v1/quote')) {
      seenSwapUrls.push(u);
      return Response.json({
        inputMint: 'So11111111111111111111111111111111111111112',
        outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        inAmount: '100000000',
        outAmount: '6000000',
        otherAmountThreshold: '5900000',
        priceImpactPct: '0.0001',
        routePlan: [{ swapInfo: { label: 'Orca' } }]
      });
    }
    if (u.includes('/account?account=')) {
      return Response.json({
        data: { balance: '1000', account_equity: '1150', available_to_spend: '950', available_to_withdraw: '900', total_margin_used: '200', cross_mmr: '20' }
      });
    }
    if (u.includes('/positions?account=')) {
      return Response.json({
        data: [{ symbol: 'SOL', side: 'bid', amount: '10', entry_price: '55', liquidation_price: '40', margin: '100' }]
      });
    }
    if (u.includes('/orders?account=') || u.includes('/builder_codes/approvals') || u.includes('/funding/history')) {
      return Response.json({ data: [] });
    }
    if (u.includes('/trades/history')) {
      return Response.json({
        data: [
          { history_id: 't1', symbol: 'SOL', side: 'open_long', amount: '100', price: '58', fee: '2.5', pnl: '120', event_type: 'fulfill_taker', created_at: Date.now() - 3600_000 }
        ]
      });
    }
    return new Response('unexpected ' + u, { status: 500 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta',
      BITMAE_ADMIN_WALLETS: admin.pubB58,
      BITMAE_SWAP_FEE_WALLET: admin.pubB58,
      BITMAE_SWAP_FEE_BPS: '20'
    };

    // 1. Public config & admin check
    const cfgAdmin = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/config/public?wallet=${admin.pubB58}`),
      env
    )).json();
    assert.equal(cfgAdmin.ok, true);
    assert.equal(cfgAdmin.isAdmin, true);
    assert.equal(cfgAdmin.swapFeeBps, 20);

    // 2. Non-admin & tampered signature blocked on Admin POST
    const nonAdminBody = await signAuth(trader, 'admin_config', { swapFeeBps: 50 });
    const nonAdminRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/admin/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(nonAdminBody)
      }),
      env
    );
    assert.equal(nonAdminRes.status, 403);

    const badSigBody = await signAuth(admin, 'admin_config', { swapFeeBps: 35 });
    badSigBody.signature = '2'.repeat(88);
    const badSigRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/admin/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(badSigBody)
      }),
      env
    );
    assert.equal(badSigRes.status, 401);

    // 3. Admin updates live swap fee to 35 bps & invitee discount to 20%
    const okAdminBody = await signAuth(admin, 'admin_config', {
      swapFeeBps: 35,
      referralInviteeDiscountPct: 20,
      announcement: 'Season 1 Trading Rewards Live'
    });
    const okAdminRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/admin/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(okAdminBody)
      }),
      env
    );
    assert.equal(okAdminRes.status, 200);
    const okAdminJson = await okAdminRes.json();
    assert.equal(okAdminJson.config.swapFeeBps, 35);

    // Swap quote now picks up 35 bps
    await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-quote?inputMint=SOL&outputMint=USDC&amount=100000000'),
      env
    );
    assert.ok(seenSwapUrls[0].includes('platformFeeBps=35'));

    // 4. Bind referral & verify invitee discount (35 * 0.8 = 28 bps)
    const selfRefRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/referrals/bind', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(await signAuth(trader, 'bind_referral', { referrerWallet: trader.pubB58 }))
      }),
      env
    );
    assert.equal(selfRefRes.status, 400);

    const bindRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/referrals/bind', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(await signAuth(trader, 'bind_referral', { referrerWallet: referrer.pubB58 }))
      }),
      env
    );
    assert.equal(bindRes.status, 200);

    const rebindRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/referrals/bind', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(await signAuth(trader, 'bind_referral', { referrerWallet: admin.pubB58 }))
      }),
      env
    );
    assert.equal(rebindRes.status, 409);

    await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/mainnet/swap-quote?inputMint=SOL&outputMint=USDC&amount=100000000&taker=${trader.pubB58}`),
      env
    );
    assert.ok(seenSwapUrls[1].includes('platformFeeBps=28'));

    // 5. Leaderboard sync & referrer attribution
    const syncRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/leaderboard/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wallet: trader.pubB58, handle: 'alpha_bitmae' })
      }),
      env
    );
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.equal(syncJson.trader.handle, 'alpha_bitmae');
    assert.equal(syncJson.trader.volume7d, 5800);
    assert.ok(syncJson.trader.points > 0);

    const boardJson = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/leaderboard?window=7d&sort=points&wallet=${trader.pubB58}`),
      env
    )).json();
    assert.equal(boardJson.ok, true);
    assert.equal(boardJson.me.rank, 1);

    const refMe = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/referrals/me?wallet=${referrer.pubB58}`),
      env
    )).json();
    assert.equal(refMe.invitedCount, 1);
    assert.equal(refMe.referredVolumeUsd, 5800);

    // 6. Feed post with verified SOL-PERP position, spoof rejection, reply, like & delete
    const spoofPost = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/feed/post', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          await signAuth(trader, 'create_post', {
            marketId: 'ETH-PERP',
            body: 'Fake ETH position test',
            attachPositionMarketId: 'ETH-PERP'
          })
        )
      }),
      env
    );
    assert.equal(spoofPost.status, 400);

    const okPostRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/feed/post', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          await signAuth(trader, 'create_post', {
            handle: 'alpha_bitmae',
            marketId: 'SOL-PERP',
            side: 'LONG',
            leverage: 10,
            body: 'Breakout setup on SOL/USDC PERP!',
            attachPositionMarketId: 'SOL-PERP'
          })
        )
      }),
      env
    );
    assert.equal(okPostRes.status, 200);
    const okPostJson = await okPostRes.json();
    assert.equal(okPostJson.post.verifiedPosition.marketId, 'SOL-PERP');

    const replyRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/feed/post', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          await signAuth(referrer, 'create_post', {
            marketId: 'SOL-PERP',
            body: 'Nice verified entry!',
            parentId: okPostJson.post.id
          })
        )
      }),
      env
    );
    assert.equal(replyRes.status, 200);

    const likeRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/feed/like', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(await signAuth(referrer, 'like_post', { postId: okPostJson.post.id }))
      }),
      env
    );
    assert.equal(likeRes.status, 200);
    const likeJson = await likeRes.json();
    assert.equal(likeJson.liked, true);
    assert.equal(likeJson.likesCount, 1);

    const feedRes = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/feed?wallet=${referrer.pubB58}`),
      env
    )).json();
    assert.equal(feedRes.posts.length, 1);
    assert.equal(feedRes.posts[0].repliesCount, 1);
    assert.equal(feedRes.posts[0].likedByMe, true);

    const delRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/feed/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(await signAuth(admin, 'delete_post', { postId: okPostJson.post.id }))
      }),
      env
    );
    assert.equal(delRes.status, 200);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Cloudflare Worker Spot Terminal, SIWS Sessions, Multi-Wallet Linking & CeDeFi KYC Policy Gates', async () => {
  const admin = await makeSignedWallet();
  const primary = await makeSignedWallet();
  const secondary = await makeSignedWallet();
  const sasPda = (await makeSignedWallet()).pubB58;
  const nvdaxMint = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('lite-api.jup.ag/price/v3')) {
      return Response.json({
        [nvdaxMint]: { usdPrice: 132.45, priceChange24h: 1.85, liquidity: 2_500_000, decimals: 8 }
      });
    }
    if (u.includes('geckoterminal.com/api/v2/networks/solana/tokens/')) {
      return Response.json({ data: [{ id: 'solana_PoolNVDAx1111111111111111111111111111111' }] });
    }
    if (u.includes('geckoterminal.com/api/v2/networks/solana/pools/')) {
      return Response.json({
        data: { attributes: { ohlcv_list: [[1796003600, 131.0, 133.0, 130.5, 132.45, 5000]] } }
      });
    }
    if (u.includes('/trigger/v1/createOrder')) {
      return Response.json({ order: 'LimOrd111', requestId: 'r1', transaction: 'LIMIT_TX_B64' });
    }
    if (u.includes('/recurring/v1/createOrder')) {
      return Response.json({ requestId: 'r2', transaction: 'DCA_TX_B64' });
    }
    if (u.includes('/swap/v1/quote')) {
      return Response.json({
        inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        outputMint: nvdaxMint,
        inAmount: '100000000',
        outAmount: '75500000',
        otherAmountThreshold: '75000000',
        priceImpactPct: '0.0002',
        routePlan: [{ swapInfo: { label: 'Raydium CLMM' } }]
      });
    }
    if (u.includes('/swap/v1/swap')) {
      return Response.json({ swapTransaction: 'SWAP_TX_B64', lastValidBlockHeight: 999 });
    }
    if (u.includes('api.pacifica.fi/api/v1/orders/')) {
      return Response.json({ success: true, data: { order_id: 90125 } });
    }
    if (init?.method === 'POST') {
      const rpc = JSON.parse(init.body || '{}');
      if (rpc.method === 'getBalance') {
        return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { value: 2_500_000_000 } });
      }
      if (rpc.method === 'getTokenAccountsByOwner') {
        const prog = rpc.params?.[1]?.programId;
        if (prog === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb') {
          return Response.json({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              value: [
                {
                  account: {
                    data: {
                      parsed: {
                        info: { mint: nvdaxMint, tokenAmount: { amount: '150000000', decimals: 8 } }
                      }
                    }
                  }
                }
              ]
            }
          });
        }
        return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { value: [] } });
      }
    }
    return new Response('unexpected ' + u, { status: 404 });
  };

  try {
    const webhookSecret = 'bitmae-webhook-hmac-test-secret';
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta',
      BITMAE_ADMIN_WALLETS: admin.pubB58,
      BITMAE_KYC_WEBHOOK_SECRET: webhookSecret
    };

    // 1. Spot Tokens, Candles & Balances (SPL + Token-2022)
    const tokJson = await (await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/tokens'),
      env
    )).json();
    assert.equal(tokJson.ok, true);
    const nvdaxTok = tokJson.tokens.find((t) => t.symbol === 'NVDAx');
    assert.equal(nvdaxTok.usdPrice, 132.45);
    assert.equal(nvdaxTok.assetClass, 'stock');

    const candleJson = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/spot/candles?mint=${nvdaxMint}&interval=1h`),
      env
    )).json();
    assert.equal(candleJson.ok, true);
    assert.equal(candleJson.candles[0].close, 132.45);

    const balJson = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/spot/balances?wallet=${primary.pubB58}`),
      env
    )).json();
    assert.equal(balJson.ok, true);
    assert.equal(balJson.sol, 2.5);
    assert.equal(balJson.tokens[0].symbol, 'NVDAx');
    assert.equal(balJson.tokens[0].standard, 'Token-2022');
    assert.equal(balJson.tokens[0].amountUi, 1.5);

    // 2. Auto-provisioned Unified Account + SIWS Session Bearer Auth
    const acctJson = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/account/me?wallet=${primary.pubB58}`),
      env
    )).json();
    assert.equal(acctJson.ok, true);
    assert.ok(acctJson.account.accountId.startsWith('acct_'));
    assert.equal(acctJson.account.kycTier, 0);

    const loginRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(await signAuth(primary, 'siws_login', { domain: 'bitmae.example' }))
      }),
      env
    );
    assert.equal(loginRes.status, 200);
    const { sessionToken } = await loginRes.json();
    assert.ok(sessionToken && sessionToken.length >= 32);

    // Bearer token updates profile & posts to feed with zero second signature!
    const profRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/profile', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ wallet: primary.pubB58, payload: { handle: 'unified_bitmae', jurisdictionCountry: 'SG' } })
      }),
      env
    );
    assert.equal(profRes.status, 200);
    const profJson = await profRes.json();
    assert.equal(profJson.account.handle, 'unified_bitmae');
    assert.equal(profJson.account.jurisdictionCountry, 'SG');

    const bearerFeedRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/feed/post', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({
          wallet: primary.pubB58,
          payload: { marketId: 'NVDA-PERP', side: 'LONG', leverage: 5, body: 'Bullish NVDA earnings setup!' }
        })
      }),
      env
    );
    assert.equal(bearerFeedRes.status, 200);

    // 3. Link Secondary Wallet & Revoke SIWS Session
    const secProof = await signAuth(secondary, 'link_wallet', { primaryWallet: primary.pubB58 });
    const linkRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/wallets/link', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({
          wallet: primary.pubB58,
          payload: {
            secondaryWallet: secondary.pubB58,
            secondaryTimestamp: secProof.timestamp,
            secondarySignature: secProof.signature,
            label: 'Ledger Vault'
          }
        })
      }),
      env
    );
    assert.equal(linkRes.status, 200);
    const linkJson = await linkRes.json();
    assert.equal(linkJson.wallets.length, 2);

    const revRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/session/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ wallet: primary.pubB58 })
      }),
      env
    );
    assert.equal(revRes.status, 200);

    const revokedAttempt = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/profile', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ wallet: primary.pubB58, payload: { handle: 'should_fail' } })
      }),
      env
    );
    assert.equal(revokedAttempt.status, 401);

    // 4. Open DeFi Spot works on Tier 0 by default -> Admin flips stock_spot to Tier 1 KYC -> blocked 403 -> Webhook HMAC unlocks!
    const openLimitRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/limit/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          maker: primary.pubB58,
          inputMint: 'USDC',
          outputMint: 'NVDAx',
          makingAmount: '100000000',
          takingAmount: '80000000'
        })
      }),
      env
    );
    assert.equal(openLimitRes.status, 200);
    assert.equal((await openLimitRes.json()).transaction, 'LIMIT_TX_B64');

    const policyRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/admin/compliance-policy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          await signAuth(admin, 'admin_compliance_policy', {
            mode: 'hybrid_cedefi',
            kycProvider: 'sumsub',
            products: {
              stock_spot: { label: 'Tokenized Stock Spot', minKycTier: 1 },
              equity_perps: { label: 'Stocks & Index Perps', minKycTier: 1 }
            }
          })
        )
      }),
      env
    );
    assert.equal(policyRes.status, 200);

    // Gated stock perp opening blocked with 403 while reduce_only close remains allowed!
    const gatedPerpRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '/orders/create_market',
          payload: { account: primary.pubB58, symbol: 'NVDA', amount: '1', side: 'bid', reduce_only: false, timestamp: Date.now(), signature: 'sig' }
        })
      }),
      env
    );
    assert.equal(gatedPerpRes.status, 403);

    const reduceOnlyPerpRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '/orders/create_market',
          payload: { account: primary.pubB58, symbol: 'NVDA', amount: '1', side: 'ask', reduce_only: true, timestamp: Date.now(), signature: 'sig' }
        })
      }),
      env
    );
    assert.equal(reduceOnlyPerpRes.status, 200);

    const gatedSwapRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-tx', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userPublicKey: primary.pubB58,
          inputMint: 'USDC',
          outputMint: 'NVDAx',
          amountRaw: '100000000'
        })
      }),
      env
    );
    assert.equal(gatedSwapRes.status, 403);

    // Invalid HMAC rejected 401; valid HMAC-SHA256 upgrades user to Tier 1 + SAS PDA
    const webhookBody = JSON.stringify({
      wallet: primary.pubB58,
      provider: 'sas',
      kycTier: 1,
      kycStatus: 'approved',
      jurisdictionCountry: 'SG',
      attestationPda: sasPda,
      externalRefId: 'sumsub-app-42'
    });
    const badWh = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/compliance/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bitmae-webhook-signature': 'deadbeef' },
        body: webhookBody
      }),
      env
    );
    assert.equal(badWh.status, 401);

    const hmacKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(webhookSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const macHex = Array.from(
      new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(webhookBody))),
      (b) => b.toString(16).padStart(2, '0')
    ).join('');

    const okWh = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/compliance/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bitmae-webhook-signature': `sha256=${macHex}` },
        body: webhookBody
      }),
      env
    );
    assert.equal(okWh.status, 200);
    const whJson = await okWh.json();
    assert.equal(whJson.account.kycTier, 1);
    assert.equal(whJson.account.accountMode, 'cedefi');
    assert.equal(whJson.account.attestationPda, sasPda);

    const unlockedSwapRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-tx', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userPublicKey: primary.pubB58,
          inputMint: 'USDC',
          outputMint: 'NVDAx',
          amountRaw: '100000000'
        })
      }),
      env
    );
    assert.equal(unlockedSwapRes.status, 200);
    assert.equal((await unlockedSwapRes.json()).swapTransaction, 'SWAP_TX_B64');

    const dcaRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/dca/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          user: primary.pubB58,
          inputMint: 'USDC',
          outputMint: 'NVDAx',
          inAmount: 100_000_000,
          numberOfOrders: 4,
          intervalSec: 86_400
        })
      }),
      env
    );
    assert.equal(dcaRes.status, 200);
    assert.equal((await dcaRes.json()).transaction, 'DCA_TX_B64');

    // Edge Cache-Control headers on public vs wallet-scoped GET routes
    const pubSpotRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/tokens'),
      env
    );
    assert.equal(pubSpotRes.status, 200);
    assert.match(pubSpotRes.headers.get('cache-control') || '', /public.*s-maxage=10/);

    const pubCfgRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/config/public'),
      env
    );
    assert.equal(pubCfgRes.status, 200);
    assert.match(pubCfgRes.headers.get('cache-control') || '', /public.*s-maxage=10/);

    const privCfgRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/config/public?wallet=${primary.pubB58}`),
      env
    );
    assert.equal(privCfgRes.status, 200);
    assert.equal(privCfgRes.headers.get('cache-control'), 'private, no-store');

    const privAcctRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/account/me?wallet=${primary.pubB58}`),
      env
    );
    assert.equal(privAcctRes.status, 200);
    assert.equal(privAcctRes.headers.get('cache-control'), 'private, no-store');

    // Empty Spot candle response MUST NOT be public edge-cached, whereas non-empty is public
    const prevTestFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('11111111111111111111111111111111/pools')) {
        return Response.json({ data: [] });
      }
      if (u.includes('22222222222222222222222222222222/pools')) {
        return Response.json({
          data: [{ id: 'solana_TestPool11111111111111111111111111111111', attributes: { reserve_in_usd: '50000' } }]
        });
      }
      if (u.includes('/pools/TestPool11111111111111111111111111111111/ohlcv/')) {
        return Response.json({
          data: { attributes: { ohlcv_list: [[1700000000, 10, 12, 9, 11, 500], [1700003600, 11, 13, 10, 12.5, 650]] } }
        });
      }
      return prevTestFetch(url, init);
    };

    const emptyCandlesRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/candles?mint=11111111111111111111111111111111&interval=1h'),
      env
    );
    assert.equal(emptyCandlesRes.status, 200);
    const emptyBody = await emptyCandlesRes.json();
    assert.deepEqual(emptyBody.candles, []);
    assert.equal(emptyCandlesRes.headers.get('cache-control'), 'private, no-store');

    const okCandlesRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/candles?mint=22222222222222222222222222222222&interval=1h'),
      env
    );
    assert.equal(okCandlesRes.status, 200);
    const okCandlesBody = await okCandlesRes.json();
    assert.equal(okCandlesBody.candles.length, 2);
    assert.match(okCandlesRes.headers.get('cache-control') || '', /public.*s-maxage=15/);

    // 5. Multi-RPC 429 Failover + Read Coalescing + Infrastructure Health Endpoint
    const rpcCallUrls = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('primary-fail.example')) {
        rpcCallUrls.push('primary:429');
        return new Response('Too Many Requests', { status: 429 });
      }
      if (u.includes('backup-ok.example')) {
        rpcCallUrls.push('backup:200');
        const reqBody = JSON.parse(init?.body || '{}');
        return Response.json({ jsonrpc: '2.0', id: reqBody.id, result: { epoch: 888, slotIndex: 12 } });
      }
      return prevTestFetch(url, init);
    };

    const failEnv = {
      ...env,
      BITMAE_CLUSTER: 'mainnet-beta',
      HELIUS_RPC_URL: 'https://primary-fail.example',
      SOLANA_FALLBACK_RPC_URLS: 'https://backup-ok.example',
      JUPITER_API_KEY: 'pro-jup-secret-test',
      BITMAE_ALLOWED_ORIGINS: 'https://bitmae.example'
    };

    const r1 = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc?cluster=mainnet-beta', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '203.0.113.200'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'epoch-1', method: 'getEpochInfo', params: [] })
      }),
      failEnv
    );
    assert.equal(r1.status, 200);
    const j1 = await r1.json();
    assert.equal(j1.id, 'epoch-1');
    assert.equal(j1.result.epoch, 888);
    assert.deepEqual(rpcCallUrls, ['primary:429', 'backup:200']);

    const r2 = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc?cluster=mainnet-beta', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '203.0.113.201'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'epoch-2', method: 'getEpochInfo', params: [] })
      }),
      failEnv
    );
    assert.equal(r2.status, 200);
    const j2 = await r2.json();
    assert.equal(j2.id, 'epoch-2');
    assert.equal(j2.result.epoch, 888);
    assert.equal(rpcCallUrls.length, 2, 'Cached read should serve without re-hitting upstream RPC');

    const admRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/admin/overview?wallet=${admin.pubB58}`),
      failEnv
    );
    assert.equal(admRes.status, 200);
    const admJson = await admRes.json();
    assert.equal(admJson.infrastructure.heliusConfigured, true);
    assert.equal(admJson.infrastructure.jupiterKeyConfigured, true);
    assert.equal(admJson.infrastructure.kycWebhookConfigured, true);
    assert.ok(admJson.infrastructure.fallbackRpcsCount >= 3);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Waitlist Queue, Referral Priority Boost, Invite Gate Enforcement & Admin Controls', async () => {
  const admin = await makeSignedWallet();
  const outsider = await makeSignedWallet();
  const env = {
    ASSETS: mockAssets,
    BITMAE_ADMIN_WALLETS: admin.pubB58
  };

  // 1. Invite gate locked by default; admin wallet bypasses cleanly
  const unauthAccessRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/access'),
    env
  );
  assert.equal(unauthAccessRes.status, 200);
  const unauthAccess = await unauthAccessRes.json();
  assert.equal(unauthAccess.gateEnabled, true);
  assert.equal(unauthAccess.granted, false);
  assert.equal(unauthAccess.reason, 'invite_required');

  const adminAccessRes = await workerMod.default.fetch(
    new Request(`https://bitmae.example/api/waitlist/access?wallet=${admin.pubB58}`),
    env
  );
  assert.equal(adminAccessRes.status, 200);
  const adminAccess = await adminAccessRes.json();
  assert.equal(adminAccess.granted, true);
  assert.equal(adminAccess.isAdmin, true);

  // 2. Join waitlist -> referral boost -> idempotent duplicate email
  const jAliceRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.210' },
      body: JSON.stringify({
        email: 'Alice@Desk.xyz',
        role: 'Trader',
        monthlyVolumeBand: '< $50K',
        primaryVenue: 'Hyperliquid'
      })
    }),
    env
  );
  assert.equal(jAliceRes.status, 200);
  const jAlice = await jAliceRes.json();
  assert.equal(jAlice.ok, true);
  assert.equal(jAlice.alreadyRegistered, false);
  assert.equal(jAlice.position, 1);
  assert.ok(jAlice.referralCode.startsWith('BM-'));

  // Referred applicant earns referral boost for Alice & outranks base tier by volume/role
  const jBobRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.211' },
      body: JSON.stringify({
        email: 'bob@mm.xyz',
        wallet: outsider.pubB58,
        role: 'Market Maker',
        monthlyVolumeBand: '$100M',
        primaryVenue: 'dYdX',
        referredByCode: jAlice.referralCode
      })
    }),
    env
  );
  assert.equal(jBobRes.status, 200);
  const jBob = await jBobRes.json();
  assert.equal(jBob.position, 1);

  // Duplicate email updates idempotently without duplicate row or inflating referrals
  const jAliceDupRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.212' },
      body: JSON.stringify({
        email: 'alice@desk.xyz',
        role: 'Trader',
        monthlyVolumeBand: '$100K',
        primaryVenue: 'Hyperliquid'
      })
    }),
    env
  );
  assert.equal(jAliceDupRes.status, 200);
  const jAliceDup = await jAliceDupRes.json();
  assert.equal(jAliceDup.alreadyRegistered, true);
  assert.equal(jAliceDup.totalApplicants, 2);
  assert.equal(jAliceDup.entry.referralsCount, 1);

  // 3. Non-admin rejected from admin waitlist routes
  const nonAdminListRes = await workerMod.default.fetch(
    new Request(`https://bitmae.example/api/admin/waitlist?wallet=${outsider.pubB58}`),
    env
  );
  assert.equal(nonAdminListRes.status, 403);

  const nonAdminPostPayload = { action: 'create_code', code: 'HACK-9999', maxUses: 1 };
  const nonAdminSig = await signAuth(outsider, 'admin_invite_code', nonAdminPostPayload);
  const nonAdminPostRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/admin/invite-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(nonAdminSig)
    }),
    env
  );
  assert.equal(nonAdminPostRes.status, 403);

  // 4. Signed Admin create_code + approve_applicant
  const createPayload = { action: 'create_code', code: 'BITMAE-TEST-0001', tierLabel: 'GENESIS', maxUses: 1, note: 'QA' };
  const createAuth = await signAuth(admin, 'admin_invite_code', createPayload);
  const createRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/admin/invite-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(createAuth)
    }),
    env
  );
  assert.equal(createRes.status, 200);
  const createJson = await createRes.json();
  assert.equal(createJson.inviteCode.code, 'BITMAE-TEST-0001');

  const approvePayload = { action: 'approve_applicant', email: 'alice@desk.xyz', tierLabel: 'PRIME' };
  const approveAuth = await signAuth(admin, 'admin_invite_code', approvePayload);
  const approveRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/admin/invite-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(approveAuth)
    }),
    env
  );
  assert.equal(approveRes.status, 200);
  const approveJson = await approveRes.json();
  assert.equal(approveJson.applicant.status, 'approved');
  assert.ok(approveJson.inviteCode.code.startsWith('BITMAE-'));

  // 5. Invalid code fails; valid code unlocks passToken; second use blocked; revoke invalidates pass
  const badCodeRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/verify-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.213' },
      body: JSON.stringify({ code: 'BITMAE-XXXX-0000' })
    }),
    env
  );
  assert.equal(badCodeRes.status, 404);

  const redeemRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/verify-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.214' },
      body: JSON.stringify({ code: 'bitmae-test-0001', wallet: outsider.pubB58 })
    }),
    env
  );
  assert.equal(redeemRes.status, 200);
  const redeemJson = await redeemRes.json();
  assert.equal(redeemJson.granted, true);
  assert.ok(redeemJson.passToken);

  const passCheckRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/access', {
      headers: { 'x-bitmae-access-token': redeemJson.passToken }
    }),
    env
  );
  assert.equal(passCheckRes.status, 200);
  const passCheck = await passCheckRes.json();
  assert.equal(passCheck.granted, true);
  assert.equal(passCheck.reason, 'invite_pass');

  const exhaustedRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/verify-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.215' },
      body: JSON.stringify({ code: 'BITMAE-TEST-0001' })
    }),
    env
  );
  assert.equal(exhaustedRes.status, 403);

  const revokePayload = { action: 'revoke_code', code: 'BITMAE-TEST-0001' };
  const revokeAuth = await signAuth(admin, 'admin_invite_code', revokePayload);
  const revokeRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/admin/invite-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(revokeAuth)
    }),
    env
  );
  assert.equal(revokeRes.status, 200);

  const revokedCheckRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/access', {
      headers: { 'x-bitmae-access-token': redeemJson.passToken }
    }),
    env
  );
  const revokedCheck = await revokedCheckRes.json();
  assert.equal(revokedCheck.granted, false);

  // 6. Toggle gate open grants access without code, stats endpoint safe & non-PII
  const openGatePayload = { action: 'toggle_gate', enabled: false };
  const openGateAuth = await signAuth(admin, 'admin_invite_code', openGatePayload);
  const openGateRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/admin/invite-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(openGateAuth)
    }),
    env
  );
  assert.equal(openGateRes.status, 200);

  const openAccessRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/access'),
    env
  );
  const openAccess = await openAccessRes.json();
  assert.equal(openAccess.gateEnabled, false);
  assert.equal(openAccess.granted, true);
  assert.equal(openAccess.reason, 'gate_open');

  const statsRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/stats'),
    env
  );
  assert.equal(statsRes.status, 200);
  const stats = await statsRes.json();
  assert.equal(stats.totalApplicants, 2);
  assert.equal(stats.gateEnabled, false);
});

test('Verified Spot swap fill telemetry, deduplication, VIP upgrade & Waitlist BM- code referral binding', async () => {
  const refUser = await makeSignedWallet();
  const referee = await makeSignedWallet();
  const wrongSigner = await makeSignedWallet();

  const txSig = bytesToBase58(new Uint8Array(64).fill(7));
  const badTxSig = bytesToBase58(new Uint8Array(64).fill(9));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('pacifica')) {
      return Response.json({ data: [] });
    }
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.method === 'getTransaction') {
      const requestedSig = body.params?.[0];
      if (requestedSig === badTxSig) {
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            meta: { err: null },
            transaction: {
              message: {
                accountKeys: [{ pubkey: wrongSigner.pubB58, signer: true }]
              }
            }
          }
        });
      }
      if (requestedSig === txSig) {
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            meta: { err: null },
            transaction: {
              message: {
                accountKeys: [{ pubkey: referee.pubB58, signer: true }]
              }
            }
          }
        });
      }
      return Response.json({ jsonrpc: '2.0', id: body.id, result: null });
    }
    return new Response('unexpected upstream ' + u, { status: 500 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta'
    };

    const joinRefRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/waitlist/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'refhost@bitmae.xyz',
          wallet: refUser.pubB58,
          role: 'Trader',
          monthlyVolumeBand: '$100K',
          primaryVenue: 'Other'
        })
      }),
      env
    );
    assert.equal(joinRefRes.status, 200);
    const joinRefJson = await joinRefRes.json();
    const bmCode = joinRefJson.referralCode || joinRefJson.entry?.referralCode || '';
    assert.match(bmCode, /^BM-[A-Z0-9]{4,16}$/);

    const joinRefereeRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/waitlist/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'referee@bitmae.xyz',
          wallet: referee.pubB58,
          role: 'Trader',
          monthlyVolumeBand: '$100K',
          primaryVenue: 'Other',
          referredByCode: bmCode
        })
      }),
      env
    );
    assert.equal(joinRefereeRes.status, 200);

    const refMeBeforeRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/referrals/me?wallet=${referee.pubB58}`),
      env
    );
    assert.equal(refMeBeforeRes.status, 200);
    const refMeBefore = await refMeBeforeRes.json();
    assert.equal(refMeBefore.suggestedReferrerWallet, refUser.pubB58);
    assert.equal(refMeBefore.referrerWallet || '', '');
    assert.match(String(refMeBefore.waitlistReferralCode || ''), /^BM-[A-Z0-9]{4,16}$/);

    const bindSigned = await signAuth(referee, 'bind_referral', { referrerWallet: bmCode });
    const bindRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/referrals/bind', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bindSigned)
      }),
      env
    );
    assert.equal(bindRes.status, 200);
    const bindJson = await bindRes.json();
    assert.equal(bindJson.referrerWallet, refUser.pubB58);

    const badFillRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/record-fill', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          wallet: referee.pubB58,
          txSignature: badTxSig,
          inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          outputMint: 'So11111111111111111111111111111111111111112',
          notionalUsd: 60000,
          feeBps: 15
        })
      }),
      env
    );
    assert.equal(badFillRes.status, 400);

    const okFillRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/record-fill', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          wallet: referee.pubB58,
          txSignature: txSig,
          inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          outputMint: 'So11111111111111111111111111111111111111112',
          notionalUsd: 60000,
          feeBps: 15
        })
      }),
      env
    );
    assert.equal(okFillRes.status, 200);
    const okFillJson = await okFillRes.json();
    assert.equal(okFillJson.ok, true);
    assert.equal(okFillJson.duplicate, false);
    assert.ok((okFillJson.trader?.volumeAll || 0) >= 60000);
    assert.equal(okFillJson.trader?.tierName, 'Silver');

    const dupFillRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/record-fill', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          wallet: referee.pubB58,
          txSignature: txSig,
          inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
          outputMint: 'So11111111111111111111111111111111111111112',
          notionalUsd: 60000,
          feeBps: 15
        })
      }),
      env
    );
    assert.equal(dupFillRes.status, 200);
    const dupFillJson = await dupFillRes.json();
    assert.equal(dupFillJson.ok, true);
    assert.equal(dupFillJson.duplicate, true);

    const refStatsRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/referrals/me?wallet=${refUser.pubB58}`),
      env
    );
    assert.equal(refStatsRes.status, 200);
    const refStats = await refStatsRes.json();
    assert.ok((refStats.referredVolumeUsd || 0) >= 60000);
    assert.ok((refStats.kickbackEarnedUsd || 0) > 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Canonical bitmae.xyz redirect, edge HTML SEO injection & GEO/discovery static assets', async () => {
  const fs = require('node:fs');
  const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');

  const htmlEnv = {
    ASSETS: {
      fetch: async () =>
        new Response(indexHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        })
    }
  };

  // 1. Canonical www -> apex 301 redirect preserving path + query
  const wwwRes = await workerMod.default.fetch(
    new Request('https://www.bitmae.xyz/waitlist?wref=BM-123456'),
    htmlEnv
  );
  assert.equal(wwwRes.status, 301);
  assert.equal(wwwRes.headers.get('location'), 'https://bitmae.xyz/waitlist?wref=BM-123456');

  // 2. Per-route SEO HTML injection
  const homeHtml = await (await workerMod.default.fetch(new Request('https://bitmae.xyz/'), htmlEnv)).text();
  assert.match(homeHtml, /<link rel="canonical" href="https:\/\/bitmae\.xyz\/" \/>/);
  assert.match(homeHtml, /<meta property="og:image" content="https:\/\/bitmae\.xyz\/og-image\.png" \/>/);
  assert.match(homeHtml, /"@type": "FAQPage"/);

  const marketsHtml = await (await workerMod.default.fetch(new Request('https://bitmae.xyz/markets'), htmlEnv)).text();
  assert.match(marketsHtml, /All Markets — 80\+ Perps &amp; 100\+ Spot \/ xStocks \| Bitmae/);
  assert.match(marketsHtml, /<link rel="canonical" href="https:\/\/bitmae\.xyz\/markets" \/>/);

  const waitlistHtml = await (await workerMod.default.fetch(new Request('https://bitmae.xyz/waitlist'), htmlEnv)).text();
  assert.match(waitlistHtml, /Private Access &amp; Invite Code \| Bitmae/);
  assert.match(waitlistHtml, /<link rel="canonical" href="https:\/\/bitmae\.xyz\/waitlist" \/>/);

  const adminHtml = await (await workerMod.default.fetch(new Request('https://bitmae.xyz/admin'), htmlEnv)).text();
  assert.match(adminHtml, /<meta name="robots" content="noindex, nofollow" \/>/);

  // 3. Static SEO, GEO (llms.txt), MCP discovery, security & OG preview assets
  const robots = fs.readFileSync(path.join(webDir, 'public', 'robots.txt'), 'utf8');
  assert.match(robots, /GPTBot/);
  assert.match(robots, /PerplexityBot/);
  assert.match(robots, /Sitemap: https:\/\/bitmae\.xyz\/sitemap\.xml/);

  const sitemap = fs.readFileSync(path.join(webDir, 'public', 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /https:\/\/bitmae\.xyz\/markets/);
  assert.match(sitemap, /https:\/\/bitmae\.xyz\/llms\.txt/);

  const llms = fs.readFileSync(path.join(webDir, 'public', 'llms.txt'), 'utf8');
  assert.match(llms, /https:\/\/bitmae\.xyz/);
  assert.match(llms, /80\+/);

  const llmsFull = fs.readFileSync(path.join(webDir, 'public', 'llms-full.txt'), 'utf8');
  assert.match(llmsFull, /Diamond/);

  const mcpWellKnown = JSON.parse(
    fs.readFileSync(path.join(webDir, 'public', '.well-known', 'mcp.json'), 'utf8')
  );
  assert.equal(mcpWellKnown.endpoint, 'https://bitmae.xyz/api/mcp');
  assert.equal(mcpWellKnown.capabilities.withdrawalTools, false);

  const secTxt = fs.readFileSync(path.join(webDir, 'public', '.well-known', 'security.txt'), 'utf8');
  assert.match(secTxt, /https:\/\/bitmae\.xyz\/\.well-known\/security\.txt/);

  const ogPng = fs.readFileSync(path.join(webDir, 'public', 'og-image.png'));
  assert.equal(ogPng.readUInt32BE(16), 1200);
  assert.equal(ogPng.readUInt32BE(20), 630);
});

test('Transactional waitlist confirmation & invite approval emails via Cloudflare send_email, Resend API & graceful fallback', async () => {
  const admin = await makeSignedWallet();
  const sentCfEmails = [];

  const cfEnv = {
    ASSETS: mockAssets(),
    BITMAE_ADMIN_WALLETS: admin.pubB58,
    BITMAE_SITE_URL: 'https://bitmae.xyz',
    BITMAE_EMAIL_FROM: 'access@bitmae.xyz',
    BITMAE_EMAIL_FROM_NAME: 'Bitmae',
    EMAIL: {
      send: async (msg) => {
        sentCfEmails.push(msg);
        return { messageId: `cf-msg-${sentCfEmails.length}` };
      }
    }
  };

  // 1. Waitlist signup triggers confirmation email via Cloudflare send_email binding
  const joinRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/waitlist/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'alpha@desk.xyz',
        role: 'Institutional',
        monthlyVolumeBand: '$10M',
        primaryVenue: 'Other'
      })
    }),
    cfEnv
  );
  assert.equal(joinRes.status, 200);
  const joinJson = await joinRes.json();
  assert.equal(joinJson.emailDelivery?.sent, true);
  assert.equal(joinJson.emailDelivery?.provider, 'cloudflare-email');
  assert.equal(sentCfEmails.length, 1);
  assert.equal(sentCfEmails[0].to, 'alpha@desk.xyz');
  assert.equal(sentCfEmails[0].from?.email, 'access@bitmae.xyz');
  assert.match(sentCfEmails[0].subject, /Queue #/);
  assert.ok(sentCfEmails[0].html.includes(`/?wref=${joinJson.referralCode}`));
  assert.ok(sentCfEmails[0].text.includes(joinJson.referralCode));

  // 2. Signed admin approve_applicant triggers approval email with /waitlist?code=... deep link
  const approveSigned = await signAuth(admin, 'admin_invite_code', {
    action: 'approve_applicant',
    email: 'alpha@desk.xyz',
    tierLabel: 'PRIME'
  });
  const approveRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/admin/invite-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(approveSigned)
    }),
    cfEnv
  );
  assert.equal(approveRes.status, 200);
  const approveJson = await approveRes.json();
  const issuedCode = approveJson.inviteCode?.code;
  assert.ok(issuedCode);
  assert.equal(approveJson.emailDelivery?.sent, true);
  assert.equal(approveJson.emailDelivery?.provider, 'cloudflare-email');
  assert.equal(sentCfEmails.length, 2);
  assert.equal(sentCfEmails[1].to, 'alpha@desk.xyz');
  assert.ok(sentCfEmails[1].html.includes(`/waitlist?code=${issuedCode}`));
  assert.ok(sentCfEmails[1].text.includes(issuedCode));

  // 3. Resend HTTP API fallback via admin resend_invite_email
  const origFetch = globalThis.fetch;
  let resendAuth = '';
  let resendPayload = null;
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://api.resend.com/emails') {
      resendAuth = init?.headers?.authorization || init?.headers?.Authorization || '';
      resendPayload = JSON.parse(init?.body || '{}');
      return Response.json({ id: 're_msg_99' }, { status: 200 });
    }
    return new Response('unexpected upstream ' + url, { status: 500 });
  };

  try {
    const resendEnv = {
      ASSETS: mockAssets(),
      BITMAE_ADMIN_WALLETS: admin.pubB58,
      BITMAE_SITE_URL: 'https://bitmae.xyz',
      BITMAE_EMAIL_FROM: 'access@bitmae.xyz',
      RESEND_API_KEY: 're_test_secret_123'
    };
    const resendSigned = await signAuth(admin, 'admin_invite_code', {
      action: 'resend_invite_email',
      email: 'alpha@desk.xyz'
    });
    const resendRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/admin/invite-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(resendSigned)
      }),
      resendEnv
    );
    assert.equal(resendRes.status, 200);
    const resendJson = await resendRes.json();
    assert.equal(resendJson.emailDelivery?.sent, true);
    assert.equal(resendJson.emailDelivery?.provider, 'resend');
    assert.equal(resendJson.emailDelivery?.messageId, 're_msg_99');
    assert.equal(resendAuth, 'Bearer re_test_secret_123');
    assert.deepEqual(resendPayload?.to, ['alpha@desk.xyz']);
    assert.ok(resendPayload?.html?.includes(`/waitlist?code=${issuedCode}`));
    assert.ok(resendPayload?.text?.includes(issuedCode));
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. Graceful skip when neither email provider is configured
  const skipSigned = await signAuth(admin, 'admin_invite_code', {
    action: 'resend_invite_email',
    email: 'alpha@desk.xyz'
  });
  const skipRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/admin/invite-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(skipSigned)
    }),
    { ASSETS: mockAssets(), BITMAE_ADMIN_WALLETS: admin.pubB58 }
  );
  assert.equal(skipRes.status, 200);
  const skipJson = await skipRes.json();
  assert.equal(skipJson.emailDelivery?.sent, false);
  assert.equal(skipJson.emailDelivery?.skipped, true);
  assert.equal(skipJson.emailDelivery?.provider, 'none');
});

test('Pacifica Builder Program: approval/revoke action forwarding, dynamic fee_rate & Admin builder telemetry', async () => {
  const admin = await makeSignedWallet();
  const trader1 = await makeSignedWallet();
  const trader2 = await makeSignedWallet();

  const capturedBodies = {};
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/trades/history?builder_code=BITMAE')) {
      return Response.json({
        data: [
          {
            history_id: 'bld-h1',
            account: trader1.pubB58,
            symbol: 'SOL',
            amount: '10',
            price: '100',
            builder_fee: '0.5',
            created_at: Date.now() - 5000
          },
          {
            history_id: 'bld-h2',
            account: trader2.pubB58,
            symbol: 'BTC',
            amount: '0.02',
            price: '50000',
            builder_fee: '0.5',
            created_at: Date.now() - 2000
          }
        ]
      });
    }
    if (u.endsWith('/account/builder_codes/approve')) {
      capturedBodies.approve = JSON.parse(init?.body || '{}');
      return Response.json({ success: true, data: { approved: true } });
    }
    if (u.endsWith('/orders/create_market')) {
      capturedBodies.order = JSON.parse(init?.body || '{}');
      return Response.json({ success: true, data: { order_id: 'ord-bld-1' } });
    }
    if (u.endsWith('/account/builder_codes/revoke')) {
      capturedBodies.revoke = JSON.parse(init?.body || '{}');
      return Response.json({ success: true, data: { revoked: true } });
    }
    return new Response('unexpected upstream ' + u, { status: 500 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta',
      BITMAE_ADMIN_WALLETS: admin.pubB58,
      PACIFICA_BUILDER_CODE: 'BITMAE',
      VITE_PACIFICA_MAX_FEE_RATE: '0.0005'
    };

    // 1. Admin overview returns aggregated builder telemetry from /trades/history?builder_code=BITMAE
    const overviewRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/admin/overview?wallet=${admin.pubB58}`),
      env
    );
    assert.equal(overviewRes.status, 200);
    const overviewJson = await overviewRes.json();
    assert.equal(overviewJson.builderMetrics?.builderCode, 'BITMAE');
    assert.equal(overviewJson.builderMetrics?.tradesCount, 2);
    assert.equal(overviewJson.builderMetrics?.uniqueTraders, 2);
    assert.equal(overviewJson.builderMetrics?.volumeUsd, 2000);
    assert.equal(overviewJson.builderMetrics?.feesUsd, 1);

    // 2. Approve builder code action forwards signed payload cleanly
    const approveRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '/account/builder_codes/approve',
          payload: {
            account: trader1.pubB58,
            signature: '5ApproveSig111111111111111111111111111111111',
            timestamp: Date.now(),
            expiry_window: 5000,
            builder_code: 'BITMAE',
            max_fee_rate: '0.0005'
          }
        })
      }),
      env
    );
    assert.equal(approveRes.status, 200);
    assert.equal(capturedBodies.approve?.builder_code, 'BITMAE');
    assert.equal(capturedBodies.approve?.max_fee_rate, '0.0005');

    // 3. Market order preserves builder_code and dynamic fee_rate
    const orderRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '/orders/create_market',
          payload: {
            account: trader1.pubB58,
            signature: '5OrderSig11111111111111111111111111111111111',
            timestamp: Date.now(),
            expiry_window: 5000,
            symbol: 'SOL',
            amount: '1',
            side: 'bid',
            slippage_percent: '1.00',
            reduce_only: false,
            client_order_id: 'cid-bld-1',
            builder_code: 'BITMAE',
            fee_rate: '0.0003'
          }
        })
      }),
      env
    );
    assert.equal(orderRes.status, 200);
    assert.equal(capturedBodies.order?.builder_code, 'BITMAE');
    assert.equal(capturedBodies.order?.fee_rate, '0.0003');

    // 4. Revoke builder code action forwards signed payload cleanly
    const revokeRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '/account/builder_codes/revoke',
          payload: {
            account: trader1.pubB58,
            signature: '5RevokeSig1111111111111111111111111111111111',
            timestamp: Date.now(),
            expiry_window: 5000,
            builder_code: 'BITMAE'
          }
        })
      }),
      env
    );
    assert.equal(revokeRes.status, 200);
    assert.equal(capturedBodies.revoke?.builder_code, 'BITMAE');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Mainnet & Spot wallet balances resolve USDC via getMultipleAccounts ATA fallback when getTokenAccountsByOwner is 403-blocked', async () => {
  const targetWallet = 'E371iq7MxaV4k6byr731JgWK1nQu6Cu7Dfv5ZMUD5GjE';
  const usdcAta = 'BWGD65yfJ8h853kE8FbTLMkuTPZys86irFatoJsJ61XS';
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.method === 'getTokenAccountsByOwner') {
      return Response.json(
        { jsonrpc: '2.0', id: body.id, error: { code: -32602, message: 'Request blocked' } },
        { status: 403 }
      );
    }
    if (body.method === 'getBalance') {
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: { context: { slot: 100 }, value: 35412428 }
      });
    }
    if (body.method === 'getMultipleAccounts') {
      const addrs = Array.isArray(body.params?.[0]) ? body.params[0] : [];
      if (addrs.length > 10) {
        return Response.json(
          { jsonrpc: '2.0', id: body.id, error: { code: -32602, message: 'A maximum of 10 accounts is allowed.' } },
          { status: 403 }
        );
      }
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          context: { slot: 100 },
          value: addrs.map((addr) =>
            addr === usdcAta
              ? {
                  data: {
                    parsed: {
                      info: {
                        mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
                        owner: targetWallet,
                        tokenAmount: {
                          amount: '10485489',
                          decimals: 6,
                          uiAmount: 10.485489
                        }
                      }
                    }
                  }
                }
              : null
          )
        }
      });
    }
    return new Response('unexpected upstream ' + String(url), { status: 500 });
  };

  try {
    const env = { ASSETS: mockAssets(), BITMAE_CLUSTER: 'mainnet-beta' };

    const mainnetBalRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/mainnet/balances?wallet=${targetWallet}&cluster=mainnet-beta&refresh=1`),
      env
    );
    assert.equal(mainnetBalRes.status, 200);
    const mainnetBal = await mainnetBalRes.json();
    assert.equal(mainnetBal.ok, true);
    assert.equal(mainnetBal.sol, 0.035412428);
    assert.equal(mainnetBal.usdc, 10.485489);

    const spotBalRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/spot/balances?wallet=${targetWallet}&refresh=1`),
      env
    );
    assert.equal(spotBalRes.status, 200);
    const spotBal = await spotBalRes.json();
    assert.equal(spotBal.ok, true);
    assert.equal(spotBal.sol, 0.035412428);
    const usdcTok = (spotBal.tokens || []).find((t) => t.symbol === 'USDC');
    assert.ok(usdcTok, 'USDC should be returned in Spot tokens via ATA fallback');
    assert.equal(usdcTok.amountUi, 10.485489);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('GET /api/admin/fee-atas enforces admin auth, chunks getMultipleAccounts to <= 10 accounts, and reports SPL/Token-2022 readiness', async () => {
  const adminWallet = 'E371iq7MxaV4k6byr731JgWK1nQu6Cu7Dfv5ZMUD5GjE';
  const nonAdminWallet = '11111111111111111111111111111111';
  const usdcAta = 'BWGD65yfJ8h853kE8FbTLMkuTPZys86irFatoJsJ61XS';
  const observedBatchSizes = [];
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.method === 'getMultipleAccounts') {
      const addrs = Array.isArray(body.params?.[0]) ? body.params[0] : [];
      observedBatchSizes.push(addrs.length);
      if (addrs.length > 10) {
        return Response.json(
          { jsonrpc: '2.0', id: body.id, error: { code: -32602, message: 'A maximum of 10 accounts is allowed.' } },
          { status: 403 }
        );
      }
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          context: { slot: 100 },
          value: addrs.map((addr) =>
            addr === usdcAta
              ? { lamports: 2039280, owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: ['', 'base64'] }
              : null
          )
        }
      });
    }
    if (body.method === 'getMinimumBalanceForRentExemption') {
      const size = Number(body.params?.[0] || 165);
      return Response.json({
        jsonrpc: '2.0',
        id: body.id,
        result: size > 165 ? 2157600 : 2039280
      });
    }
    return new Response('unexpected upstream ' + String(url), { status: 500 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta',
      BITMAE_ADMIN_WALLETS: adminWallet,
      BITMAE_SWAP_FEE_WALLET: adminWallet
    };

    const unauthRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/admin/fee-atas?wallet=${nonAdminWallet}&preset=core`),
      env
    );
    assert.equal(unauthRes.status, 403);

    const badTreasuryRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/admin/fee-atas?wallet=${adminWallet}&treasury=not-a-pubkey&preset=core`),
      env
    );
    assert.equal(badTreasuryRes.status, 400);

    const defaultRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/admin/fee-atas?wallet=${adminWallet}&preset=core`),
      env
    );
    assert.equal(defaultRes.status, 200);
    const defaultJson = await defaultRes.json();
    assert.equal(defaultJson.ok, true);
    assert.equal(defaultJson.treasuryWallet, defaultJson.configuredSwapFeeWallet || adminWallet);

    const coreRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/admin/fee-atas?wallet=${adminWallet}&treasury=${adminWallet}&preset=core`),
      env
    );
    assert.equal(coreRes.status, 200);
    const coreJson = await coreRes.json();
    assert.equal(coreJson.ok, true);
    assert.equal(coreJson.treasuryWallet, adminWallet);
    assert.equal(coreJson.readyCount, 1);
    assert.equal(coreJson.missingCount, 11);
    assert.equal(coreJson.totalCount, 12);
    assert.ok(coreJson.estRentSol > 0);
    assert.equal(coreJson.estBatches, 2);

    const usdcItem = coreJson.items.find((i) => i.symbol === 'USDC');
    assert.ok(usdcItem);
    assert.equal(usdcItem.exists, true);
    assert.equal(usdcItem.standard, 'SPL');

    const nvdaxItem = coreJson.items.find((i) => i.symbol === 'NVDAx');
    assert.ok(nvdaxItem);
    assert.equal(nvdaxItem.exists, false);
    assert.equal(nvdaxItem.standard, 'Token-2022');

    const stocksRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/admin/fee-atas?wallet=${adminWallet}&treasury=${adminWallet}&preset=stocks`),
      env
    );
    assert.equal(stocksRes.status, 200);
    const stocksJson = await stocksRes.json();
    assert.equal(stocksJson.ok, true);
    assert.equal(stocksJson.totalCount, 17);
    assert.equal(stocksJson.readyCount, 1);
    assert.equal(stocksJson.missingCount, 16);
    assert.ok(observedBatchSizes.length >= 4);
    assert.ok(observedBatchSizes.every((len) => len > 0 && len <= 10));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Dynamic SKHYNIX-PERP book/candles, Stop/TWAP/Edit action forwarding, TWAP snapshot merge & scheduled cron sync', async () => {
  const trader = await makeSignedWallet();
  const capturedActions = {};
  let sawTwapSnapshotFetch = false;
  let sawScheduledBuilderFetch = false;
  let sawSkBookFetch = false;
  let sawSkKlineFetch = false;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/book?') && u.includes('symbol=SKHYNIX')) {
      sawSkBookFetch = true;
      return Response.json({
        data: {
          l: [
            [{ p: '149.5', a: '10', n: 2 }],
            [{ p: '150.2', a: '8', n: 1 }]
          ]
        }
      });
    }
    if (u.includes('/kline?') && u.includes('symbol=SKHYNIX')) {
      sawSkKlineFetch = true;
      const nowMs = Math.floor(Date.now() / 3600_000) * 3600_000;
      return Response.json({
        data: [
          { t: nowMs - 3600_000, o: '148.0', h: '151.0', l: '147.5', c: '150.0', v: '1250' },
          { t: nowMs, o: '150.0', h: '152.0', l: '149.2', c: '151.4', v: '980' }
        ]
      });
    }
    if (u.includes('/orders/twap?account=')) {
      sawTwapSnapshotFetch = true;
      return Response.json({
        data: [
          {
            order_id: 'twap-sk-501',
            client_order_id: 'cl-twap-sk-501',
            symbol: 'SKHYNIX',
            side: 'bid',
            amount: '20',
            filled_amount: '5',
            duration_in_seconds: 900,
            slippage_percent: '0.01',
            created_at: Date.now() - 10_000
          }
        ]
      });
    }
    if (u.includes('/account?account=')) {
      return Response.json({
        data: { balance: '500', account_equity: '510', available_to_spend: '450', available_to_withdraw: '440', total_margin_used: '50', cross_mmr: '8' }
      });
    }
    if (u.includes('/positions?account=') || u.includes('/orders?account=') || u.includes('/account/builder_codes/approvals?account=')) {
      return Response.json({ data: [] });
    }
    for (const actionPath of [
      '/orders/stop/create',
      '/orders/stop/cancel',
      '/orders/edit',
      '/orders/twap/create',
      '/orders/twap/cancel'
    ]) {
      if (u.endsWith(actionPath) && init?.method === 'POST') {
        capturedActions[actionPath] = JSON.parse(init.body || '{}');
        return Response.json({ success: true, data: { order_id: `ok-${actionPath}` } });
      }
    }
    if (u.includes('/trades/history?builder_code=BITMAE')) {
      sawScheduledBuilderFetch = true;
      return Response.json({
        data: [
          {
            history_id: 'cron-h1',
            account: trader.pubB58,
            symbol: 'SKHYNIX',
            amount: '5',
            price: '150',
            builder_fee: '0.35',
            created_at: Date.now() - 1000
          }
        ]
      });
    }
    if (u.includes('/trades/history') || u.includes('/funding/history')) {
      return Response.json({ data: [] });
    }
    if (u.endsWith('/info')) {
      return Response.json({
        data: [
          { symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 50 },
          { symbol: 'SKHYNIX', instrument_type: 'perpetual', max_leverage: 20 }
        ]
      });
    }
    if (u.endsWith('/info/prices')) {
      return Response.json({ data: [{ symbol: 'SKHYNIX', mark: '150.1', funding: '0.00001' }] });
    }
    return new Response('unexpected ' + u, { status: 500 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta',
      PACIFICA_BUILDER_CODE: 'BITMAE',
      VITE_PACIFICA_MAX_FEE_RATE: '0.0005'
    };

    const bookRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/book?market=SKHYNIX-PERP'),
      env
    );
    assert.equal(bookRes.status, 200);
    const bookJson = await bookRes.json();
    assert.equal(sawSkBookFetch, true);
    assert.equal(bookJson.marketId, 'SKHYNIX-PERP');
    assert.ok(bookJson.bids.length > 0 && bookJson.asks.length > 0);

    const candleRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/candles?market=SKHYNIX-PERP&interval=1h&limit=20'),
      env
    );
    assert.equal(candleRes.status, 200);
    const candleJson = await candleRes.json();
    assert.equal(sawSkKlineFetch, true);
    assert.equal(candleJson.marketId, 'SKHYNIX-PERP');
    assert.equal(candleJson.candles.length, 2);

    const ts = Date.now();
    // Dynamically discovered SKHYNIX classifies as equity_perps and enforces compliance gates on /orders/stop/create
    const gatedStopRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/pacifica/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: '/orders/stop/create',
          payload: {
            account: trader.pubB58,
            signature: '5StopCreateSig111111111111111111111111111111',
            timestamp: ts - 1,
            expiry_window: 5000,
            symbol: 'SKHYNIX',
            side: 'bid',
            reduce_only: false,
            stop_order: {
              amount: '2',
              stop_price: '155',
              trigger_price_type: 'mark_price',
              client_order_id: 'cl-stop-gated'
            }
          }
        })
      }),
      env
    );
    assert.equal(gatedStopRes.status, 403);

    const actionTests = [
      {
        path: '/orders/stop/create',
        payload: {
          account: trader.pubB58,
          signature: '5StopCreateSig111111111111111111111111111111',
          timestamp: ts,
          expiry_window: 5000,
          symbol: 'ASTER',
          side: 'bid',
          reduce_only: false,
          stop_order: {
            amount: '2',
            stop_price: '155',
            trigger_price_type: 'mark_price',
            client_order_id: 'cl-stop-1'
          }
        }
      },
      {
        path: '/orders/stop/cancel',
        payload: {
          account: trader.pubB58,
          signature: '5StopCancelSig111111111111111111111111111111',
          timestamp: ts + 1,
          expiry_window: 5000,
          symbol: 'ASTER',
          order_id: 'stop-101'
        }
      },
      {
        path: '/orders/edit',
        payload: {
          account: trader.pubB58,
          signature: '5EditOrderSig1111111111111111111111111111111',
          timestamp: ts + 2,
          expiry_window: 5000,
          symbol: 'ASTER',
          order_id: 'limit-202',
          price: '149.5'
        }
      },
      {
        path: '/orders/twap/create',
        payload: {
          account: trader.pubB58,
          signature: '5TwapCreateSig111111111111111111111111111111',
          timestamp: ts + 3,
          expiry_window: 5000,
          symbol: 'ASTER',
          side: 'bid',
          amount: '10',
          reduce_only: false,
          duration_in_seconds: 900,
          slippage_percent: '0.01',
          client_order_id: 'cl-twap-1'
        }
      },
      {
        path: '/orders/twap/cancel',
        payload: {
          account: trader.pubB58,
          signature: '5TwapCancelSig111111111111111111111111111111',
          timestamp: ts + 4,
          expiry_window: 5000,
          symbol: 'ASTER',
          order_id: 'twap-sk-501'
        }
      }
    ];

    for (const tc of actionTests) {
      const res = await workerMod.default.fetch(
        new Request('https://bitmae.example/api/mainnet/pacifica/action', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(tc)
        }),
        env
      );
      assert.equal(res.status, 200, `${tc.path} should succeed`);
      const json = await res.json();
      assert.equal(json.ok, true);
      assert.ok(capturedActions[tc.path], `${tc.path} should be forwarded upstream`);
    }
    assert.equal(capturedActions['/orders/stop/create'].stop_order.stop_price, '155');
    assert.equal(capturedActions['/orders/twap/create'].duration_in_seconds, 900);

    const snapRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/mainnet/pacifica/snapshot?account=${trader.pubB58}`),
      env
    );
    assert.equal(snapRes.status, 200);
    const snapJson = await snapRes.json();
    assert.equal(sawTwapSnapshotFetch, true);
    assert.ok(snapJson.openOrders.some((o) => o.orderId === 'twap-sk-501' && o.marketId === 'SKHYNIX-PERP'));

    assert.equal(typeof workerMod.default?.scheduled, 'function');
    const waitList = [];
    await workerMod.default.scheduled(
      { cron: '*/15 * * * *', scheduledTime: Date.now() },
      env,
      { waitUntil: (p) => waitList.push(p) }
    );
    await Promise.all(waitList);
    assert.equal(sawScheduledBuilderFetch, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Dynamic Spot 100+ catalog merge, ?mints= batch enrichment, safety audit metadata & unknown wallet holding enrichment', async () => {
  const trader = await makeSignedWallet();
  const popcatMint = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
  const orcaMint = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE';

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('price/v3')) {
      return Response.json({
        'So11111111111111111111111111111111111111112': { usdPrice: 182.5, priceChange24h: 2.1, liquidity: 500_000_000, decimals: 9 }
      });
    }
    if (u.includes('/tokens/v2/toptrending/24h')) {
      return Response.json([
        {
          id: popcatMint,
          symbol: 'POPCAT',
          name: 'Popcat',
          icon: 'https://cdn.example/popcat.png',
          decimals: 9,
          isVerified: true,
          usdPrice: 0.44,
          mcap: 430_000_000,
          liquidity: 4_800_000,
          stats24h: { priceChange: 15.2, buyVolume: 9_000_000, sellVolume: 8_000_000 },
          audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 15.0 }
        }
      ]);
    }
    if (u.includes('/tokens/v2/toptraded/24h')) {
      return Response.json([
        {
          id: orcaMint,
          symbol: 'ORCA',
          name: 'Orca',
          icon: 'https://cdn.example/orca.png',
          decimals: 6,
          isVerified: true,
          usdPrice: 3.2,
          mcap: 170_000_000,
          liquidity: 7_500_000,
          stats24h: { priceChange: 5.4, buyVolume: 4_200_000, sellVolume: 4_000_000 },
          audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true }
        }
      ]);
    }
    if (u.includes('/tokens/v2/toporganicscore/24h')) {
      return Response.json([]);
    }
    if (u.includes('/tokens/v2/search?query=')) {
      return Response.json([
        {
          id: popcatMint,
          symbol: 'POPCAT',
          name: 'Popcat',
          icon: 'https://cdn.example/popcat.png',
          decimals: 9,
          isVerified: true,
          usdPrice: 0.45,
          mcap: 440_000_000,
          liquidity: 4_900_000,
          stats24h: { priceChange: 16.0, buyVolume: 9_500_000, sellVolume: 8_200_000 },
          audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true }
        }
      ]);
    }
    if (init?.method === 'POST') {
      const rpc = JSON.parse(init.body || '{}');
      if (rpc.method === 'getBalance') {
        return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { value: 1_500_000_000 } });
      }
      if (rpc.method === 'getTokenAccountsByOwner') {
        const prog = rpc.params?.[1]?.programId;
        if (prog === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA') {
          return Response.json({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              value: [
                {
                  account: {
                    data: {
                      parsed: {
                        info: { mint: popcatMint, tokenAmount: { amount: '50000000000', decimals: 9 } }
                      }
                    }
                  }
                }
              ]
            }
          });
        }
        return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { value: [] } });
      }
    }
    return new Response('unexpected ' + u, { status: 404 });
  };

  try {
    const env = { ASSETS: mockAssets(), BITMAE_CLUSTER: 'mainnet-beta' };

    const catRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/tokens?refresh=1'),
      env
    );
    assert.equal(catRes.status, 200);
    const catJson = await catRes.json();
    assert.equal(catJson.ok, true);
    assert.equal(catJson.curatedCount, 32);
    assert.ok(catJson.dynamicCount >= 2);
    assert.ok(catJson.totalCount >= 34);
    const popcat = catJson.tokens.find((t) => t.mint === popcatMint);
    assert.ok(popcat);
    assert.equal(popcat.isTrending, true);
    assert.equal(popcat.isVerified, true);
    assert.equal(popcat.volume24h, 17_000_000);
    assert.equal(popcat.mcap, 430_000_000);
    assert.equal(popcat.audit?.mintAuthorityDisabled, true);

    const searchJson = await (await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/tokens?q=POPCAT'),
      env
    )).json();
    assert.equal(searchJson.ok, true);
    assert.equal(searchJson.tokens[0].isVerified, true);
    assert.equal(searchJson.tokens[0].mcap, 440_000_000);

    const mintsJson = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/spot/tokens?mints=${popcatMint}`),
      env
    )).json();
    assert.equal(mintsJson.ok, true);
    assert.equal(mintsJson.byMint[popcatMint].usdPrice, 0.45);
    assert.equal(mintsJson.byMint[popcatMint].volume24h, 17_700_000);

    const balJson = await (await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/spot/balances?wallet=${trader.pubB58}&refresh=1`),
      env
    )).json();
    assert.equal(balJson.ok, true);
    assert.equal(balJson.sol, 1.5);
    const heldPop = balJson.tokens.find((t) => t.mint === popcatMint);
    assert.ok(heldPop, 'Unknown held POPCAT should be enriched dynamically');
    assert.equal(heldPop.symbol, 'POPCAT');
    assert.equal(heldPop.name, 'Popcat');
    assert.equal(heldPop.usdPrice, 0.45);
    assert.equal(heldPop.logoUrl, 'https://cdn.example/popcat.png');
    assert.equal(heldPop.isVerified, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Candle ?before= history pagination, Ed25519 replay blocking, mutation origin guard & dynamic deep-link SEO', async () => {
  const trader = await makeSignedWallet();
  const fs = require('node:fs');
  const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const beforeSec = 1_750_000_000;
  const popcatMint = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.pacifica.fi/api/v1/kline') && u.includes('end_time=')) {
      return Response.json({
        data: [
          { t: (beforeSec - 3600) * 1000, o: '140', h: '142', l: '139', c: '141', v: '100' },
          { t: (beforeSec + 3600) * 1000, o: '150', h: '152', l: '149', c: '151', v: '50' }
        ]
      });
    }
    if (u.includes('geckoterminal.com/api/v2/networks/solana/tokens/')) {
      return Response.json({ data: [{ id: 'solana_PoolPag11111111111111111111111111111111', attributes: { reserve_in_usd: '100000' } }] });
    }
    if (u.includes('geckoterminal.com/api/v2/networks/solana/pools/') && u.includes(`before_timestamp=${beforeSec}`)) {
      return Response.json({
        data: {
          attributes: {
            ohlcv_list: [[beforeSec - 3600, 0.4, 0.42, 0.39, 0.41, 9000]]
          }
        }
      });
    }
    if (u.includes('/trades/history')) return Response.json({ data: [] });
    if (u.includes('/funding/history')) return Response.json({ data: [] });
    if (u.includes('/account?account=')) return Response.json({ data: { balance: '100', account_equity: '100' } });
    if (u.includes('/positions?account=')) return Response.json({ data: [] });
    return new Response('unexpected ' + u, { status: 404 });
  };

  try {
    const env = {
      ASSETS: {
        fetch: async () =>
          new Response(indexHtml, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          })
      },
      BITMAE_CLUSTER: 'mainnet-beta'
    };

    // 1. Perp & Spot candle pagination with ?before=
    const perpCandlesRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/candles?market=SOL-PERP&interval=1h&limit=200&before=${beforeSec}`),
      env
    );
    assert.equal(perpCandlesRes.status, 200);
    const perpCandlesJson = await perpCandlesRes.json();
    assert.equal(perpCandlesJson.candles.length, 1);
    assert.ok(perpCandlesJson.candles[0].time < beforeSec);

    const spotCandlesRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/spot/candles?mint=${popcatMint}&interval=1h&limit=200&before=${beforeSec}`),
      env
    );
    assert.equal(spotCandlesRes.status, 200);
    const spotCandlesJson = await spotCandlesRes.json();
    assert.equal(spotCandlesJson.candles.length, 1);
    assert.ok(spotCandlesJson.candles[0].time < beforeSec);

    // 2. Signature replay protection: exact same signed payload succeeds once, then 401 on replay
    const signedSessionBody = await signAuth(trader, 'siws_login', {});
    const firstLogin = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://bitmae.example' },
        body: JSON.stringify(signedSessionBody)
      }),
      env
    );
    assert.equal(firstLogin.status, 200);

    const replayLogin = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/account/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://bitmae.example' },
        body: JSON.stringify(signedSessionBody)
      }),
      env
    );
    assert.equal(replayLogin.status, 401);

    // 3. Unauthorized cross-origin mutation request blocked with 403
    const evilOriginRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/leaderboard/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
        body: JSON.stringify({ wallet: trader.pubB58 })
      }),
      env
    );
    assert.equal(evilOriginRes.status, 403);

    // 4. Dynamic /trade/:market & /spot/:asset edge SEO HTML injection
    const tradeDeepHtml = await (await workerMod.default.fetch(
      new Request('https://bitmae.xyz/trade/NVDA-PERP'),
      env
    )).text();
    assert.match(tradeDeepHtml, /<title>NVDA-PERP Perpetual Futures \| Bitmae<\/title>/);
    assert.match(tradeDeepHtml, /<link rel="canonical" href="https:\/\/bitmae\.xyz\/trade\/NVDA-PERP" \/>/);

    const spotDeepHtml = await (await workerMod.default.fetch(
      new Request('https://bitmae.xyz/spot/POPCAT'),
      env
    )).text();
    assert.match(spotDeepHtml, /<title>POPCAT\/USDC Spot Trading \| Bitmae<\/title>/);
    assert.match(spotDeepHtml, /<link rel="canonical" href="https:\/\/bitmae\.xyz\/spot\/POPCAT" \/>/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker /api/rpc fast routing (sender, swqos_only, jito fallback) and /api/mainnet/swap-tx priorityTier forwarding', async () => {
  const origFetch = globalThis.fetch;
  const seenRpcTargets = [];
  const seenRpcBodies = [];
  const seenSwapBodies = [];

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('jito-custom.example.com')) {
      seenRpcTargets.push(u);
      return new Response('Jito busy', { status: 503 });
    }
    if (u.includes('sender.example.com')) {
      seenRpcTargets.push(u);
      const body = JSON.parse(init.body);
      seenRpcBodies.push(body);
      return Response.json({ jsonrpc: '2.0', id: body.id, result: '5SenderFastSig111' });
    }
    if (u.includes('write-rpc.example.com')) {
      seenRpcTargets.push(u);
      const body = JSON.parse(init.body);
      seenRpcBodies.push(body);
      return Response.json({ jsonrpc: '2.0', id: body.id, result: '5WriteFallbackSig222' });
    }
    if (u.includes('/swap/v1/swap')) {
      seenSwapBodies.push(JSON.parse(init.body));
      return Response.json({ swapTransaction: 'AQSWAPPRI==', lastValidBlockHeight: 8888 });
    }
    return new Response('unexpected ' + u, { status: 404 });
  };

  try {
    const env = {
      ASSETS: mockAssets(),
      BITMAE_CLUSTER: 'mainnet-beta',
      HELIUS_RPC_URL: 'https://write-rpc.example.com',
      HELIUS_SENDER_URL: 'https://sender.example.com/fast',
      JITO_BLOCK_ENGINE_URL: 'https://jito-custom.example.com/api/v1/transactions'
    };

    // (a) sender=1&swqos=1 routes to Helius Sender with ?swqos_only=true, skipPreflight: true, maxRetries: 0
    const senderRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc?cluster=mainnet-beta&lane=write&sender=1&swqos=1', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '198.51.100.11'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: ['AQ=='] })
      }),
      env
    );
    assert.equal(senderRes.status, 200);
    assert.equal((await senderRes.json()).result, '5SenderFastSig111');
    assert.ok(seenRpcTargets[0].includes('sender.example.com/fast?swqos_only=true'));
    assert.equal(seenRpcBodies[0].params[1].skipPreflight, true);
    assert.equal(seenRpcBodies[0].params[1].maxRetries, 0);

    // (b) sender=0 bypasses Helius Sender straight to writeRpcUrl
    const noSenderRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc?cluster=mainnet-beta&lane=write&sender=0', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '198.51.100.12'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'sendTransaction', params: ['AQ=='] })
      }),
      env
    );
    assert.equal(noSenderRes.status, 200);
    assert.equal((await noSenderRes.json()).result, '5WriteFallbackSig222');
    assert.equal(seenRpcTargets[1], 'https://write-rpc.example.com');

    // (c) jito=1 attempts JITO_BLOCK_ENGINE_URL first and falls back cleanly on error
    const jitoFallbackRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/rpc?cluster=mainnet-beta&lane=write&jito=1&sender=1', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://bitmae.example',
          'cf-connecting-ip': '198.51.100.13'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'sendTransaction', params: ['AQ=='] })
      }),
      env
    );
    assert.equal(jitoFallbackRes.status, 200);
    assert.equal((await jitoFallbackRes.json()).result, '5SenderFastSig111');
    assert.ok(seenRpcTargets[2].includes('jito-custom.example.com'));
    assert.equal(seenRpcTargets[3], 'https://sender.example.com/fast');

    // (d) /api/mainnet/swap-tx forwards priorityTier: 'VeryHigh' -> jitoTipLamports & 'High' -> priorityLevelWithMaxLamports
    const sampleQuote = {
      inputMint: 'So11111111111111111111111111111111111111112',
      outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      inAmount: '1000000',
      outAmount: '150000'
    };
    const highSwapRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-tx', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://bitmae.example' },
        body: JSON.stringify({
          userPublicKey: '11111111111111111111111111111111',
          quoteResponse: sampleQuote,
          priorityTier: 'High'
        })
      }),
      env
    );
    assert.equal(highSwapRes.status, 200);
    const highSwapJson = await highSwapRes.json();
    assert.equal(highSwapJson.usedJitoTip, false);
    assert.equal(seenSwapBodies[0].prioritizationFeeLamports.priorityLevelWithMaxLamports.priorityLevel, 'high');

    const vhSwapRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/mainnet/swap-tx', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://bitmae.example' },
        body: JSON.stringify({
          userPublicKey: '11111111111111111111111111111111',
          quoteResponse: sampleQuote,
          priorityTier: 'VeryHigh'
        })
      }),
      env
    );
    assert.equal(vhSwapRes.status, 200);
    const vhSwapJson = await vhSwapRes.json();
    assert.equal(vhSwapJson.usedJitoTip, true);
    assert.equal(seenSwapBodies[1].prioritizationFeeLamports.jitoTipLamports, 1_000_000);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('22. Trade analytics computation and shared Bitmae brand SVG paths', async () => {
  const { computeTradeAnalytics } = await import('../src/lib/tradeAnalytics.js');
  const { BITMAE_LOGO_PATHS } = await import('../src/lib/brandPaths.js');

  const empty = computeTradeAnalytics([], []);
  assert.equal(empty.totalTrades, 0);
  assert.equal(empty.closedTrades, 0);
  assert.equal(empty.netRealizedPnlUsd, 0);
  assert.equal(empty.equityCurve.length, 0);

  const stats = computeTradeAnalytics(
    [
      { pair: 'BTC/USDC', pnlUsd: 120, feeUsd: 4, notionalUsd: 5000, ts: 1_700_000_100_000 },
      { pair: 'SOL/USDC', pnlUsd: -40, feeUsd: 2, notionalUsd: 2000, ts: 1_700_000_200_000 },
      { pair: 'ETH/USDC', pnlUsd: 60, feeUsd: 3, sizeBase: 1, price: 3000, ts: 1_700_000_300_000 },
      { pair: 'DOGE/USDC', pnlUsd: 0, feeUsd: 1, notionalUsd: 1000, ts: 1_700_000_050_000 }
    ],
    [
      { pair: 'BTC/USDC', fundingPaymentUsd: 5, ts: 1_700_000_250_000 },
      { pair: 'SOL/USDC', fundingPaymentUsd: -2, ts: 1_700_000_150_000 }
    ]
  );

  assert.equal(stats.totalTrades, 4);
  assert.equal(stats.closedTrades, 3);
  assert.equal(stats.wins, 2);
  assert.equal(stats.losses, 1);
  assert.ok(Math.abs(stats.winRatePct - (200 / 3)) < 0.01);
  assert.equal(stats.profitFactor, 4.5);
  assert.equal(stats.totalFeesUsd, 10);
  assert.equal(stats.netFundingUsd, 3);
  assert.equal(stats.totalVolumeUsd, 11000);
  assert.equal(stats.rawTradePnlUsd, 140);
  assert.equal(stats.netRealizedPnlUsd, stats.rawTradePnlUsd - stats.totalFeesUsd + stats.netFundingUsd);
  assert.equal(stats.bestTrade?.pair, 'BTC/USDC');
  assert.equal(stats.bestTrade?.pnlUsd, 120);
  assert.equal(stats.worstTrade?.pair, 'SOL/USDC');
  assert.equal(stats.worstTrade?.pnlUsd, -40);

  assert.equal(stats.equityCurve.length, 7);
  assert.equal(stats.equityCurve[0].kind, 'baseline');
  assert.equal(stats.equityCurve[0].cumulativePnlUsd, 0);
  for (let i = 1; i < stats.equityCurve.length; i++) {
    assert.ok(stats.equityCurve[i].ts >= stats.equityCurve[i - 1].ts);
  }
  assert.equal(
    stats.equityCurve[stats.equityCurve.length - 1].cumulativePnlUsd,
    Number(stats.netRealizedPnlUsd.toFixed(4))
  );

  assert.ok(Array.isArray(BITMAE_LOGO_PATHS));
  assert.equal(BITMAE_LOGO_PATHS.length, 3);
  for (const p of BITMAE_LOGO_PATHS) {
    assert.equal(typeof p, 'string');
    assert.ok(p.startsWith('M '));
  }
});

test('23. CEX portfolio valuation aggregates Spot + Perp holdings without double counting', async () => {
  const { buildPortfolioSummary } = await import('../src/lib/portfolioValuation.js');

  const prices = {
    'SOL-PERP': { price: 150, change24h: 3.5 }
  };

  const summary = buildPortfolioSummary({
    isMainnetJupiter: false,
    portfolioStats: {
      equity: 500,
      availableBalance: 400,
      totalMarginUsed: 100,
      totalNotional: 1000,
      unrealizedPnl: 25
    },
    collateral: { usdc: 350, sol: 1, jitosol: 0 },
    collateralValuation: { usdcUsd: 350, solWeightedUsd: 127.5, jitosolWeightedUsd: 0 },
    mainnetBalances: { usdc: 100, sol: 2, jitosol: 0 },
    spotBalances: {
      sol: 2,
      tokens: [
        { mint: 'NVDAxMint', symbol: 'NVDAx', name: 'NVIDIA xStock', standard: 'Token-2022', assetClass: 'stock', amountUi: 2, usdPrice: 135, priceChange24h: 1.5 },
        { mint: 'PYTHMint', symbol: 'PYTH', name: 'Pyth Network', standard: 'SPL', assetClass: 'crypto', amountUi: 500, usdPrice: 0.4, priceChange24h: -1.2 },
        { mint: 'RAYMint', symbol: 'RAY', name: 'Raydium', standard: 'SPL', assetClass: 'crypto', amountUi: 20, usdPrice: 5, priceChange24h: 2.1 },
        { mint: 'WIFMint', symbol: 'WIF', name: 'dogwifhat', standard: 'SPL', assetClass: 'crypto', amountUi: 20, usdPrice: 2, priceChange24h: -0.5 },
        { mint: 'BONKMint', symbol: 'BONK', name: 'Bonk', standard: 'SPL', assetClass: 'crypto', amountUi: 1_000_000, usdPrice: 0.00002, priceChange24h: 0.8 }
      ]
    },
    prices,
    livePositions: [{ marketId: 'BTC-PERP', notionalUsd: 1000 }],
    isLight: false
  });

  assert.equal(summary.perpEquityUsd, 500);
  assert.equal(summary.spotTotalUsd, 1030);
  assert.equal(summary.totalBalanceUsd, 1530);
  assert.ok(Math.abs(summary.perpSharePct + summary.spotSharePct - 100) < 0.001);
  assert.equal(summary.spotHoldings.length, 7);
  assert.equal(summary.spotHoldings[0].symbol, 'SOL');
  assert.equal(summary.spotHoldings[1].symbol, 'NVDAx');
  assert.equal(summary.perpHoldings.length, 3);
  assert.equal(summary.allHoldings.length, 9);

  // Top 5 symbols + merged Other bucket
  assert.equal(summary.allocations.length, 6);
  const other = summary.allocations[summary.allocations.length - 1];
  assert.equal(other.key, 'OTHER');
  assert.equal(other.usdValue, 60);
  const pctSum = summary.allocations.reduce((s, a) => s + a.pct, 0);
  assert.ok(Math.abs(pctSum - 100) < 0.001);

  const catMap = Object.fromEntries(summary.categorySplit.map((c) => [c.id, c.usdValue]));
  assert.equal(catMap.perp, 500);
  assert.equal(catMap.stable, 100);
  assert.equal(catMap.crypto, 660);
  assert.equal(catMap.stock, 270);

  // Direct wallet perp mode must not double-count wallet spot balances as separate perp collateral
  const jupSummary = buildPortfolioSummary({
    isMainnetJupiter: true,
    portfolioStats: {
      equity: 400,
      rawCollateralUsd: 400,
      totalMarginUsed: 100,
      unrealizedPnl: 20
    },
    collateral: { usdc: 400, sol: 0, jitosol: 0 },
    mainnetBalances: { usdc: 400, sol: 0, jitosol: 0 },
    spotBalances: { sol: 0, tokens: [] },
    prices,
    livePositions: [],
    isLight: true
  });
  assert.equal(jupSummary.perpHoldings.length, 0);
  assert.equal(jupSummary.spotTotalUsd, 400);
  assert.equal(jupSummary.perpEquityUsd, 120);
  assert.equal(jupSummary.totalBalanceUsd, 520);
});

test('24. Scaled order ladder, Spot swap history + cost basis, CSV export & GET /api/spot/swaps', async () => {
  const { buildScaledOrderLadder } = await import('../src/lib/orderLadder.js');
  const { computeSpotCostBasis, mergeSpotSwaps, USDC_MINT, SOL_MINT } = await import('../src/lib/spotHistory.js');
  const { buildFundingCsv, buildPerpTradesCsv, buildSpotSwapsCsv, escapeCsvCell } = await import('../src/lib/csvExport.js');

  // 1. Scaled order ladder validation & weighting
  const badLadder = buildScaledOrderLadder({ totalSizeBase: 10, lowerPrice: 120, upperPrice: 100, count: 4 });
  assert.equal(badLadder.rungs.length, 0);
  assert.ok(badLadder.error.length > 0);

  const flatLadder = buildScaledOrderLadder({
    totalSizeBase: 10,
    lowerPrice: 100,
    upperPrice: 130,
    count: 4,
    skew: 'flat',
    isLong: true,
    szDecimals: 2
  });
  assert.equal(flatLadder.rungs.length, 4);
  assert.equal(flatLadder.totalSizeBase, 10);
  assert.equal(flatLadder.rungs[0].price, 130);
  assert.equal(flatLadder.rungs[3].price, 100);
  assert.ok(Math.abs(flatLadder.avgPrice - 115) < 0.01);

  const descLadder = buildScaledOrderLadder({
    totalSizeBase: 10,
    lowerPrice: 100,
    upperPrice: 130,
    count: 4,
    skew: 'desc',
    isLong: true,
    szDecimals: 2
  });
  const lowRung = descLadder.rungs.find((r) => r.price === 100);
  const highRung = descLadder.rungs.find((r) => r.price === 130);
  assert.ok(lowRung.sizeBase > highRung.sizeBase);
  assert.ok(descLadder.avgPrice < flatLadder.avgPrice);

  // 2. Spot swap merging, dedup & weighted-average cost basis + partial sell realized PnL
  const tokMint = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
  const merged = mergeSpotSwaps(
    [
      {
        txSignature: 'sigA',
        inputMint: USDC_MINT,
        outputMint: tokMint,
        notionalUsd: 200,
        feeBps: 20,
        feeUsd: 0.4,
        createdAt: 1000
      }
    ],
    [
      {
        txSignature: 'sigA',
        side: 'BUY',
        inputMint: USDC_MINT,
        inputSymbol: 'USDC',
        inputAmountUi: 200,
        outputMint: tokMint,
        outputSymbol: 'NVDAx',
        outputAmountUi: 2,
        notionalUsd: 200,
        feeBps: 20,
        ts: 1000
      },
      {
        txSignature: 'sigB',
        side: 'BUY',
        inputMint: USDC_MINT,
        inputSymbol: 'USDC',
        inputAmountUi: 300,
        outputMint: tokMint,
        outputSymbol: 'NVDAx',
        outputAmountUi: 2,
        notionalUsd: 300,
        feeBps: 20,
        ts: 2000
      },
      {
        txSignature: 'sigC',
        side: 'SELL',
        inputMint: tokMint,
        inputSymbol: 'NVDAx',
        inputAmountUi: 1,
        outputMint: SOL_MINT,
        outputSymbol: 'SOL',
        outputAmountUi: 1,
        notionalUsd: 160,
        feeBps: 20,
        ts: 3000
      }
    ],
    [{ mint: tokMint, symbol: 'NVDAx' }]
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].txSignature, 'sigC');
  const sigA = merged.find((s) => s.txSignature === 'sigA');
  assert.equal(sigA.verified, true);
  assert.equal(sigA.outputAmountUi, 2);

  const cb = computeSpotCostBasis(merged);
  // Avg entry after 2 @ $100 + 2 @ $150 = $125; selling 1 @ $160 realizes +$35, leaving 3 @ $125
  assert.ok(Math.abs(cb[tokMint].avgEntryUsd - 125) < 0.001);
  assert.ok(Math.abs(cb[tokMint].realizedPnlUsd - 35) < 0.001);
  assert.ok(Math.abs(cb[tokMint].qty - 3) < 0.001);

  // 3. CSV export escaping & structure
  assert.equal(escapeCsvCell(-40.25), '-40.25');
  assert.equal(escapeCsvCell('-40.25'), '-40.25');
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(escapeCsvCell('BTC, Perp'), '"BTC, Perp"');

  const perpCsv = buildPerpTradesCsv([
    { ts: 1_700_000_000_000, pair: 'BTC/USDC', side: 'LONG', orderType: 'LIMIT', sizeBase: 0.5, price: 90000, notionalUsd: 45000, feeUsd: 9, pnlUsd: -40.25 }
  ]);
  assert.match(perpCsv, /^Timestamp_ISO,Market,Side/);
  assert.match(perpCsv, /BTC\/USDC,LONG,LIMIT,0\.5,90000,45000,9,-40\.25/);

  const fundCsv = buildFundingCsv([{ ts: 1_700_000_000_000, pair: 'SOL/USDC', side: 'LONG', fundingRatePct: 0.01, fundingPaymentUsd: 1.25 }]);
  assert.match(fundCsv, /^Timestamp_ISO,Market,Side,Funding_Rate_Pct,Payment_USD/);
  assert.match(fundCsv, /SOL\/USDC,LONG,0\.01,1\.25/);

  const spotCsv = buildSpotSwapsCsv(merged);
  assert.match(spotCsv, /^Timestamp_ISO,Side,Input_Symbol/);
  assert.match(spotCsv, /sigA/);

  // 4. Live Worker GET /api/spot/swaps validation + retrieval after record-fill
  const badRes = await workerMod.default.fetch(
    new Request('https://bitmae.example/api/spot/swaps?wallet=invalid-wallet'),
    { ASSETS: mockAssets('DIST'), BITMAE_CLUSTER: 'mainnet-beta' }
  );
  assert.equal(badRes.status, 400);

  const testWallet = bytesToBase58(new Uint8Array(32).fill(21));
  const testSig = bytesToBase58(new Uint8Array(64).fill(23));
  const env = { ASSETS: mockAssets('DIST'), BITMAE_CLUSTER: 'mainnet-beta' };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    if (bodyText.includes('getTransaction')) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            meta: { err: null },
            transaction: { message: { accountKeys: [{ pubkey: testWallet, signer: true }] } }
          }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: null }), { status: 200 });
  };

  try {
    const postRes = await workerMod.default.fetch(
      new Request('https://bitmae.example/api/spot/record-fill', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          wallet: testWallet,
          txSignature: testSig,
          inputMint: USDC_MINT,
          outputMint: tokMint,
          notionalUsd: 250,
          feeBps: 20
        })
      }),
      env
    );
    assert.equal(postRes.status, 200);

    const listRes = await workerMod.default.fetch(
      new Request(`https://bitmae.example/api/spot/swaps?wallet=${testWallet}`),
      env
    );
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.ok, true);
    assert.equal(listJson.swaps.length, 1);
    assert.equal(listJson.swaps[0].txSignature, testSig);
    assert.equal(listJson.swaps[0].notionalUsd, 250);
    assert.equal(listJson.swaps[0].verified, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('25. Waitlist CSV export formats all fields cleanly and neutralizes spreadsheet formulas', async () => {
  const { buildWaitlistCsv } = await import('../src/lib/csvExport.js');
  const csv = buildWaitlistCsv([
    {
      position: 1,
      email: 'desk@fund.xyz',
      twitterHandle: '@desk_trader',
      wallet: 'E371iq7MxaV4k6byr731JgWK1nQu6Cu7Dfv5ZMUD5GjE',
      role: 'Market Maker',
      monthlyVolumeBand: '$100M',
      primaryVenue: 'Hyperliquid',
      priorityScore: 220,
      referralsCount: 4,
      referralCode: 'BM-DESK01',
      referredByCode: 'BM-ROOT',
      status: 'approved',
      assignedInviteCode: 'BITMAE-PRIME-001',
      createdAt: 1_700_000_000_000
    },
    {
      position: 2,
      email: 'test@example.com',
      twitterHandle: '=HYPERLINK("bad")',
      wallet: '',
      role: 'Trader',
      monthlyVolumeBand: '$100K',
      primaryVenue: 'Other',
      priorityScore: 40,
      referralsCount: 0,
      referralCode: 'BM-TEST02',
      referredByCode: '',
      status: 'queued',
      assignedInviteCode: '',
      createdAt: 1_700_000_100_000
    }
  ]);

  assert.match(csv, /^Position,Email,Twitter_Handle,Wallet,Role,Monthly_Volume_Band/);
  assert.match(csv, /1,desk@fund\.xyz,'@desk_trader,E371iq7MxaV4k6byr731JgWK1nQu6Cu7Dfv5ZMUD5GjE,Market Maker,\$100M,Hyperliquid,220,4,BM-DESK01,BM-ROOT,approved,BITMAE-PRIME-001/);
  assert.match(csv, /'=HYPERLINK/);
});

test('26. Phase 2 trading helpers compute TP/SL ROE prices, leverage presets, order book depth stats, and Spot limit/DCA summaries', async () => {
  const {
    buildLeveragePresets,
    calcPriceFromRoePct,
    computeOrderBookStats,
    describeSpotDcaOrder,
    describeSpotLimitOrder,
    estimateTpslOutcome
  } = await import('../src/lib/tradingHelpers.js');

  // TP/SL ROE% -> target trigger price
  assert.equal(calcPriceFromRoePct({ entryPrice: 100, roePct: 50, leverage: 10, isLong: true }), 105);
  assert.equal(calcPriceFromRoePct({ entryPrice: 100, roePct: -25, leverage: 10, isLong: true }), 97.5);
  assert.equal(calcPriceFromRoePct({ entryPrice: 100, roePct: 50, leverage: 10, isLong: false }), 95);

  // Estimate TP/SL outcomes
  const longOut = estimateTpslOutcome({ entryPrice: 100, targetPrice: 110, sizeBase: 2, leverage: 5, isLong: true });
  assert.ok(longOut);
  assert.equal(longOut.pnlUsd, 20);
  assert.equal(longOut.pricePct, 10);
  assert.equal(longOut.roePct, 50);

  const shortOut = estimateTpslOutcome({ entryPrice: 100, targetPrice: 90, sizeBase: 3, leverage: 4, isLong: false });
  assert.ok(shortOut);
  assert.equal(shortOut.pnlUsd, 30);
  assert.equal(shortOut.pricePct, 10);
  assert.equal(shortOut.roePct, 40);

  // Leverage presets
  const lev20 = buildLeveragePresets(20);
  assert.ok(lev20.length <= 6);
  assert.equal(lev20[0], 1);
  assert.equal(lev20[lev20.length - 1], 20);
  assert.deepEqual(
    lev20,
    Array.from(new Set(lev20)).sort((a, b) => a - b)
  );
  assert.ok(lev20.every((x) => x <= 20));
  assert.deepEqual(buildLeveragePresets(3), [1, 2, 3]);

  // Order book imbalance + cumulative hover summary
  const asks = [
    { price: 103, size: 2, sizeUsd: 206 },
    { price: 102, size: 1, sizeUsd: 102 },
    { price: 101, size: 1, sizeUsd: 101 }
  ];
  const bids = [
    { price: 100, size: 3, sizeUsd: 300 },
    { price: 99, size: 2, sizeUsd: 198 }
  ];
  const askStats = computeOrderBookStats(asks, bids, { side: 'ask', index: 1 });
  assert.equal(Math.round(askStats.bidPct + askStats.askPct), 100);
  assert.ok(askStats.hoverSummary);
  assert.equal(askStats.hoverSummary.levels, 2);
  assert.equal(askStats.hoverSummary.sumSize, 2);
  assert.equal(askStats.hoverSummary.sumUsd, 203);
  assert.equal(askStats.hoverSummary.avgPrice, 101.5);

  const bidStats = computeOrderBookStats(asks, bids, { side: 'bid', index: 1 });
  assert.ok(bidStats.hoverSummary);
  assert.equal(bidStats.hoverSummary.levels, 2);
  assert.equal(bidStats.hoverSummary.sumSize, 5);
  assert.equal(bidStats.hoverSummary.sumUsd, 498);
  assert.equal(bidStats.hoverSummary.avgPrice, 99.6);

  // Spot Limit order summary
  const catalog = [
    { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', decimals: 6, usdPrice: 1 },
    { mint: 'NVDAx_MINT', symbol: 'NVDAx', decimals: 8, usdPrice: 100 }
  ];
  const limDesc = describeSpotLimitOrder(
    {
      inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      outputMint: 'NVDAx_MINT',
      inputSymbol: 'USDC',
      outputSymbol: 'NVDAx',
      makingAmountUi: 90,
      takingAmountUi: 1,
      remainingMakingAmountUi: 45
    },
    catalog
  );
  assert.equal(limDesc.side, 'BUY');
  assert.equal(limDesc.targetPriceUsd, 90);
  assert.equal(limDesc.distancePct, -10);
  assert.equal(limDesc.notionalUsd, 90);
  assert.equal(limDesc.filledPct, 50);

  // Spot DCA order summary
  const dcaDesc = describeSpotDcaOrder(
    {
      inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      outputMint: 'NVDAx_MINT',
      inDeposited: '100000000',
      inUsed: '25000000',
      inAmountPerCycle: '20000000',
      outReceived: '25000000',
      cycleFrequency: 86400
    },
    catalog
  );
  assert.equal(dcaDesc.depositedUi, 100);
  assert.equal(dcaDesc.usedUi, 25);
  assert.equal(dcaDesc.perCycleUi, 20);
  assert.equal(dcaDesc.outReceivedUi, 0.25);
  assert.equal(dcaDesc.progressPct, 25);
  assert.equal(dcaDesc.frequencyLabel, '1d');
});

test('27. Auto Listing/Delisting tracker, 2-strike delist guard, notifications center & admin webhooks', async () => {
  const { BITMAE_MARKETS, mergeDynamicPacificaMarkets } = await import('@bitmae/sdk');
  const { resetMemoryPlatformStore, syncPacificaCatalogDiff } = await import('../server/platformStore.js');
  const worker = (await import('../server/worker.js')).default;

  resetMemoryPlatformStore();

  // 1) mergeDynamicPacificaMarkets marks missing static markets delisted when live catalog >= 10,
  //    but preserves them when live catalog is empty (outage safety).
  const live10 = [
    'BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'AVAX', 'LINK', 'SUI', 'AAVE', 'UNI'
  ].map((sym) => ({ symbol: sym, instrument_type: 'perpetual', max_leverage: 20, tick_size: 0.01, lot_size: 0.01 }));
  const outageMerged = mergeDynamicPacificaMarkets(BITMAE_MARKETS, [], []);
  assert.equal(outageMerged.find((m) => m.id === 'HYPE-PERP')?.isDelisted, undefined);

  const liveMerged = mergeDynamicPacificaMarkets(BITMAE_MARKETS, [...live10, { symbol: 'MEGA', instrument_type: 'perpetual', max_leverage: 10 }], [], {
    MEGA: { status: 'active', isNew: true, listedAt: 1_700_000_000_000, delistedAt: null }
  });
  const megaMarket = liveMerged.find((m) => m.symbol === 'MEGA');
  assert.equal(megaMarket?.isNew, true);
  assert.equal(megaMarket?.isDelisted, false);
  const missingStatic = liveMerged.find((m) => m.id === 'HYPE-PERP');
  if (missingStatic?.pacificaSymbol) {
    assert.equal(missingStatic.isDelisted, true);
  }
  assert.equal(liveMerged.find((m) => m.id === 'SOL-PERP')?.isDelisted, false);

  // 2) syncPacificaCatalogDiff: seed -> new listing + lev update -> 2-strike delist + webhook dispatch
  const webhookCalls = [];
  const mockFetch = async (url, init) => {
    webhookCalls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const admin = await makeSignedWallet();
  const outsider = await makeSignedWallet();
  const adminWallet = admin.pubB58;
  const env = {
    BITMAE_ADMIN_WALLETS: adminWallet,
    TELEGRAM_BOT_TOKEN: '123456:TEST_TOKEN',
    TELEGRAM_ADMIN_CHAT_ID: '-100999999',
    DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/test/hook'
  };

  const t0 = Date.now() - 3_600_000;
  const seedRes = await syncPacificaCatalogDiff(env, { specs: live10, now: t0, fetchImpl: mockFetch });
  assert.equal(seedRes.ok, true);
  assert.equal(seedRes.seeded, true);
  assert.equal(seedRes.listed.length, 0);
  assert.equal(webhookCalls.length, 0);

  // New listing MEGA + leverage change SOL 20 -> 50
  const wave2 = live10.map((s) => (s.symbol === 'SOL' ? { ...s, max_leverage: 50 } : s));
  wave2.push({ symbol: 'MEGA', instrument_type: 'perpetual', max_leverage: 15, tick_size: 0.001, lot_size: 1 });
  const listRes = await syncPacificaCatalogDiff(env, { specs: wave2, now: t0 + 900_000, fetchImpl: mockFetch });
  assert.equal(listRes.listed.length, 1);
  assert.equal(listRes.listed[0].symbol, 'MEGA');
  assert.equal(listRes.specChanges.length, 1);
  assert.equal(listRes.specChanges[0].symbol, 'SOL');
  assert.equal(listRes.specChanges[0].toLeverage, 50);
  assert.ok(listRes.catalogState.newSymbols.includes('MEGA'));
  assert.equal(webhookCalls.length, 2); // Telegram + Discord

  // Delist UNI: 1st miss should NOT delist yet
  const wave3 = wave2.filter((s) => s.symbol !== 'UNI');
  const miss1 = await syncPacificaCatalogDiff(env, { specs: wave3, now: t0 + 1_800_000, delistConfirmPolls: 2, fetchImpl: mockFetch });
  assert.equal(miss1.delisted.length, 0);
  assert.equal(miss1.catalogState.bySymbol.UNI.status, 'active');

  // 2nd consecutive miss confirms delisting & fires webhooks
  const miss2 = await syncPacificaCatalogDiff(env, { specs: wave3, now: t0 + 2_700_000, delistConfirmPolls: 2, fetchImpl: mockFetch });
  assert.equal(miss2.delisted.length, 1);
  assert.equal(miss2.delisted[0].symbol, 'UNI');
  assert.equal(miss2.catalogState.bySymbol.UNI.status, 'delisted');
  assert.equal(webhookCalls.length, 4);

  // 3) Public GET /api/notifications returns listings, delistings, and spec changes
  const pubRes = await worker.fetch(new Request('https://bitmae.xyz/api/notifications'), env, { waitUntil() {} });
  assert.equal(pubRes.status, 200);
  const pubJson = await pubRes.json();
  assert.equal(pubJson.ok, true);
  assert.ok(pubJson.notifications.some((n) => n.kind === 'listing' && n.symbol === 'MEGA'));
  assert.ok(pubJson.notifications.some((n) => n.kind === 'delisting' && n.symbol === 'UNI'));
  assert.ok(pubJson.newSymbols.includes('MEGA'));
  assert.ok(pubJson.delistedSymbols.includes('UNI'));

  // 4) Non-admin rejected (403); signed admin creates banner announcement & toggles it
  const badRes = await worker.fetch(
    new Request('https://bitmae.xyz/api/admin/notifications', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://bitmae.xyz' },
      body: JSON.stringify(
        await signAuth(outsider, 'admin_notifications', { action: 'create_announcement', title: 'Hi', body: 'Blocked' })
      )
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(badRes.status, 403);

  const annRes = await worker.fetch(
    new Request('https://bitmae.xyz/api/admin/notifications', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://bitmae.xyz' },
      body: JSON.stringify(
        await signAuth(admin, 'admin_notifications', {
          action: 'create_announcement',
          title: 'Zero Maker Week',
          body: 'Trade perp makers at 0 bps all week.',
          severity: 'success',
          marketId: 'MEGA-PERP',
          showBanner: true
        })
      )
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(annRes.status, 200);
  const annJson = await annRes.json();
  assert.equal(annJson.ok, true);
  assert.equal(annJson.notification.showBanner, true);

  const pubAfter = await (await worker.fetch(new Request('https://bitmae.xyz/api/notifications'), env, { waitUntil() {} })).json();
  assert.equal(pubAfter.activeBanner?.title, 'Zero Maker Week');

  // Toggle announcement archived
  const togRes = await worker.fetch(
    new Request('https://bitmae.xyz/api/admin/notifications', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://bitmae.xyz' },
      body: JSON.stringify(
        await signAuth(admin, 'admin_notifications', {
          action: 'toggle_notification',
          id: annJson.notification.id,
          active: false
        })
      )
    }),
    env,
    { waitUntil() {} }
  );
  assert.equal(togRes.status, 200);
  const pubArchived = await (await worker.fetch(new Request('https://bitmae.xyz/api/notifications'), env, { waitUntil() {} })).json();
  assert.equal(pubArchived.activeBanner, null);

  // Admin GET returns webhook readiness & catalog rows
  const adminGetRes = await worker.fetch(
    new Request(`https://bitmae.xyz/api/admin/notifications?wallet=${adminWallet}`),
    env,
    { waitUntil() {} }
  );
  assert.equal(adminGetRes.status, 200);
  const adminGetJson = await adminGetRes.json();
  assert.equal(adminGetJson.webhooks.telegramConfigured, true);
  assert.equal(adminGetJson.webhooks.discordConfigured, true);
  assert.ok(adminGetJson.catalogRows.length >= 11);

  // 5) Worker scheduled() runs cleanly without throwing
  await worker.scheduled({ cron: '*/15 * * * *' }, env, {});
});

test('28. Verified-first Spot search, pre-launch xStocks discovery, and dynamic equity candle fallback', async () => {
  const {
    fetchDynamicSpotCatalog,
    fetchSpotTokenCandles,
    fetchSpotTokenPrices,
    normalizeSpotTokenV2,
    searchSpotTokens
  } = await import('@bitmae/sdk');

  const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
  const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

  // 1) Pre-launch detection on verified xStock with no price/liquidity
  const mixuNorm = normalizeSpotTokenV2({
    id: 'Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc',
    symbol: 'MIXUx',
    name: 'Mixue xStock',
    isVerified: true,
    tags: ['stocks', 'rwa', 'xstocks', 'verified', 'token-2022'],
    tokenProgram: TOKEN_2022
  });
  assert.equal(mixuNorm.assetClass, 'stock');
  assert.equal(mixuNorm.isVerified, true);
  assert.equal(mixuNorm.isPreLaunch, true);
  assert.equal(mixuNorm.isTradable, false);

  // 2) searchSpotTokens ranks verified liquid > verified pre-launch > unverified pump spam
  //    AND backfills stockData.price / stockData.mcap from Price v3 for pre-launch xStocks
  const fakeSearchFetch = async (url) => {
    if (String(url).includes('/price/v3')) {
      return new Response(
        JSON.stringify({
          Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc: {
            decimals: 8,
            stockData: { id: 'xstocks', price: 23.5991568, mcap: 8958680929.66 }
          }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify([
        {
          id: 'B8VK8ucSSFx8rKXKQyUmZGG3E4nYPEQofxPbQfQKpump',
          symbol: 'MIXUE',
          name: 'MIXUE Meme',
          tags: ['unknown', 'token-2022'],
          liquidity: 2595,
          usdPrice: 0.0001,
          tokenProgram: TOKEN_2022
        },
        {
          id: 'Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc',
          symbol: 'MIXUx',
          name: 'Mixue xStock',
          isVerified: true,
          tags: ['stocks', 'rwa', 'xstocks', 'verified', 'token-2022'],
          tokenProgram: TOKEN_2022
        },
        {
          id: 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1',
          symbol: 'CRCLx',
          name: 'Circle xStock',
          isVerified: true,
          tags: ['stocks', 'rwa', 'xstocks', 'verified', 'token-2022'],
          usdPrice: 46.2,
          liquidity: 2256188,
          tokenProgram: TOKEN_2022
        }
      ]),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const pxCheck = await fetchSpotTokenPrices(['Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc'], { fetchImpl: fakeSearchFetch });
  assert.equal(pxCheck.Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc.usdPrice, 23.5991568);
  assert.equal(pxCheck.Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc.mcap, 8958680929.66);
  assert.equal(pxCheck.Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc.hasStockOraclePrice, true);

  const ranked = await searchSpotTokens('mixue', { fetchImpl: fakeSearchFetch });
  assert.equal(ranked[0].symbol, 'CRCLx');
  assert.equal(ranked[1].symbol, 'MIXUx');
  assert.equal(ranked[1].usdPrice, 23.5991568);
  assert.equal(ranked[1].mcap, 8958680929.66);
  assert.equal(ranked[1].isPreLaunch, true);
  assert.equal(ranked[1].isTradable, false);
  assert.equal(ranked[1].hasStockOraclePrice, true);
  assert.equal(ranked[2].symbol, 'MIXUE');

  // 3) fetchDynamicSpotCatalog auto-discovers live liquid xStocks while skipping zero-liq pre-launch
  const fakeCatalogFetch = async (url) => {
    const u = String(url);
    if (u.includes('/search?query=xStock')) {
      return new Response(
        JSON.stringify([
          {
            id: 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1',
            symbol: 'CRCLx',
            name: 'Circle xStock',
            isVerified: true,
            tags: ['stocks', 'rwa', 'xstocks', 'verified', 'token-2022'],
            usdPrice: 46.2,
            liquidity: 2256188,
            tokenProgram: TOKEN_2022
          },
          {
            id: 'Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc',
            symbol: 'MIXUx',
            name: 'Mixue xStock',
            isVerified: true,
            tags: ['stocks', 'rwa', 'xstocks', 'verified', 'token-2022'],
            tokenProgram: TOKEN_2022
          }
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify([
        {
          id: 'So11111111111111111111111111111111111111112',
          symbol: 'SOL',
          name: 'Solana',
          isVerified: true,
          usdPrice: 120,
          liquidity: 50000000,
          tokenProgram: SPL
        }
      ]),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const dynCatalog = await fetchDynamicSpotCatalog({ fetchImpl: fakeCatalogFetch });
  assert.ok(dynCatalog.some((t) => t.symbol === 'CRCLx' && t.assetClass === 'stock'));
  assert.equal(dynCatalog.some((t) => t.symbol === 'MIXUx'), false);

  // 4) Dynamic stock candle fallback resolves MIXUx -> 2097.HK when DEX pools are empty
  let seenYahooTicker = '';
  const fakeCandleFetch = async (url) => {
    const u = String(url);
    if (u.includes('geckoterminal.com')) {
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('finance.yahoo.com/v8/finance/chart/2097.HK')) {
      seenYahooTicker = '2097.HK';
      const baseTs = 1_760_000_000;
      return new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                timestamp: [baseTs, baseTs + 3600],
                indicators: {
                  quote: [
                    {
                      open: [410, 412],
                      high: [415, 418],
                      low: [408, 411],
                      close: [412, 416],
                      volume: [12000, 15000]
                    }
                  ]
                }
              }
            ]
          }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), { status: 404, headers: { 'content-type': 'application/json' } });
  };
  const mixuCandles = await fetchSpotTokenCandles('Xs85byjTdWv5Z3YpUqyJjeRaZsxQDz81skYjQKdPDZc', '1h', 50, {
    symbol: 'MIXUx',
    name: 'Mixue xStock',
    fetchImpl: fakeCandleFetch
  });
  assert.equal(seenYahooTicker, '2097.HK');
  assert.equal(mixuCandles.source, 'Equity Reference Feed');
  assert.equal(mixuCandles.referenceTicker, '2097.HK');
  assert.equal(mixuCandles.candles.length, 2);
});

test('29. Global xStocks catalog, official-first search (anti-spam), stock regions & direct Yahoo ticker candles', async () => {
  const {
    deriveYahooTickerFromUnderlying,
    fetchGlobalStockCatalog,
    normalizeXStocksAssetNode,
    searchOfficialStockMatches
  } = await import('@bitmae/sdk');
  const {
    handleSpotCandlesGet,
    handleSpotTokensGet,
    resetSpotCachesForTests
  } = await import('../server/apiHandlers.js');

  const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
  resetSpotCachesForTests();

  // 1) Yahoo ticker derivation for HK / UK / EU / US
  assert.equal(deriveYahooTickerFromUnderlying('625', 'HK', 'HKEX'), '0625.HK');
  assert.equal(deriveYahooTickerFromUnderlying('700', 'HK', 'HKEX'), '0700.HK');
  assert.equal(deriveYahooTickerFromUnderlying('2097', 'HK', 'HKEX'), '2097.HK');
  assert.equal(deriveYahooTickerFromUnderlying('HSBA', 'GB', 'LSE'), 'HSBA.L');
  assert.equal(deriveYahooTickerFromUnderlying('BRK.B', 'US', 'NYSE'), 'BRK-B');

  // 2) normalizeXStocksAssetNode parses Solana deployment, region, exchange & openNow
  const sheinNode = normalizeXStocksAssetNode({
    symbol: 'SHEINx',
    name: 'SHEIN xStock',
    underlyingSymbol: '625',
    underlying: { exchange: { country: 'HK', abbreviation: 'HKEX' } },
    trading: { openNow: false, tradingHoursMode: 'Regular' },
    logo: 'https://xstocks-metadata.backed.fi/logos/tokens/SHEINx.png',
    deployments: [
      { network: 'Ethereum', address: '0x1234' },
      { network: 'Solana', address: 'Xs8w8HvDjT1DxYeHzhSkRT8wYUahJB9kRC7Fuiic2Hf' }
    ]
  });
  assert.equal(sheinNode.mint, 'Xs8w8HvDjT1DxYeHzhSkRT8wYUahJB9kRC7Fuiic2Hf');
  assert.equal(sheinNode.stockRegion, 'HK');
  assert.equal(sheinNode.exchangeCode, 'HKEX');
  assert.equal(sheinNode.yahooTicker, '0625.HK');
  assert.equal(sheinNode.marketOpenNow, false);

  const spcxNode = normalizeXStocksAssetNode({
    symbol: 'SPCXx',
    name: 'SpaceX xStock',
    underlyingSymbol: 'SPCX',
    underlying: { exchange: { country: 'US', abbreviation: 'OTHER' } },
    deployments: [{ network: 'Solana', address: 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8' }]
  });
  assert.equal(spcxNode.stockRegion, 'PRE_IPO');

  // 3) searchOfficialStockMatches surfaces SHEINx directly for "shein"
  const quickMatches = searchOfficialStockMatches('shein', [sheinNode, spcxNode]);
  assert.equal(quickMatches[0].symbol, 'SHEINx');

  // 4) fetchGlobalStockCatalog parses paginated xStocks v2 response
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('api.xstocks.fi/api/v2/public/assets')) {
        return new Response(
          JSON.stringify({
            page: { currentPage: 1, hasNextPage: false },
            nodes: [
              {
                symbol: 'SHEINx',
                name: 'SHEIN xStock',
                underlyingSymbol: '625',
                underlying: { exchange: { country: 'HK', abbreviation: 'HKEX' } },
                trading: { openNow: false, tradingHoursMode: 'Regular' },
                deployments: [{ network: 'Solana', address: 'Xs8w8HvDjT1DxYeHzhSkRT8wYUahJB9kRC7Fuiic2Hf' }]
              },
              {
                symbol: 'TCENTx',
                name: 'Tencent xStock',
                underlyingSymbol: '700',
                underlying: { exchange: { country: 'HK', abbreviation: 'HKEX' } },
                trading: { openNow: false, tradingHoursMode: 'Regular' },
                deployments: [{ network: 'Solana', address: 'XsXb7KCxcxTi6hqWfYyEe1kpTwtiCeU5TJbEz8N7RWn' }]
              },
              {
                symbol: 'SPCXx',
                name: 'SpaceX xStock',
                underlyingSymbol: 'SPCX',
                underlying: { exchange: { country: 'US', abbreviation: 'NYSE' } },
                deployments: [{ network: 'Solana', address: 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8' }]
              },
              {
                symbol: 'HSBAx',
                name: 'HSBC Holdings xStock',
                underlyingSymbol: 'HSBA',
                underlying: { exchange: { country: 'GB', abbreviation: 'LSE' } },
                deployments: [{ network: 'Solana', address: 'XsFRth3iT4KjYSzVvWpdeFhFjzdguCFiv3zMWJEodsF' }]
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('/tokens/v2/search?query=shein')) {
        // Simulate fake pump spam crowding out SHEINx on Jupiter's top-20 search
        return new Response(
          JSON.stringify([
            {
              id: '5ahswpxwrS96QcfFmnTnnnCFDE7KxHcaDbEdgRajpump',
              symbol: 'SHEINX',
              name: 'Fake SHEIN Meme',
              liquidity: 3001,
              usdPrice: 0.0001,
              tags: ['unknown'],
              tokenProgram: TOKEN_2022
            }
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('/tokens/v2/search?query=PreStock')) {
        return new Response(
          JSON.stringify([
            {
              id: 'PreweJYECqtQwBtpxHL171nL2K6umo692gTm7Q3rpgF',
              symbol: 'OPENAI',
              name: 'OpenAI PreStocks',
              isVerified: true,
              usdPrice: 1292.73,
              liquidity: 1111480,
              tags: ['verified', 'stocks', 'rwa', 'pre-ipo', 'prestocks', 'token-2022'],
              tokenProgram: TOKEN_2022
            }
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('/tokens/v2/search?query=Xs8w8HvDjT1DxYeHzhSkRT8wYUahJB9kRC7Fuiic2Hf')) {
        return new Response(
          JSON.stringify([
            {
              id: 'Xs8w8HvDjT1DxYeHzhSkRT8wYUahJB9kRC7Fuiic2Hf',
              symbol: 'SHEINx',
              name: 'SHEIN xStock',
              isVerified: true,
              usdPrice: 7.24,
              liquidity: 1,
              tags: ['stocks', 'rwa', 'xstocks', 'verified', 'token-2022'],
              tokenProgram: TOKEN_2022
            }
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('/price/v3')) {
        return new Response(
          JSON.stringify({
            XsXb7KCxcxTi6hqWfYyEe1kpTwtiCeU5TJbEz8N7RWn: {
              decimals: 8,
              stockData: { id: 'xstocks', price: 44.29, mcap: 400000000000 }
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('geckoterminal.com/api/v2/networks/solana/tokens/')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'solana_FakeThinPool11111111111111111111111111111', attributes: { volume_usd: { h24: 1 }, reserve_in_usd: 1 } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('geckoterminal.com/api/v2/networks/solana/pools/')) {
        // Simulate sparse 1-candle thin DEX pool so Yahoo equity history (0625.HK) takes priority
        return new Response(
          JSON.stringify({ data: { attributes: { ohlcv_list: [[1_760_000_000, 7.2, 7.25, 7.1, 7.24, 1]] } } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (u.includes('finance.yahoo.com/v8/finance/chart/0625.HK')) {
        const baseTs = 1_760_000_000;
        return new Response(
          JSON.stringify({
            chart: {
              result: [
                {
                  timestamp: [baseTs, baseTs + 3600],
                  indicators: {
                    quote: [
                      { open: [56, 56.5], high: [57, 57.2], low: [55.8, 56.2], close: [56.5, 57], volume: [10000, 12000] }
                    ]
                  }
                }
              ]
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const gList = await fetchGlobalStockCatalog();
    assert.equal(gList.length, 4);

    // 5) /api/spot/tokens?q=shein returns verified SHEINx FIRST despite pump spam
    const searchRes = await handleSpotTokensGet('https://bitmae.xyz/api/spot/tokens?q=shein', 'https://bitmae.xyz', {});
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.tokens[0].symbol, 'SHEINx');
    assert.equal(searchRes.body.tokens[0].isVerified, true);
    assert.equal(searchRes.body.tokens[0].exchangeCode, 'HKEX');
    assert.equal(searchRes.body.tokens[0].yahooTicker, '0625.HK');
    assert.equal(searchRes.body.tokens[0].isLowLiquidity, true);

    // 6) /api/spot/tokens?scope=stocks&region=HK&tradableOnly=0 returns HKEX stocks + oracle price backfill
    const hkRes = await handleSpotTokensGet('https://bitmae.xyz/api/spot/tokens?scope=stocks&region=HK&tradableOnly=0', 'https://bitmae.xyz', {});
    assert.equal(hkRes.status, 200);
    assert.equal(hkRes.body.counts.HK, 2);
    assert.equal(hkRes.body.tokens.length, 2);
    const tcent = hkRes.body.tokens.find((t) => t.symbol === 'TCENTx');
    assert.equal(tcent.exchangeCode, 'HKEX');
    assert.equal(tcent.yahooTicker, '0700.HK');
    assert.equal(tcent.usdPrice, 44.29);
    assert.equal(tcent.hasStockOraclePrice, true);

    // 7) /api/spot/tokens?scope=stocks&region=PRE_IPO&tradableOnly=1 returns liquid PreStocks
    const preRes = await handleSpotTokensGet('https://bitmae.xyz/api/spot/tokens?scope=stocks&region=PRE_IPO&tradableOnly=1', 'https://bitmae.xyz', {});
    assert.equal(preRes.status, 200);
    assert.ok(preRes.body.tokens.some((t) => t.symbol === 'OPENAI' && t.stockRegion === 'PRE_IPO'));

    // 8) /api/spot/candles?mint=...&ticker=0625.HK uses direct Yahoo ticker without extra search
    const candleRes = await handleSpotCandlesGet(
      'https://bitmae.xyz/api/spot/candles?mint=Xs8w8HvDjT1DxYeHzhSkRT8wYUahJB9kRC7Fuiic2Hf&ticker=0625.HK&interval=1h&limit=50',
      'https://bitmae.xyz'
    );
    assert.equal(candleRes.status, 200);
    assert.equal(candleRes.body.source, 'Equity Reference Feed');
    assert.equal(candleRes.body.referenceTicker, '0625.HK');
    assert.equal(candleRes.body.candles.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});
