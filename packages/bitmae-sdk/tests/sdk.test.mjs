import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCOUNT_VERSION,
  BOOK_ORDER_SIZE,
  DRIFT_SUPPORTED_MARKETS,
  ENGINE_MODES,
  HELIUS_SENDER_TIP_ACCOUNTS,
  JITO_TIP_ACCOUNTS,
  JUPITER_PERPS_PROGRAM_ID,
  BITMAE_MARKETS,
  BitmaeTransport,
  MAKER_FILL_EVENT_SIZE,
  MARGIN_ACCOUNT_SIZE,
  MARGIN_MAGIC,
  MARKET_SLAB_SIZE,
  MATCHER_STATE_SIZE,
  PACIFICA_ALLOWED_ACTIONS,
  PACIFICA_CENTRAL_STATE,
  PACIFICA_PROGRAM_ID,
  PACIFICA_SUPPORTED_MARKETS,
  PACIFICA_VAULT,
  POSITION_SLOT_SIZE,
  SESSION_AUTH_MSG_LEN,
  SESSION_KEY_SIZE,
  SESSION_MAGIC,
  SLAB_MAGIC,
  SOL_PYTH_FEED_ID,
  SYSTEM_PROGRAM_ID,
  SPOT_TOKEN_CATALOG,
  SPL_TOKEN_PROGRAM_ID,
  SWAP_COLLATERAL_TOKENS,
  TOKEN_2022_PROGRAM_ID,
  aggregateSpotCandles,
  base58ToBytes,
  buildMainnetSwapTx,
  buildPacificaDepositIx,
  buildSessionAuthMessage,
  buildSpotDcaCreateTx,
  buildSpotLimitOrderTx,
  bytesToBase58,
  comparePerpExecution,
  computeHaircutRatio,
  computeMarginHealth,
  createBitmaeWidget,
  createDynamicPacificaMarket,
  decodeMarginAccount,
  decodeMarketSlab,
  decodePythPriceUpdateV2,
  decodeSessionKey,
  deriveDriftUserAccountPda,
  deriveMarginAccountPda,
  deriveMarketSlabPda,
  derivePythPriceFeedPda,
  deriveSessionKeyPda,
  deriveSwapFeeAccount,
  encodeDepositCollateral,
  encodeInitializeMarket,
  encodeInitializeMatcher,
  encodePlaceOrder,
  encodeRegisterSessionKey,
  encodeWithdrawCollateral,
  enrichSpotTokensByMints,
  estimateComputeUnits,
  evaluateCollateral,
  fetchDriftUserHistory,
  fetchDynamicSpotCatalog,
  fetchLiveOrderBook,
  fetchLiveRecentTrades,
  fetchMainnetSwapQuote,
  fetchMarketCandlesWithSource,
  fetchPacificaAccountSnapshot,
  fetchPacificaKlines,
  fetchSpotTokenCandles,
  fetchWalletSpotBalances,
  findMarket,
  formatPacificaStep,
  forwardPacificaSignedPost,
  getDriftMarketByIndex,
  getPacificaMarketBySymbol,
  isDriftSupportedMarket,
  isJupiterSupportedMarket,
  isLiveDeployedProgram,
  isPacificaSupportedMarket,
  mergeDynamicPacificaMarkets,
  mergeDynamicSpotCatalog,
  normalizeSpotTokenV2,
  preparePacificaMessage,
  quotePropAmm,
  normalizeSpotCandles,
  resetSpotEngineCachesForTests,
  resolveActiveEngine,
  resolveClusterConfig,
  resolveDynamicMarket,
  searchSpotTokens,
  submitSwiftOrderPayload
} from '../src/index.js';

test('zero-copy v2 POD sizes match crates/bitmae-program exactly', () => {
  assert.equal(ACCOUNT_VERSION, 2);
  assert.equal(BOOK_ORDER_SIZE, 64);
  assert.equal(MAKER_FILL_EVENT_SIZE, 64);
  assert.equal(MARKET_SLAB_SIZE, 6736);
  assert.equal(POSITION_SLOT_SIZE, 64);
  assert.equal(MARGIN_ACCOUNT_SIZE, 664);
  assert.equal(SESSION_KEY_SIZE, 136);
  assert.equal(MATCHER_STATE_SIZE, 128);
  assert.equal(SESSION_AUTH_MSG_LEN, 153);
});

test('decodeMarketSlab, decodeMarginAccount & decodeSessionKey handle v2 zero-copy buffers', () => {
  const slabBuf = new Uint8Array(MARKET_SLAB_SIZE);
  slabBuf.set(new TextEncoder().encode(SLAB_MAGIC), 0);
  const view = new DataView(slabBuf.buffer);
  slabBuf[8] = 2; // version = 2
  slabBuf[9] = 1; // BoundedOutcomePerp
  slabBuf[12] = 250; // bump
  view.setUint16(14, 8, true); // marketId = 8
  view.setUint16(16, 10, true); // maxLeverage = 10
  slabBuf.set(new TextEncoder().encode('SOL-300-DEC'), 32);
  view.setBigUint64(432, 625_000n, true); // mark = $0.625
  view.setBigUint64(568, 980_000n, true); // haircut = 0.98

  const slab = decodeMarketSlab(slabBuf);
  assert.equal(slab.version, 2);
  assert.equal(slab.symbol, 'SOL-300-DEC');
  assert.equal(slab.marketKind, 1);
  assert.equal(slab.markPrice, 0.625);
  assert.equal(slab.haircutRatio, 0.98);

  const sessBuf = new Uint8Array(SESSION_KEY_SIZE);
  sessBuf.set(new TextEncoder().encode(SESSION_MAGIC), 0);
  const sView = new DataView(sessBuf.buffer);
  sessBuf[8] = 2;
  sessBuf[9] = 0; // can_withdraw = false
  sView.setUint16(12, 20, true);
  sView.setBigUint64(80, 1_500_000_000n, true); // $1,500 per order
  sView.setBigUint64(88, 10_000_000_000n, true); // $10,000 cumulative cap
  const sess = decodeSessionKey(sessBuf);
  assert.equal(sess.version, 2);
  assert.equal(sess.canWithdraw, false);
  assert.equal(sess.maxLeverage, 20);
  assert.equal(sess.maxNotionalUsd, 1500);
  assert.equal(sess.maxCumulativeNotionalUsd, 10_000);

  const marginBuf = new Uint8Array(MARGIN_ACCOUNT_SIZE);
  marginBuf.set(new TextEncoder().encode(MARGIN_MAGIC), 0);
  const mView = new DataView(marginBuf.buffer);
  mView.setBigUint64(80, 500_000_000n, true); // $500 USDC
  mView.setBigUint64(136, 3n, true); // passkeyNonce = 3
  mView.setBigUint64(144, 250_000_000n, true); // openOrderNotionalUsd = $250
  const margin = decodeMarginAccount(marginBuf);
  assert.equal(margin.usdcBalance, 500);
  assert.equal(margin.passkeyNonce, 3);
  assert.equal(margin.openOrderNotionalUsd, 250);
});

test('cluster config seamlessly flips devnet <-> mainnet-beta and checks deployed program detection', () => {
  assert.equal(isLiveDeployedProgram('BitmaeCore111111111111111111111111111111111'), false);
  assert.equal(isLiveDeployedProgram('BitmaeCoreMainnet1111111111111111111111111111'), false);
  assert.equal(isLiveDeployedProgram('7xBitmaeLiveProgramPubkey111111111111111111111'), true);

  const dev = resolveClusterConfig('devnet', {
    heliusApiKey: 'test-helius-key',
    orbitflareRpcUrl: 'https://dev-node.orbitflare.com?api_key=test-orbit-key',
    orbitflareWsUrl: 'wss://dev-node.orbitflare.com?api_key=test-orbit-key'
  });
  assert.equal(dev.id, 'devnet');
  assert.ok(dev.writeRpcUrl.includes('devnet.helius-rpc.com'));
  assert.equal(dev.readRpcUrl, 'https://dev-node.orbitflare.com?api_key=test-orbit-key');
  assert.equal(dev.readWsUrl, 'wss://dev-node.orbitflare.com?api_key=test-orbit-key');
  assert.equal(dev.orbitflareNeedsApiKey, false);

  const devNoOrbitKey = resolveClusterConfig('devnet', {
    heliusApiKey: 'test-helius-key',
    orbitflareRpcUrl: 'http://sg.rpc.orbitflare.com',
    orbitflareWsUrl: 'ws://sg.rpc.orbitflare.com'
  });
  assert.equal(devNoOrbitKey.orbitflareNeedsApiKey, true);
  assert.ok(devNoOrbitKey.readRpcUrl.includes('devnet.helius-rpc.com'));

  const devOrbitKeyOpt = resolveClusterConfig('devnet', {
    heliusApiKey: 'test-helius-key',
    orbitflareRpcUrl: 'http://sg.rpc.orbitflare.com',
    orbitflareApiKey: 'orbit-xyz'
  });
  assert.equal(devOrbitKeyOpt.orbitflareNeedsApiKey, false);
  assert.equal(devOrbitKeyOpt.readRpcUrl, 'http://sg.rpc.orbitflare.com?api_key=orbit-xyz');
  assert.equal(devOrbitKeyOpt.readWsUrl, 'ws://sg.rpc.orbitflare.com?api_key=orbit-xyz');

  const devAutoFixed = resolveClusterConfig('devnet', {
    heliusApiKey: 'test-helius-key',
    heliusRpcUrl: 'https://mainnet.helius-rpc.com/?api-key=test-helius-key'
  });
  assert.ok(devAutoFixed.writeRpcUrl.includes('devnet.helius-rpc.com'));
  assert.equal(devAutoFixed.heliusClusterAutoFixed, true);

  const prod = resolveClusterConfig('mainnet-beta', { heliusApiKey: 'test-helius-key' });
  assert.equal(prod.id, 'mainnet-beta');
  assert.ok(prod.writeRpcUrl.includes('mainnet.helius-rpc.com'));
  assert.equal(prod.mints.USDC, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

  const edgeProxy = resolveClusterConfig('mainnet-beta', {
    customRpcUrl: 'https://bitmae.pages.dev/api/rpc?cluster=mainnet-beta'
  });
  assert.equal(edgeProxy.readProvider, 'Bitmae Edge RPC');
  assert.equal(edgeProxy.writeProvider, 'Bitmae Edge RPC');
  assert.equal(edgeProxy.readWsUrl, '');
  assert.equal(edgeProxy.usesEdgeRpcProxy, true);
  assert.equal(edgeProxy.hasDedicatedWs, false);
});

test('PDA derivation, hardened v2 instruction packing & BITM_SESSION_V1 payload via @solana/kit v8', async () => {
  const owner = bytesToBase58(new Uint8Array(32).fill(7));
  const delegate = bytesToBase58(new Uint8Array(32).fill(8));
  assert.equal(base58ToBytes(owner, 32)[0], 7);

  const transport = new BitmaeTransport('devnet');
  const [slabPda] = await deriveMarketSlabPda(transport.config.bitmaeCoreProgramId, 0);
  const [marginPda] = await deriveMarginAccountPda(transport.config.bitmaeCoreProgramId, owner);
  const [sessPda] = await deriveSessionKeyPda(transport.config.bitmaeCoreProgramId, owner, delegate);
  assert.ok(slabPda.length >= 32);
  assert.notEqual(marginPda, sessPda);

  const initBundle = await transport.buildInitializeMarketBundleIxs({ authority: owner, market: BITMAE_MARKETS[0] });
  assert.equal(initBundle.length, 4);
  assert.equal(initBundle[0].data[0], 1); // CreateIdempotent
  assert.equal(initBundle[3].data.length, 399);
  assert.equal(initBundle[3].accounts.length, 3); // slab, authority, SystemProgram

  const fullInitBundle = await transport.buildInitializeMarketAndMatcherBundleIxs({
    authority: owner,
    market: BITMAE_MARKETS[0]
  });
  assert.equal(fullInitBundle.length, 5);
  assert.equal(fullInitBundle[4].data.length, 48);
  assert.equal(fullInitBundle[4].accounts.length, 3); // matcherPda, authority, SystemProgram

  const initMatcherRaw = encodeInitializeMatcher({ marketSlab: slabPda, bump: 252 });
  assert.equal(initMatcherRaw.length, 48);
  assert.equal(initMatcherRaw[47], 252);

  const depBundle = await transport.buildDepositBundleIxs({ owner, marketId: 0, assetKind: 1, amount: 1.5 });
  assert.equal(depBundle.length, 3);
  assert.equal(depBundle[2].data.length, 11);
  assert.equal(depBundle[2].accounts.length, 10);

  const wdrIx = await transport.buildWithdrawCollateralIx({ owner, marketId: 0, assetKind: 0, amount: 50 });
  assert.equal(wdrIx.data.length, 10);
  assert.equal(wdrIx.accounts.length, 9);

  const ix = await transport.buildPlaceOrderIx({
    owner,
    signerPubkey: delegate,
    sessionKeyAddress: sessPda,
    marketId: 0,
    side: 0,
    orderType: 0,
    sizeBase: 2.5
  });
  assert.equal(ix.data.length, 40);
  assert.equal(ix.data[0], 5);

  const dep = encodeDepositCollateral({ assetKind: 1, amount: 1.5 });
  assert.equal(dep.length, 11);
  const wdr = encodeWithdrawCollateral({ assetKind: 0, amount: 100 });
  assert.equal(wdr.length, 10);
  const reg = encodeRegisterSessionKey({
    delegate,
    maxNotionalUsd: 500,
    maxCumulativeNotionalUsd: 5_000,
    maxLeverage: 10
  });
  assert.equal(reg.length, 103);
  const ord = encodePlaceOrder({ sizeBase: 1 });
  assert.equal(ord.length, 40);
  const initRaw = encodeInitializeMarket({ marketId: 0, initialPrice: 185, symbol: 'SOL-PERP' });
  assert.equal(initRaw.length, 399);

  const authMsg = buildSessionAuthMessage({
    programId: transport.config.bitmaeCoreProgramId,
    owner,
    delegate,
    maxNotionalUsd: 500,
    maxCumulativeNotionalUsd: 5_000,
    maxLeverage: 10,
    expirySlot: 123_456,
    passkeyNonce: 0
  });
  assert.equal(authMsg.length, 153);
  assert.equal(new TextDecoder().decode(authMsg.subarray(0, 15)), 'BITM_SESSION_V1');

  const [solPythPda] = await derivePythPriceFeedPda(SOL_PYTH_FEED_ID);
  assert.equal(solPythPda, '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE');

  const pythBuf = new Uint8Array(134);
  pythBuf.set([34, 241, 35, 99, 157, 126, 244, 205], 0);
  pythBuf[40] = 1; // VerificationLevel::Full
  const pView = new DataView(pythBuf.buffer);
  pView.setBigInt64(73, 6_859_000_000n, true); // $68.59 * 10^8
  pView.setBigUint64(81, 3_500_000n, true);
  pView.setInt32(89, -8, true);
  pView.setBigInt64(93, 1_796_000_000n, true);
  const pythDecoded = decodePythPriceUpdateV2(pythBuf);
  assert.ok(Math.abs(pythDecoded.price - 68.59) < 1e-6);
  assert.equal(pythDecoded.verificationLevel, 1);
});

test('math parity: haircut, weighted collateral, Prop-AMM spread, widget', () => {
  assert.equal(computeHaircutRatio(1000, 800, 400), 0.5);
  assert.equal(computeHaircutRatio(1500, 800, 400), 1.0);

  const col = evaluateCollateral({ usdc: 100, sol: 1, jitosol: 1 }, { solPrice: 100, jitosolPrice: 100 });
  assert.equal(col.weightedUsd, 100 + 85 + 80);

  const qTight = quotePropAmm({ oraclePrice: 185, oracleConf: 0.02, isBuy: true, sizeBase: 1 });
  const qVol = quotePropAmm({ oraclePrice: 185, oracleConf: 2.0, isBuy: true, sizeBase: 1 });
  assert.ok(qVol.execPrice > qTight.execPrice);

  assert.ok(estimateComputeUnits({ orderType: 'Market' }) < 35_000);
  assert.equal(BITMAE_MARKETS.length, 63);
  assert.equal(DRIFT_SUPPORTED_MARKETS.length, 61);

  const widget = createBitmaeWidget({ cluster: 'devnet', market: 'SOL-PERP' });
  assert.equal(widget.market.id, 'SOL-PERP');

  const cmpTight = comparePerpExecution({
    market: BITMAE_MARKETS[0],
    side: 'LONG',
    sizeUsd: 5000,
    oraclePrice: 185,
    oracleConf: 0.01
  });
  assert.equal(cmpTight.venues.length, 3);
  assert.equal(cmpTight.bestVenue, 'Bitmae Slab');
  assert.ok(cmpTight.bestSavingsUsd > 0);
  assert.ok(cmpTight.bitmaeVsDriftUsd > 0);

  // Under elevated Pyth uncertainty ($0.50 conf), Prop-AMM widens deliberately to stop toxic arbitrage
  const cmpWide = comparePerpExecution({
    market: BITMAE_MARKETS[0],
    side: 'LONG',
    sizeUsd: 5000,
    oraclePrice: 185,
    oracleConf: 0.50
  });
  assert.equal(cmpWide.bestVenue, 'Jupiter Perps');

  const mh = computeMarginHealth({ weightedUsd: 50, unrealizedPnl: -30, totalMmrUsd: 25 });
  assert.equal(mh.isLiquidatable, true);
});

test('dual-mode engine resolution, Drift markets & collateral swap quotes', async () => {
  assert.equal(JUPITER_PERPS_PROGRAM_ID, 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu');
  assert.equal(resolveActiveEngine('devnet', {}), ENGINE_MODES.BITMAE_SLAB);
  assert.equal(resolveActiveEngine('devnet', { VITE_MAINNET_ENGINE: 'jupiter-perps' }), ENGINE_MODES.BITMAE_SLAB);
  assert.equal(resolveActiveEngine('mainnet-beta', {}), ENGINE_MODES.DRIFT_PERPS);
  assert.equal(resolveActiveEngine('mainnet-beta', { VITE_MAINNET_ENGINE: 'jupiter-perps' }), ENGINE_MODES.JUPITER_PERPS);
  assert.equal(resolveActiveEngine('mainnet-beta', { VITE_MAINNET_ENGINE: 'bitmae-slab' }), ENGINE_MODES.BITMAE_SLAB);

  const ids = new Set(BITMAE_MARKETS.map((m) => m.id));
  const marketIds = new Set(BITMAE_MARKETS.map((m) => m.marketId));
  const pacSymbols = new Set(PACIFICA_SUPPORTED_MARKETS.map((m) => m.pacificaSymbol));
  assert.equal(ids.size, 63);
  assert.equal(marketIds.size, 63);
  assert.equal(pacSymbols.size, 61);
  for (const m of PACIFICA_SUPPORTED_MARKETS) {
    if (m.marketId <= 39 || m.pythFeedId) {
      assert.match(String(m.pythFeedId || ''), /^[0-9a-f]{64}$/i, `${m.id} must have 64-hex pythFeedId`);
    }
  }
  assert.equal(getPacificaMarketBySymbol('SOL')?.id, 'SOL-PERP');
  assert.equal(getPacificaMarketBySymbol('kBONK')?.pacificaPriceDivisor, 1000);
  assert.equal(getPacificaMarketBySymbol('kPEPE')?.pacificaPriceDivisor, 1000);
  assert.equal(isPacificaSupportedMarket(findMarket('HYPE-PERP')), true);
  assert.equal(isPacificaSupportedMarket(findMarket('XMR-PERP')), true);
  assert.equal(isPacificaSupportedMarket(findMarket('SOL-300-DEC')), false);

  assert.equal(isJupiterSupportedMarket(findMarket('SOL-PERP')), true);
  assert.equal(isJupiterSupportedMarket(findMarket('BTC-PERP')), true);
  assert.equal(isJupiterSupportedMarket(findMarket('ETH-PERP')), true);
  assert.equal(isJupiterSupportedMarket(findMarket('JUP-PERP')), false);
  assert.equal(isJupiterSupportedMarket(findMarket('FED-CUT-DEC')), false);

  const boundedBook = await fetchLiveOrderBook(findMarket('FED-CUT-DEC'), 8, { midPrice: 0.78 });
  assert.equal(boundedBook.source, 'Bitmae Prop-AMM');
  assert.ok(boundedBook.asks.length > 0 && boundedBook.bids.length > 0);

  let seenSwapUrl = '';
  let seenSwapBody = null;
  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/swap/v1/quote')) {
      seenSwapUrl = u;
      return Response.json({
        inputMint: SWAP_COLLATERAL_TOKENS.SOL.mint,
        outputMint: SWAP_COLLATERAL_TOKENS.USDC.mint,
        inAmount: '100000000',
        outAmount: '18500000',
        otherAmountThreshold: '18407500',
        priceImpactPct: '0.0001',
        platformFee: { feeBps: 20 },
        routePlan: [{ swapInfo: { label: 'Orca' } }]
      });
    }
    if (u.includes('/swap/v1/swap')) {
      seenSwapBody = JSON.parse(init.body);
      return Response.json({ swapTransaction: 'AQAAAAAAAA==', lastValidBlockHeight: 123456 });
    }
    if (u.includes('/swap/v2/order')) {
      seenSwapUrl = u;
      return Response.json({
        inputMint: SWAP_COLLATERAL_TOKENS.SOL.mint,
        outputMint: SWAP_COLLATERAL_TOKENS.USDC.mint,
        inAmount: '100000000',
        outAmount: '18450000',
        otherAmountThreshold: '18357000',
        priceImpactPct: '0.0002',
        transaction: 'V2TXBASE64=='
      });
    }
    return new Response('unexpected', { status: 500 });
  };

  const feeWallet = '11111111111111111111111111111111';
  const qV1 = await fetchMainnetSwapQuote({
    inputMint: 'SOL',
    outputMint: 'USDC',
    amountRaw: '100000000',
    feeWallet,
    feeBps: 20,
    fetchImpl: mockFetch
  });
  assert.equal(qV1.mode, 'v1');
  assert.equal(qV1.feeBps, 20);
  assert.ok(seenSwapUrl.includes('platformFeeBps=20'));
  assert.ok(qV1.feeAccount);

  const txV1 = await buildMainnetSwapTx({
    quoteResponse: qV1,
    userPublicKey: feeWallet,
    feeWallet,
    feeBps: 20,
    fetchImpl: mockFetch
  });
  assert.equal(txV1.swapTransaction, 'AQAAAAAAAA==');
  assert.equal(seenSwapBody.feeAccount, qV1.feeAccount);

  const qV2 = await fetchMainnetSwapQuote({
    inputMint: 'SOL',
    outputMint: 'USDC',
    amountRaw: '100000000',
    taker: feeWallet,
    feeWallet,
    feeBps: 50,
    apiKey: 'test-key',
    fetchImpl: mockFetch
  });
  assert.equal(qV2.mode, 'v2');
  assert.equal(qV2.feeBps, 50);
  assert.ok(seenSwapUrl.includes('referralFee=50'));
  assert.equal(qV2.transaction, 'V2TXBASE64==');
});

test('BitmaeTransport.confirmSignature polls until confirmed, reverted, or timed out', async () => {
  const origFetch = globalThis.fetch;
  const transport = new BitmaeTransport('devnet', { customRpcUrl: 'https://rpc.example.invalid' });

  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      if (calls === 1) {
        return Response.json({ jsonrpc: '2.0', id: 'bitmae-rpc', result: { value: [null] } });
      }
      return Response.json({
        jsonrpc: '2.0',
        id: 'bitmae-rpc',
        result: { value: [{ slot: 100, confirmationStatus: 'confirmed', err: null }] }
      });
    };
    const okRes = await transport.confirmSignature('SigConfirmed111', { timeoutMs: 800, pollIntervalMs: 50 });
    assert.equal(okRes.confirmed, true);
    assert.equal(okRes.timedOut, false);
    assert.equal(okRes.err, null);
    assert.equal(calls, 2);

    globalThis.fetch = async () =>
      Response.json({
        jsonrpc: '2.0',
        id: 'bitmae-rpc',
        result: { value: [{ slot: 101, confirmationStatus: 'confirmed', err: { InstructionError: [0, 'Custom'] } }] }
      });
    const errRes = await transport.confirmSignature('SigReverted111', { timeoutMs: 800, pollIntervalMs: 50 });
    assert.equal(errRes.confirmed, false);
    assert.equal(errRes.timedOut, false);
    assert.ok(errRes.err);

    globalThis.fetch = async () =>
      Response.json({ jsonrpc: '2.0', id: 'bitmae-rpc', result: { value: [null] } });
    const toRes = await transport.confirmSignature('SigTimeout111', { timeoutMs: 220, pollIntervalMs: 60 });
    assert.equal(toRes.confirmed, false);
    assert.equal(toRes.timedOut, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('concurrent orderbook & trades race recovers from OKX stall via Hyperliquid and falls back cleanly', async () => {
  const origFetch = globalThis.fetch;
  const btc = findMarket('BTC-PERP');

  try {
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('okx.com')) {
        return new Response('geo blocked', { status: 451 });
      }
      const body = init?.body ? JSON.parse(init.body) : {};
      if (u.includes('hyperliquid.xyz') && body.type === 'l2Book') {
        return Response.json({
          levels: [
            [{ px: '95000', sz: '1.5', n: 2 }],
            [{ px: '95010', sz: '1.2', n: 1 }]
          ]
        });
      }
      if (u.includes('hyperliquid.xyz') && body.type === 'recentTrades') {
        return Response.json([{ hash: 'hl1', px: '95005', sz: '0.25', side: 'B', time: 1_796_000_000_000 }]);
      }
      return new Response('unknown', { status: 500 });
    };

    const book = await fetchLiveOrderBook(btc, 8, { timeoutMs: 1000 });
    assert.equal(book.live, true);
    assert.equal(book.source, 'Hyperliquid');
    assert.equal(book.bids[0].price, 95000);

    const trades = await fetchLiveRecentTrades(btc, 8, { timeoutMs: 1000 });
    assert.equal(trades.live, true);
    assert.equal(trades.source, 'Hyperliquid');
    assert.equal(trades.trades[0].price, 95005);

    globalThis.fetch = async () => new Response('down', { status: 503 });
    const emptyBook = await fetchLiveOrderBook(btc, 8, { timeoutMs: 500 });
    assert.equal(emptyBook.live, false);
    assert.equal(emptyBook.source, 'Unavailable');

    const emptyTrades = await fetchLiveRecentTrades(btc, 8, { timeoutMs: 500 });
    assert.equal(emptyTrades.live, false);
    assert.equal(emptyTrades.source, 'Unavailable');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('every BITMAE_MARKETS logo resolves to a real non-empty asset file on disk', () => {
  const sdkTestDir = path.dirname(fileURLToPath(import.meta.url));
  const publicDir = path.resolve(sdkTestDir, '../../../apps/web/public');
  assert.equal(BITMAE_MARKETS.length, 63);
  for (const m of BITMAE_MARKETS) {
    assert.ok(m.logo && m.logo.startsWith('/tokens/'), `Missing logo path for ${m.id}`);
    const full = path.join(publicDir, m.logo.replace(/^\//, ''));
    assert.equal(fs.existsSync(full), true, `Missing token file ${full} for ${m.id}`);
    const stat = fs.statSync(full);
    assert.ok(stat.size >= 250, `Token file ${full} unexpectedly small (${stat.size}B)`);
  }
  for (const s of SPOT_TOKEN_CATALOG) {
    assert.ok(s.logo && s.logo.startsWith('/tokens/'), `Missing spot logo path for ${s.symbol}`);
    const full = path.join(publicDir, s.logo.replace(/^\//, ''));
    assert.equal(fs.existsSync(full), true, `Missing spot token file ${full} for ${s.symbol}`);
    const stat = fs.statSync(full);
    assert.ok(stat.size >= 500, `Spot token file ${full} unexpectedly small (${stat.size}B)`);
  }
});

test('deriveDriftUserAccountPda, fetchDriftUserHistory & submitSwiftOrderPayload work cleanly', async () => {
  const pda0 = await deriveDriftUserAccountPda('So11111111111111111111111111111111111111112', 0);
  const pda1 = await deriveDriftUserAccountPda('So11111111111111111111111111111111111111112', 1);
  assert.equal(pda0, '2hiPLmNz9a7RaQb62v5GuPSWj93BW3uviCnCHbCwQ6eW');
  assert.equal(pda1, 'DCbQzmckWDmjygoqhXFSRJK2W8EXYSQFQXbUNJvdtjUW');

  await assert.rejects(
    () => submitSwiftOrderPayload({ market_index: 0 }),
    (err) => err?.status === 400
  );

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.endsWith('/trades?limit=25')) {
        return Response.json({
          records: [
            {
              fillRecordId: 'f1',
              marketIndex: 0,
              takerOrderDirection: 'long',
              baseAssetAmountFilled: '1.5',
              quoteAssetAmountFilled: '277.5',
              fillPrice: '185',
              takerFee: '0.138',
              txSig: '5SigFill111',
              ts: 1_796_000_000
            }
          ]
        });
      }
      if (u.endsWith('/fundingPayments?limit=25')) {
        return Response.json({
          records: [
            {
              recordId: 'fp1',
              marketIndex: 0,
              fundingPayment: '-0.042',
              marketFundingRate: '0.0001',
              txSig: '5SigFund111',
              ts: 1_796_000_100
            }
          ]
        });
      }
      if (u.endsWith('/orders') && init?.method === 'POST') {
        const body = JSON.parse(init.body);
        assert.equal(body.market_index, 0);
        return Response.json({ uuid: 'swift-uuid-999' });
      }
      return new Response('not found', { status: 404 });
    };

    const hist = await fetchDriftUserHistory('So11111111111111111111111111111111111111112', { limit: 25 });
    assert.equal(hist.ok, true);
    assert.equal(hist.userAccount, pda0);
    assert.equal(hist.trades.length, 1);
    assert.equal(hist.trades[0].pair, 'SOL-PERP');
    assert.equal(hist.trades[0].isLong, true);
    assert.equal(hist.trades[0].sizeBase, 1.5);
    assert.equal(hist.trades[0].explorerUrl, 'https://solscan.io/tx/5SigFill111');
    assert.equal(hist.fundingPayments.length, 1);
    assert.equal(hist.fundingPayments[0].fundingPaymentUsd, -0.042);

    const swiftRes = await submitSwiftOrderPayload({
      market_index: 0,
      message: 'deadbeef',
      signature: 'AAAA',
      taker_authority: 'So11111111111111111111111111111111111111112'
    });
    assert.equal(swiftRes.ok, true);
    assert.equal(swiftRes.orderId, 'swift-uuid-999');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Pacifica SDK helpers: canonical signing, deposit ix, account snapshot & action forwarder', async () => {
  const canonical = preparePacificaMessage(
    { timestamp: 1700000000000, expiry_window: 5000, type: 'create_market_order' },
    { symbol: 'SOL', side: 'bid', take_profit: { stop_price: '120', client_order_id: 'tp1' }, amount: '1.5' }
  );
  assert.equal(
    canonical,
    '{"data":{"amount":"1.5","side":"bid","symbol":"SOL","take_profit":{"client_order_id":"tp1","stop_price":"120"}},"expiry_window":5000,"timestamp":1700000000000,"type":"create_market_order"}'
  );
  assert.equal(formatPacificaStep(58.876, 0.01), '58.88');
  assert.equal(formatPacificaStep(1.239, 0.01, true), '1.23');

  await assert.rejects(() =>
    buildPacificaDepositIx({ depositorAddress: 'So11111111111111111111111111111111111111112', amountUsdc: 5 })
  );
  const depIx = await buildPacificaDepositIx({
    depositorAddress: 'So11111111111111111111111111111111111111112',
    amountUsdc: 25
  });
  assert.equal(depIx.programAddress, PACIFICA_PROGRAM_ID);
  assert.equal(depIx.accounts.length, 10);
  assert.equal(depIx.accounts[2].address, PACIFICA_CENTRAL_STATE);
  assert.equal(depIx.accounts[3].address, PACIFICA_VAULT);
  assert.equal(depIx.data.length, 16);
  const dv = new DataView(depIx.data.buffer, depIx.data.byteOffset, depIx.data.byteLength);
  assert.equal(dv.getBigUint64(8, true), 25_000_000n);

  await assert.rejects(
    () => forwardPacificaSignedPost('/evil/path', { account: '11111111111111111111111111111111', signature: 'sig', timestamp: 1 }),
    (err) => err?.status === 403
  );

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('/account?')) {
        return Response.json({
          data: {
            balance: '100',
            account_equity: '112.5',
            available_to_spend: '85',
            available_to_withdraw: '80',
            total_margin_used: '27.5',
            cross_mmr: '5'
          }
        });
      }
      if (u.includes('/positions?')) {
        return Response.json({
          data: [{ symbol: 'kBONK', side: 'bid', amount: '10', entry_price: '0.012', liquidation_price: '0.008', margin: '15' }]
        });
      }
      if (u.includes('/orders?')) {
        return Response.json({
          data: [{ order_id: 42, symbol: 'SOL', side: 'bid', order_type: 'limit', initial_amount: '2', filled_amount: '0', cancelled_amount: '0', price: '55', reduce_only: false, tif: 'GTC' }]
        });
      }
      if (u.includes('/account/builder_codes/approvals?')) {
        return Response.json({ data: [{ builder_code: 'bitmae', max_fee_rate: '0.0005' }] });
      }
      if (u.endsWith('/orders/create_market') && init?.method === 'POST') {
        return Response.json({ success: true, data: { order_id: 9001 } });
      }
      return new Response('unexpected ' + u, { status: 404 });
    };

    const snap = await fetchPacificaAccountSnapshot('So11111111111111111111111111111111111111112');
    assert.equal(snap.ok, true);
    assert.equal(snap.userExists, true);
    assert.equal(snap.margin.equity, 112.5);
    assert.equal(snap.positions.length, 1);
    assert.equal(snap.positions[0].marketId, 'BONK-PERP');
    assert.equal(snap.positions[0].size, 10_000);
    assert.ok(Math.abs(snap.positions[0].entryPrice - 0.000012) < 1e-9);
    assert.equal(snap.openOrders.length, 1);
    assert.equal(snap.openOrders[0].marketId, 'SOL-PERP');
    assert.equal(snap.builderApprovals[0].builder_code, 'bitmae');

    const fwd = await forwardPacificaSignedPost('/orders/create_market', {
      account: 'So11111111111111111111111111111111111111112',
      signature: 'Base58SigHere',
      timestamp: Date.now(),
      symbol: 'SOL',
      amount: '0.5',
      side: 'bid'
    });
    assert.equal(fwd.ok, true);
    assert.equal(fwd.data.order_id, 9001);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Stock/FX perps catalog, Token-2022 Spot xStocks, Trigger Limit & Recurring DCA builders', async () => {
  for (const sym of ['NVDA-PERP', 'TSLA-PERP', 'SP500-PERP', 'XAU-PERP', 'EURUSD-PERP']) {
    const m = findMarket(sym);
    assert.ok(m, `Missing expanded perp market ${sym}`);
    assert.equal(m.pacificaSupported, true);
  }
  assert.equal(findMarket('NVDA-PERP').complianceCategory, 'equity_perps');
  assert.equal(findMarket('EURUSD-PERP').complianceCategory, 'commodity_fx_perps');

  const xstocks = SPOT_TOKEN_CATALOG.filter((t) => t.assetClass === 'stock');
  assert.equal(xstocks.length, 15);
  assert.equal(xstocks[0].tokenProgram, TOKEN_2022_PROGRAM_ID);

  const feeWallet = 'So11111111111111111111111111111111111111112';
  const nvdaxMint = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
  const ataSpl = await deriveSwapFeeAccount(feeWallet, nvdaxMint, SPL_TOKEN_PROGRAM_ID);
  const ataT22 = await deriveSwapFeeAccount(feeWallet, nvdaxMint, TOKEN_2022_PROGRAM_ID);
  assert.ok(ataSpl && ataT22 && ataSpl !== ataT22);

  let capturedTriggerBody = null;
  let capturedDcaBody = null;
  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/trigger/v1/createOrder')) {
      capturedTriggerBody = JSON.parse(init.body);
      return Response.json({ order: 'TrigOrd111', requestId: 'req-trig', transaction: 'TRIG_BASE64_TX' });
    }
    if (u.includes('/recurring/v1/createOrder')) {
      capturedDcaBody = JSON.parse(init.body);
      return Response.json({ requestId: 'req-dca', transaction: 'DCA_BASE64_TX' });
    }
    return new Response('unexpected', { status: 404 });
  };

  const trig = await buildSpotLimitOrderTx({
    maker: feeWallet,
    inputMint: 'USDC',
    outputMint: 'NVDAx',
    makingAmount: '100000000',
    takingAmount: '80000000',
    feeWallet,
    feeBps: 20,
    fetchImpl: mockFetch
  });
  assert.equal(trig.ok, true);
  assert.equal(trig.transaction, 'TRIG_BASE64_TX');
  assert.equal(trig.feeBps, 20);
  assert.equal(capturedTriggerBody.feeAccount, ataT22);
  assert.equal(capturedTriggerBody.outputMint, nvdaxMint);

  const dca = await buildSpotDcaCreateTx({
    user: feeWallet,
    inputMint: 'USDC',
    outputMint: 'NVDAx',
    inAmount: 100_000_000,
    numberOfOrders: 4,
    intervalSec: 86_400,
    fetchImpl: mockFetch
  });
  assert.equal(dca.ok, true);
  assert.equal(dca.transaction, 'DCA_BASE64_TX');
  assert.equal(capturedDcaBody.params.time.numberOfOrders, 4);
  assert.equal(capturedDcaBody.params.time.interval, 86_400);
});

test('SPOT_TOKEN_CATALOG perpMarketId links all exist and Spot OHLCV normalize/aggregate helpers work cleanly', () => {
  const perpIds = new Set(BITMAE_MARKETS.map((m) => m.id));
  assert.equal(SPOT_TOKEN_CATALOG.length, 32);
  for (const tok of SPOT_TOKEN_CATALOG) {
    if (tok.perpMarketId !== null && tok.perpMarketId !== undefined) {
      assert.ok(perpIds.has(tok.perpMarketId), `Invalid perpMarketId ${tok.perpMarketId} on ${tok.symbol}`);
    }
  }

  const normalized = normalizeSpotCandles([
    { time: 14400, open: 100, high: 105, low: 98, close: 102, volume: 10 },
    { time: 18000, open: 102, high: 108, low: 101, close: 107, volume: 20 },
    { time: 18000, open: 102, high: 110, low: 101, close: 109, volume: 25 },
    { time: 21600, open: 0, high: 5, low: 0, close: 5, volume: 1 },
    { time: 28800, open: 110, high: 112, low: 109, close: 111, volume: 5 }
  ]);
  assert.equal(normalized.length, 3);
  assert.equal(normalized[1].close, 109);

  const agg4h = aggregateSpotCandles(normalized, 14_400);
  assert.equal(agg4h.length, 2);
  assert.equal(agg4h[0].time, 14400);
  assert.equal(agg4h[0].open, 100);
  assert.equal(agg4h[0].high, 110);
  assert.equal(agg4h[0].low, 98);
  assert.equal(agg4h[0].close, 109);
  assert.equal(agg4h[0].volume, 35);
  assert.equal(typeof resetSpotEngineCachesForTests, 'function');
});

test('Mainnet markets never return synthetic Offline Fallback candles and all 61 carry live OHLCV feeds', async () => {
  const mainnet = BITMAE_MARKETS.filter((m) => m.marketKind === 0);
  assert.equal(mainnet.length, 61);
  for (const m of mainnet) {
    assert.ok(
      m.pacificaSymbol || m.okxInstId || m.hlCoin || m.yahooSymbol,
      `Mainnet market ${m.id} missing live OHLCV source identifier`
    );
  }

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('offline', { status: 503 });
  try {
    const res = await fetchMarketCandlesWithSource(findMarket('NVDA-PERP'), '1h', 120);
    assert.equal(res.source, 'Unavailable');
    assert.deepEqual(res.candles, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('multi-RPC failover pools, Swap Pro V1 x-api-key + 429 retry, and Spot balance RPC failover', async () => {
  const cfg = resolveClusterConfig('mainnet-beta', {
    heliusApiKey: 'demo-key',
    fallbackRpcUrls: 'https://extra-1.example, https://extra-2.example'
  });
  assert.ok(Array.isArray(cfg.readRpcPool) && cfg.readRpcPool.length >= 4);
  assert.ok(cfg.writeRpcPool[0].includes('mainnet.helius-rpc.com'));
  assert.ok(cfg.readRpcPool.includes('https://extra-1.example'));

  let quoteCalls = 0;
  let sawProKey = false;
  const swapMock = async (url, init) => {
    const u = String(url);
    quoteCalls++;
    if (u.startsWith('https://api.jup.ag/swap/v1/quote')) {
      if (init?.headers?.['x-api-key'] === 'jup-pro-key') sawProKey = true;
      if (quoteCalls === 1) return new Response('rate limited', { status: 429 });
      return Response.json({
        inputMint: 'So11111111111111111111111111111111111111112',
        outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        inAmount: '100000000',
        outAmount: '15000000',
        otherAmountThreshold: '14900000',
        priceImpactPct: '0.0001',
        routePlan: []
      });
    }
    return new Response('unexpected ' + u, { status: 404 });
  };

  const q = await fetchMainnetSwapQuote({
    inputMint: 'SOL',
    outputMint: 'USDC',
    amountRaw: '100000000',
    feeBps: 20,
    apiKey: 'jup-pro-key',
    fetchImpl: swapMock
  });
  assert.equal(q.mode, 'v1');
  assert.equal(q.outAmount, '15000000');
  assert.equal(sawProKey, true);
  assert.equal(quoteCalls, 2);

  let rpcAttempts = [];
  const rpcMock = async (url, init) => {
    rpcAttempts.push(url);
    if (String(url).includes('primary-rpc.example')) {
      return new Response('too many requests', { status: 429 });
    }
    const body = JSON.parse(init?.body || '{}');
    if (body.method === 'getBalance') {
      return Response.json({ jsonrpc: '2.0', id: body.id, result: { value: 1_500_000_000 } });
    }
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { value: [] } });
  };
  const spotBal = await fetchWalletSpotBalances(
    ['https://primary-rpc.example', 'https://backup-rpc.example'],
    'So11111111111111111111111111111111111111112',
    rpcMock
  );
  assert.equal(spotBal.sol, 1.5);
  assert.ok(rpcAttempts.includes('https://primary-rpc.example'));
  assert.ok(rpcAttempts.includes('https://backup-rpc.example'));
});

test('Dynamic Pacifica 80+ perpetual discovery, Spot exclusion, resolveDynamicMarket & advanced order allowlist', () => {
  for (const ep of [
    '/orders/edit',
    '/orders/stop/create',
    '/orders/stop/cancel',
    '/orders/twap/create',
    '/orders/twap/cancel'
  ]) {
    assert.equal(PACIFICA_ALLOWED_ACTIONS.has(ep), true, `Missing ${ep} in PACIFICA_ALLOWED_ACTIONS`);
  }

  const specs = [
    { symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 40, tick_size: 0.01, lot_size: 0.01, min_order_size: 10 },
    { symbol: 'SOL-USDC', instrument_type: 'spot', max_leverage: 1, tick_size: 0.01, lot_size: 0.01 },
    { symbol: 'SKHYNIX', instrument_type: 'perpetual', max_leverage: 20, tick_size: 0.05, lot_size: 0.1, min_order_size: 10 },
    { symbol: 'kFLOKI', instrument_type: 'perpetual', max_leverage: 10, tick_size: 0.00001, lot_size: 1, min_order_size: 10 }
  ];
  const prices = [
    { symbol: 'SKHYNIX', mark: '148.5', funding: '0.000012', open_interest: '25000', volume_24h: '3200000' },
    { symbol: 'kFLOKI', mark: '0.045', funding: '0.00002', open_interest: '1500000', volume_24h: '950000' }
  ];

  const merged = mergeDynamicPacificaMarkets(BITMAE_MARKETS, specs, prices);
  assert.equal(merged.some((m) => m.id === 'SOL-USDC-PERP' || m.pacificaSymbol === 'SOL-USDC'), false);

  const sol = merged.find((m) => m.id === 'SOL-PERP');
  assert.equal(sol.pacificaMaxLeverage, 40);
  assert.equal(sol.pacificaTickSize, 0.01);

  const sk = merged.find((m) => m.id === 'SKHYNIX-PERP');
  assert.ok(sk, 'Dynamic SKHYNIX-PERP should be discovered');
  assert.equal(sk.pacificaSymbol, 'SKHYNIX');
  assert.equal(sk.pacificaSupported, true);
  assert.ok(sk.marketId >= 1000);
  assert.equal(sk.initialPrice, 148.5);

  const floki = merged.find((m) => m.id === 'FLOKI-PERP');
  assert.ok(floki, 'Dynamic kFLOKI should map to FLOKI-PERP');
  assert.equal(floki.pacificaSymbol, 'kFLOKI');
  assert.equal(floki.pacificaPriceDivisor, 1000);

  assert.equal(resolveDynamicMarket('SKHYNIX-PERP', merged)?.pacificaSymbol, 'SKHYNIX');
  assert.equal(resolveDynamicMarket('SOL-PERP', merged)?.id, 'SOL-PERP');
  assert.equal(resolveDynamicMarket('NEWMEME-PERP')?.pacificaSymbol, 'NEWMEME');
  assert.equal(resolveDynamicMarket('SOL-USDC'), null);

  const directSpot = createDynamicPacificaMarket({ symbol: 'BTC-USDC', instrument_type: 'spot' });
  assert.equal(directSpot, null);
});

test('Dynamic Spot catalog discovery, V2 safety audit normalization, Gecko fallback & unknown holding enrichment', async () => {
  const popcatMint = '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr';
  const orcaMint = 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE';
  const spamMint = '8s9x1A2B3C4D5E6F7G8H9J1K2L3M4N5P6Q7R8S9T1U2V';
  const msolMint = 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So';

  const normUnverified = normalizeSpotTokenV2(
    {
      id: spamMint,
      symbol: 'SCAM',
      name: 'Low Liq Meme',
      decimals: 6,
      tokenProgram: SPL_TOKEN_PROGRAM_ID,
      isVerified: false,
      usdPrice: 0.01,
      liquidity: 1500,
      stats24h: { priceChange: 12.5, buyVolume: 300, sellVolume: 200 },
      audit: { mintAuthorityDisabled: false, freezeAuthorityDisabled: false, topHoldersPercentage: 85 }
    },
    { sourceTag: 'trending', trendingRank: 1 }
  );
  assert.equal(normUnverified.isVerified, false);
  assert.equal(normUnverified.audit.mintAuthorityDisabled, false);
  assert.equal(normUnverified.audit.freezeAuthorityDisabled, false);
  assert.equal(normUnverified.volume24h, 500);
  assert.equal(normUnverified.priceChange24h, 12.5);
  assert.equal(normUnverified.isTrending, true);
  assert.equal(normUnverified.trendingRank, 1);

  const v2MockFetch = async (url) => {
    const u = String(url);
    if (u.includes('/toptrending/24h')) {
      return Response.json([
        {
          id: popcatMint,
          symbol: 'POPCAT',
          name: 'Popcat',
          icon: 'https://cdn.example/popcat.png',
          decimals: 9,
          tokenProgram: SPL_TOKEN_PROGRAM_ID,
          isVerified: true,
          usdPrice: 0.42,
          mcap: 410_000_000,
          liquidity: 4_500_000,
          organicScore: 91.2,
          stats24h: { priceChange: 18.4, buyVolume: 12_000_000, sellVolume: 11_000_000 },
          audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 14.2 }
        },
        {
          id: spamMint,
          symbol: 'SPAM',
          name: 'Tiny Pool',
          decimals: 6,
          isVerified: false,
          usdPrice: 0.001,
          liquidity: 800
        }
      ]);
    }
    if (u.includes('/toptraded/24h')) {
      return Response.json([
        {
          id: orcaMint,
          symbol: 'ORCA',
          name: 'Orca',
          icon: 'https://cdn.example/orca.png',
          decimals: 6,
          isVerified: true,
          usdPrice: 3.15,
          mcap: 165_000_000,
          liquidity: 8_200_000,
          stats24h: { priceChange: 4.1, buyVolume: 6_000_000, sellVolume: 5_500_000 }
        }
      ]);
    }
    if (u.includes('/toporganicscore/24h')) {
      return Response.json([
        {
          id: 'So11111111111111111111111111111111111111112',
          symbol: 'SOL',
          name: 'Wrapped SOL',
          decimals: 9,
          isVerified: true,
          usdPrice: 185,
          mcap: 88_000_000_000,
          liquidity: 500_000_000,
          stats24h: { priceChange: 2.3, buyVolume: 150_000_000, sellVolume: 140_000_000 }
        }
      ]);
    }
    if (u.includes('/search?query=')) {
      return Response.json([
        {
          id: orcaMint,
          symbol: 'ORCA',
          name: 'Orca',
          icon: 'https://cdn.example/orca.png',
          decimals: 6,
          isVerified: true,
          usdPrice: 3.15,
          mcap: 165_000_000,
          liquidity: 8_200_000,
          stats24h: { priceChange: 4.1, buyVolume: 6_000_000, sellVolume: 5_500_000 },
          audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true }
        }
      ]);
    }
    return new Response('unexpected', { status: 404 });
  };

  const searched = await searchSpotTokens('ORCA', { fetchImpl: v2MockFetch });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].isVerified, true);
  assert.equal(searched[0].volume24h, 11_500_000);
  assert.equal(searched[0].priceChange24h, 4.1);
  assert.equal(searched[0].mcap, 165_000_000);
  assert.equal(searched[0].audit.mintAuthorityDisabled, true);

  const disc = await fetchDynamicSpotCatalog({ fetchImpl: v2MockFetch });
  assert.equal(disc.length, 4);

  const merged = mergeDynamicSpotCatalog(SPOT_TOKEN_CATALOG, disc, {
    So11111111111111111111111111111111111111112: { usdPrice: 186, priceChange24h: 2.5, liquidity: 500_000_000 }
  });
  assert.equal(merged.some((t) => t.mint === spamMint), false, 'Low-liquidity unverified spam should be filtered');
  assert.ok(merged.some((t) => t.mint === popcatMint && t.isTrending && t.category === 'MEMES'));
  assert.ok(merged.some((t) => t.mint === orcaMint && t.category === 'SOLANA'));
  const solMerged = merged.find((t) => t.symbol === 'SOL');
  assert.equal(solMerged.usdPrice, 186);
  assert.equal(solMerged.mcap, 88_000_000_000);
  assert.equal(merged.length, SPOT_TOKEN_CATALOG.length + 2);

  // GeckoTerminal trending fallback when Jupiter V2 category endpoints return 401
  const geckoOnly = await fetchDynamicSpotCatalog({
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('geckoterminal.com/api/v2/networks/solana/trending_pools')) {
        return Response.json({
          data: [
            {
              relationships: { base_token: { data: { id: `solana_${msolMint}` } } },
              attributes: {
                base_token_price_usd: '215.5',
                price_change_percentage: { h24: '3.2' },
                volume_usd: { h24: '950000' },
                reserve_in_usd: '12000000',
                fdv_usd: '850000000'
              }
            }
          ],
          included: [
            {
              type: 'token',
              id: `solana_${msolMint}`,
              attributes: { address: msolMint, symbol: 'mSOL', name: 'Marinade Staked SOL', decimals: 9, image_url: 'https://cdn.example/msol.png' }
            }
          ]
        });
      }
      return new Response('unauthorized', { status: 401 });
    }
  });
  assert.equal(geckoOnly.length, 1);
  assert.equal(geckoOnly[0].symbol, 'mSOL');
  assert.equal(geckoOnly[0].usdPrice, 215.5);
  assert.equal(geckoOnly[0].isTrending, true);
  assert.equal(geckoOnly[0].category, 'SOLANA');

  const enrichedMap = await enrichSpotTokensByMints([orcaMint], { fetchImpl: v2MockFetch });
  assert.equal(enrichedMap[orcaMint].symbol, 'ORCA');
  assert.equal(enrichedMap[orcaMint].usdPrice, 3.15);

  const enrichedBalances = await fetchWalletSpotBalances(
    'https://rpc.example.com',
    'So11111111111111111111111111111111111111112',
    {
      enrichUnknown: true,
      fetchImpl: async (url, init) => {
        if (String(url).includes('/search?query=')) {
          return v2MockFetch(url);
        }
        const rpc = JSON.parse(init?.body || '{}');
        if (rpc.method === 'getBalance') return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { value: 1_000_000_000 } });
        if (rpc.method === 'getTokenAccountsByOwner') {
          if (rpc.params?.[1]?.programId === SPL_TOKEN_PROGRAM_ID) {
            return Response.json({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                value: [
                  { account: { data: { parsed: { info: { mint: orcaMint, tokenAmount: { amount: '12500000', decimals: 6 } } } } } }
                ]
              }
            });
          }
          return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { value: [] } });
        }
        return new Response('unexpected', { status: 404 });
      }
    }
  );
  assert.equal(enrichedBalances.tokens.length, 1);
  assert.equal(enrichedBalances.tokens[0].symbol, 'ORCA');
  assert.equal(enrichedBalances.tokens[0].usdPrice, 3.15);
  assert.equal(enrichedBalances.tokens[0].logoUrl, 'https://cdn.example/orca.png');
  assert.equal(enrichedBalances.tokens[0].isVerified, true);
});

test('Deep historical chart pagination with before cursor across Pacifica, OKX history-candles & GeckoTerminal before_timestamp', async () => {
  const beforeSec = 1_750_000_000;
  const origFetch = globalThis.fetch;
  let sawPacificaEndTime = false;
  let sawOkxHistoryAfter = false;
  let sawGeckoBeforeTs = false;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.pacifica.fi/api/v1/kline')) {
      if (u.includes('end_time=')) sawPacificaEndTime = true;
      return Response.json({
        data: [
          { t: (beforeSec - 7200) * 1000, o: '140', h: '142', l: '139', c: '141', v: '100' },
          { t: (beforeSec + 3600) * 1000, o: '145', h: '146', l: '144', c: '145.5', v: '50' }
        ]
      });
    }
    if (u.includes('okx.com/api/v5/market/history-candles') && u.includes(`after=${beforeSec * 1000}`)) {
      sawOkxHistoryAfter = true;
      return Response.json({
        data: [
          [String((beforeSec - 3600) * 1000), '138', '139.5', '137', '139', '10', '10', '1390'],
          [String((beforeSec + 3600) * 1000), '150', '151', '149', '150', '5', '5', '750']
        ]
      });
    }
    if (u.includes('geckoterminal.com/api/v2/networks/solana/tokens/')) {
      return Response.json({
        data: [{ id: 'solana_PoolDeep1111111111111111111111111111111', attributes: { reserve_in_usd: '500000' } }]
      });
    }
    if (
      u.includes('geckoterminal.com/api/v2/networks/solana/pools/') &&
      u.includes(`before_timestamp=${beforeSec}`)
    ) {
      sawGeckoBeforeTs = true;
      return Response.json({
        data: {
          attributes: {
            ohlcv_list: [
              [beforeSec - 3600, 0.41, 0.43, 0.40, 0.42, 12000],
              [beforeSec + 3600, 0.50, 0.52, 0.49, 0.51, 5000]
            ]
          }
        }
      });
    }
    return new Response('unexpected ' + u, { status: 404 });
  };

  try {
    const pacRows = await fetchPacificaKlines('SOL', '1h', 100, { before: beforeSec });
    assert.equal(sawPacificaEndTime, true);
    assert.equal(pacRows.length, 1);
    assert.equal(Math.floor(pacRows[0].t / 1000), beforeSec - 7200);

    // Override Pacifica klines to return empty before listing date so OKX history-candles backfills cleanly
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('api.pacifica.fi/api/v1/kline')) {
        return Response.json({ data: [] });
      }
      if (u.includes('okx.com/api/v5/market/history-candles') && u.includes(`after=${beforeSec * 1000}`)) {
        sawOkxHistoryAfter = true;
        return Response.json({
          data: [
            [String((beforeSec - 3600) * 1000), '138', '139.5', '137', '139', '10', '10', '1390'],
            [String((beforeSec + 3600) * 1000), '150', '151', '149', '150', '5', '5', '750']
          ]
        });
      }
      if (u.includes('geckoterminal.com/api/v2/networks/solana/tokens/')) {
        return Response.json({
          data: [{ id: 'solana_PoolDeep1111111111111111111111111111111', attributes: { reserve_in_usd: '500000' } }]
        });
      }
      if (
        u.includes('geckoterminal.com/api/v2/networks/solana/pools/') &&
        u.includes(`before_timestamp=${beforeSec}`)
      ) {
        sawGeckoBeforeTs = true;
        return Response.json({
          data: {
            attributes: {
              ohlcv_list: [
                [beforeSec - 3600, 0.41, 0.43, 0.40, 0.42, 12000],
                [beforeSec + 3600, 0.50, 0.52, 0.49, 0.51, 5000]
              ]
            }
          }
        });
      }
      return new Response('unexpected ' + u, { status: 404 });
    };

    const solPerp = findMarket('SOL-PERP');
    const histPerp = await fetchMarketCandlesWithSource(solPerp, '1h', 100, { before: beforeSec });
    assert.equal(sawOkxHistoryAfter, true);
    assert.equal(histPerp.candles.length, 1);
    assert.ok(histPerp.candles[0].time < beforeSec);

    const histSpot = await fetchSpotTokenCandles('7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr', '1h', 100, {
      before: beforeSec
    });
    assert.equal(sawGeckoBeforeTs, true);
    assert.equal(histSpot.candles.length, 1);
    assert.ok(histSpot.candles[0].time < beforeSec);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Edge WS suppression, Mainnet tip instruction, rebroadcast expiry loop & Swap priority/Jito mapping', async () => {
  // (a) subscribeLiveSlotsAndAccount emits 'edge-rpc' without instantiating WebSocket
  const origWs = globalThis.WebSocket;
  let wsConstructed = false;
  globalThis.WebSocket = class FakeWs {
    constructor() {
      wsConstructed = true;
    }
  };
  let emittedStatus = '';
  try {
    const edgeTransport = new BitmaeTransport('mainnet-beta', {
      customRpcUrl: 'https://bitmae.xyz/api/rpc?cluster=mainnet-beta'
    });
    const unsub = edgeTransport.subscribeLiveSlotsAndAccount({
      onStatus: (st) => {
        emittedStatus = st;
      }
    });
    unsub();
    assert.equal(wsConstructed, false);
    assert.equal(emittedStatus, 'edge-rpc');
  } finally {
    globalThis.WebSocket = origWs;
  }

  // (b) buildTransactionMessage appends SystemProgram SOL tip instruction on Mainnet when tipLamports >= 5_000
  const mainnetTransport = new BitmaeTransport('mainnet-beta', {
    customRpcUrl: 'https://rpc.example.invalid'
  });
  const payer = bytesToBase58(new Uint8Array(32).fill(9));
  const dummyIx = {
    programAddress: SYSTEM_PROGRAM_ID,
    accounts: [],
    data: new Uint8Array([0])
  };
  const txMsg = await mainnetTransport.buildTransactionMessage({
    feePayer: payer,
    instructions: [dummyIx],
    computeUnitLimit: 100_000,
    microLamports: 10_000,
    tipLamports: 200_000,
    blockhash: {
      blockhash: bytesToBase58(new Uint8Array(32).fill(5)),
      lastValidBlockHeight: 500n
    }
  });
  const ixs = txMsg.instructions || [];
  const tipIx = ixs[ixs.length - 1];
  assert.equal(tipIx.programAddress, SYSTEM_PROGRAM_ID);
  assert.ok(HELIUS_SENDER_TIP_ACCOUNTS.includes(String(tipIx.accounts[1].address)));
  const view = new DataView(tipIx.data.buffer, tipIx.data.byteOffset, tipIx.data.byteLength);
  assert.equal(view.getUint32(0, true), 2);
  assert.equal(view.getBigUint64(4, true), 200_000n);
  assert.equal(JITO_TIP_ACCOUNTS.length, 8);

  // (c) sendAndConfirmWithRebroadcast rebroadcasts until confirmed AND throws BLOCKHASH_EXPIRED on block height overrun
  const origFetch = globalThis.fetch;
  try {
    let sendCount = 0;
    let statusCalls = 0;
    const seenSendOpts = [];
    globalThis.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.method === 'sendTransaction') {
        sendCount++;
        seenSendOpts.push(body.params[1]);
        return Response.json({ jsonrpc: '2.0', id: body.id, result: '5RebroadcastSig111' });
      }
      if (body.method === 'getSignatureStatuses') {
        statusCalls++;
        return Response.json({
          jsonrpc: '2.0',
          id: body.id,
          result: { value: statusCalls >= 4 ? [{ confirmationStatus: 'confirmed', err: null }] : [null] }
        });
      }
      if (body.method === 'getBlockHeight') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: 450 });
      }
      return new Response('unexpected', { status: 404 });
    };

    const confirmed = await mainnetTransport.sendAndConfirmWithRebroadcast('AQ==', {
      lastValidBlockHeight: 500,
      timeoutMs: 2_000,
      rebroadcastIntervalMs: 40,
      pollIntervalMs: 25,
      blockHeightCheckIntervalMs: 1_000,
      useSender: true,
      swqosOnly: true
    });
    assert.equal(confirmed.confirmed, true);
    assert.ok(sendCount >= 2, `Expected rebroadcast >= 2 sends, got ${sendCount}`);
    assert.equal(seenSendOpts[0].skipPreflight, true);
    assert.equal(seenSendOpts[0].maxRetries, 0);

    // Block height exceeds lastValidBlockHeight -> throws BLOCKHASH_EXPIRED
    globalThis.fetch = async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.method === 'sendTransaction') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: '5ExpiredSig222' });
      }
      if (body.method === 'getSignatureStatuses') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { value: [null] } });
      }
      if (body.method === 'getBlockHeight') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: 999 });
      }
      return new Response('unexpected', { status: 404 });
    };

    await assert.rejects(
      () =>
        mainnetTransport.sendAndConfirmWithRebroadcast('AQ==', {
          lastValidBlockHeight: 500,
          timeoutMs: 1_500,
          rebroadcastIntervalMs: 200,
          pollIntervalMs: 30,
          blockHeightCheckIntervalMs: 30,
          useSender: true
        }),
      (err) => err?.code === 'BLOCKHASH_EXPIRED'
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // (d) buildMainnetSwapTx maps High -> priorityLevelWithMaxLamports and VeryHigh -> jitoTipLamports
  const seenSwapPayloads = [];
  const mockSwapFetch = async (url, init) => {
    seenSwapPayloads.push(JSON.parse(init.body));
    return Response.json({ swapTransaction: 'AQTX==', lastValidBlockHeight: 777 });
  };
  const qSample = {
    inputMint: 'So11111111111111111111111111111111111111112',
    outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    inAmount: '1000000',
    outAmount: '150000'
  };
  const highTx = await buildMainnetSwapTx({
    quoteResponse: qSample,
    userPublicKey: payer,
    priorityTier: 'High',
    fetchImpl: mockSwapFetch
  });
  assert.equal(highTx.usedJitoTip, false);
  assert.equal(seenSwapPayloads[0].prioritizationFeeLamports.priorityLevelWithMaxLamports.priorityLevel, 'high');

  const veryHighTx = await buildMainnetSwapTx({
    quoteResponse: qSample,
    userPublicKey: payer,
    priorityTier: 'VeryHigh',
    fetchImpl: mockSwapFetch
  });
  assert.equal(veryHighTx.usedJitoTip, true);
  assert.equal(veryHighTx.jitoTipLamports, 1_000_000);
  assert.equal(seenSwapPayloads[1].prioritizationFeeLamports.jitoTipLamports, 1_000_000);
});
