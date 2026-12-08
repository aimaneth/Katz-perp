import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction
} from '@solana/web3.js';
import nacl from 'tweetnacl';
import {
  BN,
  BASE_PRECISION,
  BulkAccountLoader,
  DriftClient,
  MarketType,
  OrderParamsBitFlag,
  OrderTriggerCondition,
  OrderType,
  PRICE_PRECISION,
  PerpMarkets,
  PositionDirection,
  PostOnlyParams,
  QUOTE_PRECISION,
  SpotMarkets,
  convertToNumber,
  fetchRevenueShareEscrowAccount,
  generateSignedMsgUuid,
  getLimitOrderParams,
  getMarketOrderParams,
  getRevenueShareEscrowAccountPublicKey,
  getTriggerMarketOrderParams,
  getUserAccountPublicKey,
  initialize,
  isVariant
} from '@drift-labs/sdk';
import { DRIFT_SUPPORTED_MARKETS, getDriftMarketByIndex } from '@katz/sdk';
import { signAndSendSerializedBase64WithWallet } from './walletStandard.js';

export const DRIFT_SPOT_MARKETS = {
  USDC: { index: 0, decimals: 6 },
  SOL: { index: 1, decimals: 9 },
  jitoSOL: { index: 6, decimals: 9 }
};

export const DRIFT_SWIFT_URL = 'https://swift.drift.trade';

const DEFAULT_CORE_PERP_INDEXES = [0, 1, 2];
const DRIFT_SPOT_INDEXES = [0, 1, 6];
const SPOT_PRECISION_MAP = {
  0: new BN(10).pow(new BN(6)),
  1: new BN(10).pow(new BN(9)),
  6: new BN(10).pow(new BN(9))
};

function resolveTxParams(client, priorityMicroLamports) {
  const raw = Number(priorityMicroLamports ?? 0);
  const clamped = Number.isFinite(raw) && raw > 0
    ? Math.min(250_000, Math.max(1_000, Math.round(raw)))
    : 5_000;
  return {
    computeUnits: client?.txParams?.computeUnits || 450_000,
    computeUnitsPrice: clamped
  };
}

async function postSwiftOrderPayload(payload) {
  const serialized = JSON.stringify(payload);
  try {
    const proxyRes = await fetch('/api/mainnet/swift-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: serialized
    });
    const ct = proxyRes.headers?.get?.('content-type') || '';
    if (proxyRes.status !== 404 && ct.includes('application/json')) {
      return proxyRes;
    }
  } catch {
    // Fall back to direct Swift endpoint when local middleware is absent
  }
  return fetch(`${DRIFT_SWIFT_URL}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: serialized
  });
}

let cachedEntry = null;
let pendingInit = null;

function resolveRpcEndpoint(rpcUrl) {
  const clean = String(rpcUrl || '/api/rpc?cluster=mainnet-beta&lane=read').trim();
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${clean.startsWith('/') ? '' : '/'}${clean}`;
  }
  return `http://127.0.0.1:4173${clean.startsWith('/') ? '' : '/'}${clean}`;
}

const MAINNET_DELEGATE_STORAGE_PREFIX = 'katz_mainnet_delegate_v1_';

function signDetachedEd25519(messageBytes, secretKey) {
  const fn = nacl?.sign?.detached || nacl?.default?.sign?.detached;
  if (typeof fn !== 'function') {
    throw new Error('Ed25519 detached signing helper unavailable.');
  }
  return fn(messageBytes, secretKey);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function loadStoredDelegate(walletAddress) {
  if (!walletAddress || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${MAINNET_DELEGATE_STORAGE_PREFIX}${walletAddress}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.secretKeyBase64 || !parsed?.publicKey) return null;
    const kp = Keypair.fromSecretKey(base64ToBytes(parsed.secretKeyBase64));
    if (kp.publicKey.toBase58() !== parsed.publicKey) return null;
    return {
      keypair: kp,
      publicKey: parsed.publicKey,
      createdAt: Number(parsed.createdAt || 0)
    };
  } catch {
    return null;
  }
}

function saveStoredDelegate(walletAddress, keypair) {
  if (!walletAddress || !keypair || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      `${MAINNET_DELEGATE_STORAGE_PREFIX}${walletAddress}`,
      JSON.stringify({
        secretKeyBase64: bytesToBase64(keypair.secretKey),
        publicKey: keypair.publicKey.toBase58(),
        createdAt: Date.now()
      })
    );
  } catch {
    // ignore private-browsing storage quotas
  }
}

function clearStoredDelegate(walletAddress) {
  if (!walletAddress || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${MAINNET_DELEGATE_STORAGE_PREFIX}${walletAddress}`);
  } catch {
    // ignore storage errors
  }
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    bin += String.fromCharCode(...arr.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function hexEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, '0');
  }
  return out;
}

function isWalletRejectionError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err?.code === 4001 ||
    msg.includes('reject') ||
    msg.includes('declined') ||
    msg.includes('cancelled') ||
    msg.includes('canceled') ||
    msg.includes('user denied')
  );
}

export function resolveBuilderConfig(env = {}) {
  const rawWallet = String(
    env?.VITE_KATZ_BUILDER_WALLET ||
      (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_KATZ_BUILDER_WALLET : '') ||
      ''
  ).trim();
  let pubkey = null;
  if (rawWallet) {
    try {
      pubkey = new PublicKey(rawWallet);
    } catch {
      pubkey = null;
    }
  }

  const rawTenth = Number(
    env?.VITE_KATZ_BUILDER_FEE_TENTH_BPS ??
      (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_KATZ_BUILDER_FEE_TENTH_BPS : undefined) ??
      50
  );
  const feeTenthBps = pubkey && Number.isFinite(rawTenth)
    ? Math.min(100, Math.max(0, Math.round(rawTenth)))
    : 0;

  return {
    configured: Boolean(pubkey && feeTenthBps > 0),
    wallet: pubkey ? pubkey.toBase58() : '',
    pubkey,
    feeTenthBps
  };
}

function buildMainnetOracleInfos(perpIndexes = DEFAULT_CORE_PERP_INDEXES) {
  const allowedPerp = new Set(perpIndexes);
  const seen = new Set();
  const out = [];
  const perpList = (PerpMarkets['mainnet-beta'] || []).filter((m) =>
    allowedPerp.has(m.marketIndex)
  );
  const spotList = (SpotMarkets['mainnet-beta'] || []).filter((m) =>
    DRIFT_SPOT_INDEXES.includes(m.marketIndex)
  );
  for (const item of [...perpList, ...spotList]) {
    if (!item?.oracle) continue;
    const key = `${item.oracle.toBase58()}:${JSON.stringify(item.oracleSource || {})}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      publicKey: item.oracle,
      source: item.oracleSource
    });
  }
  return out;
}

function createReadOnlyAdapter(walletAddress) {
  const publicKey = new PublicKey(walletAddress);
  return {
    publicKey,
    signTransaction: async (tx) => tx,
    signAllTransactions: async (txs) => txs
  };
}

function floatToBn(value, precisionBn) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return new BN(0);
  const pStr = precisionBn.toString();
  const decimals = Math.max(0, pStr.length - 1);
  const fixed = n.toFixed(Math.min(9, decimals));
  const [wholePart, fracPart = ''] = fixed.split('.');
  const paddedFrac = fracPart.slice(0, decimals).padEnd(decimals, '0');
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+(?=\d)/, '');
  return new BN(combined || '0');
}

function serializeUnsignedTxBase64(tx) {
  if (tx && typeof tx.version === 'number') {
    return bytesToBase64(tx.serialize());
  }
  return bytesToBase64(
    tx.serialize({ requireAllSignatures: false, verifySignatures: false })
  );
}

async function signUtf8MessageWithWallet(wallet, utf8Bytes) {
  const bytes = utf8Bytes instanceof Uint8Array ? utf8Bytes : new Uint8Array(utf8Bytes);
  const stdWallet = wallet?.standardWallet;
  const stdAccount =
    wallet?.standardAccount ||
    stdWallet?.accounts?.find((a) => a.address === wallet.address) ||
    stdWallet?.accounts?.[0] ||
    null;

  if (stdWallet?.features?.['solana:signMessage'] && stdAccount) {
    const out = await stdWallet.features['solana:signMessage'].signMessage({
      message: bytes,
      account: stdAccount
    });
    const first = Array.isArray(out) ? out[0] : out;
    if (first?.signature) {
      return new Uint8Array(first.signature);
    }
  }

  const provider = wallet?.provider;
  if (provider && typeof provider.signMessage === 'function') {
    const out = await provider.signMessage(bytes, 'utf8');
    const sig = out?.signature || out;
    if (sig) {
      return new Uint8Array(sig);
    }
  }

  return null;
}

export async function resetDriftClient() {
  if (cachedEntry?.client) {
    try {
      await cachedEntry.client.unsubscribe();
    } catch {
      // ignore teardown errors
    }
  }
  cachedEntry = null;
  pendingInit = null;
}

export async function ensurePerpMarketsSubscribed(entry, marketIndexes = []) {
  if (!entry?.client?.accountSubscriber) return;
  const sub = entry.client.accountSubscriber;
  const subscribed = entry.subscribedPerpIndexes || new Set();
  const missing = Array.from(new Set(marketIndexes))
    .map((n) => Number(n))
    .filter((idx) => Number.isInteger(idx) && idx >= 0 && !subscribed.has(idx));

  if (missing.length === 0) return;

  const mainnetPerps = PerpMarkets['mainnet-beta'] || [];
  let addedAny = false;
  for (const idx of missing) {
    const cfg = mainnetPerps.find((m) => m.marketIndex === idx);
    if (!cfg) continue;
    try {
      if (cfg.oracle && typeof sub.addOracle === 'function') {
        await sub.addOracle({ publicKey: cfg.oracle, source: cfg.oracleSource }).catch(() => {});
      }
      if (typeof sub.addPerpMarket === 'function') {
        await sub.addPerpMarket(idx);
      }
      subscribed.add(idx);
      addedAny = true;
    } catch {
      // ignore non-critical subscription errors for inactive markets
    }
  }
  entry.subscribedPerpIndexes = subscribed;
  if (addedAny) {
    if (typeof sub.setPerpOracleMap === 'function') {
      await sub.setPerpOracleMap().catch(() => {});
    }
    await entry.accountLoader?.load?.().catch(() => {});
  }
}

export async function getDriftClient({
  rpcUrl,
  walletAddress,
  ensureUserSubscribed = false,
  activeMarketIndex = 0
}) {
  if (!walletAddress) {
    throw new Error('Connect a Solana wallet first.');
  }
  const resolvedRpc = resolveRpcEndpoint(rpcUrl);

  if (
    cachedEntry &&
    cachedEntry.walletAddress === walletAddress &&
    cachedEntry.rpcUrl === resolvedRpc
  ) {
    if (ensureUserSubscribed && cachedEntry.skipLoadUsers) {
      await resetDriftClient();
    } else {
      if (Number.isInteger(Number(activeMarketIndex)) && Number(activeMarketIndex) >= 0) {
        await ensurePerpMarketsSubscribed(cachedEntry, [Number(activeMarketIndex)]);
      }
      return cachedEntry;
    }
  }

  if (pendingInit) {
    const waited = await pendingInit;
    if (Number.isInteger(Number(activeMarketIndex)) && Number(activeMarketIndex) >= 0) {
      await ensurePerpMarketsSubscribed(waited, [Number(activeMarketIndex)]);
    }
    return waited;
  }

  pendingInit = (async () => {
    if (cachedEntry) {
      await resetDriftClient();
    }

    const sdkConfig = initialize({ env: 'mainnet-beta' });
    const programId = new PublicKey(sdkConfig.DRIFT_PROGRAM_ID);
    const ownerPubkey = new PublicKey(walletAddress);
    const connection = new Connection(resolvedRpc, 'confirmed');
    const walletAdapter = createReadOnlyAdapter(walletAddress);

    const userAccountPubkey = await getUserAccountPublicKey(programId, ownerPubkey, 0);
    const userAcctInfo = await connection.getAccountInfo(userAccountPubkey).catch(() => null);
    const userExistsOnChain = Boolean(userAcctInfo);

    const initialPerpIndexes = Array.from(
      new Set([
        ...DEFAULT_CORE_PERP_INDEXES,
        ...(Number.isInteger(Number(activeMarketIndex)) && Number(activeMarketIndex) >= 0
          ? [Number(activeMarketIndex)]
          : [])
      ])
    );

    const accountLoader = new BulkAccountLoader(connection, 'confirmed', 10_000);
    const oracleInfos = buildMainnetOracleInfos(initialPerpIndexes);

    const client = new DriftClient({
      connection,
      wallet: walletAdapter,
      programID: programId,
      env: 'mainnet-beta',
      authority: ownerPubkey,
      activeSubAccountId: 0,
      txVersion: 0,
      txParams: { computeUnits: 450_000, computeUnitsPrice: 5_000 },
      perpMarketIndexes: initialPerpIndexes,
      spotMarketIndexes: DRIFT_SPOT_INDEXES,
      oracleInfos,
      ...(userExistsOnChain
        ? { subAccountIds: [0], skipLoadUsers: false }
        : { subAccountIds: [], skipLoadUsers: true }),
      accountSubscription: {
        type: 'polling',
        accountLoader
      }
    });

    await client.subscribe();

    const entry = {
      client,
      connection,
      accountLoader,
      programId,
      ownerPubkey,
      walletAddress,
      rpcUrl: resolvedRpc,
      skipLoadUsers: !userExistsOnChain,
      subscribedPerpIndexes: new Set(initialPerpIndexes)
    };
    cachedEntry = entry;
    return entry;
  })();

  try {
    return await pendingInit;
  } finally {
    pendingInit = null;
  }
}

async function resolveBuilderStatus(client, connection, ownerPubkey, programId) {
  const builderCfg = resolveBuilderConfig();
  let escrowAccount = null;
  try {
    escrowAccount = await fetchRevenueShareEscrowAccount(connection, client.program, ownerPubkey);
  } catch {
    escrowAccount = null;
  }

  const approvedBuilders = Array.isArray(escrowAccount?.approvedBuilders)
    ? escrowAccount.approvedBuilders
    : [];
  let builderIdx = null;
  let maxApprovedTenthBps = 0;

  if (builderCfg.pubkey) {
    approvedBuilders.forEach((b, idx) => {
      if (b?.authority && b.authority.equals(builderCfg.pubkey)) {
        const cap = Number(b.maxFeeTenthBps || 0);
        if (cap > 0) {
          builderIdx = idx;
          maxApprovedTenthBps = cap;
        }
      }
    });
  }

  let signedMsgInitialized = false;
  try {
    signedMsgInitialized = await client.isSignedMsgUserOrdersAccountInitialized(ownerPubkey);
  } catch {
    signedMsgInitialized = false;
  }

  return {
    configured: builderCfg.configured,
    builderWallet: builderCfg.wallet,
    feeTenthBps: builderCfg.feeTenthBps,
    escrowInitialized: Boolean(escrowAccount),
    escrowPubkey: getRevenueShareEscrowAccountPublicKey(programId, ownerPubkey).toBase58(),
    builderApproved: Boolean(
      builderCfg.configured && builderIdx !== null && maxApprovedTenthBps >= builderCfg.feeTenthBps
    ),
    builderIdx,
    maxApprovedTenthBps,
    signedMsgInitialized
  };
}

async function buildEscrowAndApproveIxs(client, connection, ownerPubkey, builderCfg) {
  if (!builderCfg?.pubkey || builderCfg.feeTenthBps <= 0) return [];
  let escrowAccount = null;
  try {
    escrowAccount = await fetchRevenueShareEscrowAccount(connection, client.program, ownerPubkey);
  } catch {
    escrowAccount = null;
  }

  const ixs = [];
  if (!escrowAccount) {
    ixs.push(await client.getInitializeRevenueShareEscrowIx(ownerPubkey, 8));
  }

  const targetCap = Math.max(builderCfg.feeTenthBps, 100);
  const existing = (escrowAccount?.approvedBuilders || []).find(
    (b) => b?.authority && b.authority.equals(builderCfg.pubkey)
  );
  if (!existing || Number(existing.maxFeeTenthBps || 0) < builderCfg.feeTenthBps) {
    ixs.push(await client.getChangeApprovedBuilderIx(builderCfg.pubkey, targetCap, true));
  }
  return ixs;
}

function getEnumKey(enumVal) {
  if (!enumVal || typeof enumVal !== 'object') return '';
  return Object.keys(enumVal)[0] || '';
}

async function computeDelegateStatusFromEntry(entry, walletAddress) {
  const local = loadStoredDelegate(walletAddress);
  let onChainDelegate = '';
  let hasOnChain = false;
  if (!entry.skipLoadUsers && entry.client.hasUser(0)) {
    try {
      const userAccount = entry.client.getUser(0).getUserAccount();
      const rawDel = userAccount?.delegate;
      if (rawDel && !rawDel.equals(PublicKey.default)) {
        hasOnChain = true;
        onChainDelegate = rawDel.toBase58();
      }
    } catch {
      // keep inactive defaults
    }
  }
  const matchesLocal = Boolean(local && hasOnChain && onChainDelegate === local.publicKey);
  const solBalance = local
    ? (await entry.connection.getBalance(local.keypair.publicKey).catch(() => 0)) / 1e9
    : 0;
  return {
    active: matchesLocal,
    onChainDelegate,
    delegatePubkey: local?.publicKey || onChainDelegate || '',
    matchesLocal,
    solBalance
  };
}

function resolveActiveDelegateKeypair(entry, walletAddress) {
  const local = loadStoredDelegate(walletAddress);
  if (!local || entry.skipLoadUsers || !entry.client.hasUser(0)) return null;
  try {
    const rawDel = entry.client.getUser(0).getUserAccount()?.delegate;
    if (rawDel && !rawDel.equals(PublicKey.default) && rawDel.equals(local.keypair.publicKey)) {
      return local.keypair;
    }
  } catch {
    return null;
  }
  return null;
}

async function canDelegatePayTx(connection, delegateKp) {
  if (!delegateKp) return false;
  const bal = await connection.getBalance(delegateKp.publicKey).catch(() => 0);
  return bal >= 500_000; // >= 0.0005 SOL
}

export async function getMainnetDelegateStatus({ rpcUrl, walletAddress }) {
  const entry = await getDriftClient({ rpcUrl, walletAddress });
  return computeDelegateStatusFromEntry(entry, walletAddress);
}

export async function fetchDriftAccountSnapshot({ rpcUrl, walletAddress, activeMarketIndex = 0 }) {
  const entry = await getDriftClient({ rpcUrl, walletAddress, activeMarketIndex });
  const { client, connection, ownerPubkey, programId } = entry;

  const builderStatus = await resolveBuilderStatus(client, connection, ownerPubkey, programId);

  if (entry.skipLoadUsers || !client.hasUser(0)) {
    const delegateStatus = await computeDelegateStatusFromEntry(entry, walletAddress);
    return {
      userExists: false,
      collateral: { USDC: 0, SOL: 0, jitoSOL: 0 },
      margin: {
        equity: 0,
        availableBalance: 0,
        initialMarginRequirement: 0,
        maintenanceMarginRequirement: 0,
        unrealizedPnl: 0,
        leverage: 0,
        marginRatio: 1
      },
      positions: [],
      openOrders: [],
      builderStatus,
      delegateStatus
    };
  }

  const user = client.getUser(0);
  await user.fetchAccounts().catch(() => {});
  const delegateStatus = await computeDelegateStatusFromEntry(entry, walletAddress);

  const heldIndexes = [
    ...(user.getActivePerpPositions() || []).map((p) => Number(p.marketIndex)),
    ...(user.getOpenOrders() || [])
      .filter((o) => isVariant(o.marketType, 'perp'))
      .map((o) => Number(o.marketIndex)),
    ...(Number.isInteger(Number(activeMarketIndex)) && Number(activeMarketIndex) >= 0 ? [Number(activeMarketIndex)] : [])
  ];
  await ensurePerpMarketsSubscribed(entry, heldIndexes);

  const usdcAmt = convertToNumber(user.getTokenAmount(0), SPOT_PRECISION_MAP[0]);
  const solAmt = convertToNumber(user.getTokenAmount(1), SPOT_PRECISION_MAP[1]);
  const jitoAmt = convertToNumber(user.getTokenAmount(6), SPOT_PRECISION_MAP[6]);

  const equity = convertToNumber(user.getTotalCollateral('Initial'), QUOTE_PRECISION);
  const availableBalance = convertToNumber(user.getFreeCollateral('Initial'), QUOTE_PRECISION);
  const initialMarginRequirement = convertToNumber(user.getInitialMarginRequirement(), QUOTE_PRECISION);
  const maintenanceMarginRequirement = convertToNumber(user.getMaintenanceMarginRequirement(), QUOTE_PRECISION);
  const unrealizedPnl = convertToNumber(user.getUnrealizedPNL(true), QUOTE_PRECISION);
  const rawLev = convertToNumber(user.getLeverage(true), new BN(10_000));
  const marginRatio = equity > 0 ? Math.max(0, (equity - maintenanceMarginRequirement) / equity) : 1;

  const activePositions = user.getActivePerpPositions() || [];
  const positions = [];
  for (const pos of activePositions) {
    const market = getDriftMarketByIndex(pos.marketIndex);
    if (!market) continue;
    const scale = Number(market.driftBaseScale || 1);
    const signedBase = convertToNumber(pos.baseAssetAmount, BASE_PRECISION);
    if (!Number.isFinite(signedBase) || Math.abs(signedBase) < 1e-9) continue;

    const side = signedBase >= 0 ? 'LONG' : 'SHORT';
    const absDriftBase = Math.abs(signedBase);
    const quoteEntry = Math.abs(convertToNumber(pos.quoteEntryAmount, QUOTE_PRECISION));
    const entryDriftPx = absDriftBase > 0 ? quoteEntry / absDriftBase : 0;

    let markDriftPx = entryDriftPx;
    try {
      const oracleData = user.getOracleDataForPerpMarket(pos.marketIndex);
      if (oracleData?.price) {
        markDriftPx = convertToNumber(oracleData.price, PRICE_PRECISION);
      }
    } catch {
      // keep entry fallback
    }

    let liqDriftPx = 0;
    try {
      const liqBn = user.liquidationPrice(pos.marketIndex);
      if (liqBn && liqBn.gt(new BN(0))) {
        liqDriftPx = convertToNumber(liqBn, PRICE_PRECISION);
      }
    } catch {
      liqDriftPx = 0;
    }

    let posPnl = 0;
    try {
      posPnl = convertToNumber(user.getUnrealizedPNL(true, pos.marketIndex), QUOTE_PRECISION);
    } catch {
      posPnl = side === 'LONG'
        ? (markDriftPx - entryDriftPx) * absDriftBase
        : (entryDriftPx - markDriftPx) * absDriftBase;
    }

    const displaySize = absDriftBase * scale;
    const entryPrice = entryDriftPx / scale;
    const markPrice = markDriftPx / scale;
    const liqPrice = liqDriftPx > 0 ? liqDriftPx / scale : 0;
    const notionalUsd = absDriftBase * markDriftPx;
    const imrRatio = (market.imrBps || 500) / 10_000;
    const marginUsd = notionalUsd * imrRatio;

    positions.push({
      id: `drift-${pos.marketIndex}-${side.toLowerCase()}`,
      marketId: market.id,
      pair: market.pair,
      driftMarketIndex: pos.marketIndex,
      side,
      size: displaySize,
      entryPrice,
      markPrice,
      liqPrice,
      leverage: marginUsd > 0 ? Number((notionalUsd / marginUsd).toFixed(2)) : market.maxLeverage,
      notionalUsd,
      marginUsd,
      unrealizedPnl: posPnl,
      roe: marginUsd > 0 ? (posPnl / marginUsd) * 100 : 0,
      openedAt: Date.now()
    });
  }

  const rawOrders = user.getOpenOrders() || [];
  const openOrders = [];
  for (const ord of rawOrders) {
    if (!isVariant(ord.marketType, 'perp')) continue;
    const market = getDriftMarketByIndex(ord.marketIndex);
    if (!market) continue;
    const scale = Number(market.driftBaseScale || 1);
    const remainingDrift = Math.max(
      0,
      convertToNumber(ord.baseAssetAmount.sub(ord.baseAssetAmountFilled), BASE_PRECISION)
    );
    const totalDrift = convertToNumber(ord.baseAssetAmount, BASE_PRECISION);
    const displaySize = (remainingDrift || totalDrift) * scale;
    const rawPx = convertToNumber(ord.price, PRICE_PRECISION);
    const rawTrigger = convertToNumber(ord.triggerPrice, PRICE_PRECISION);
    const typeKey = getEnumKey(ord.orderType).toUpperCase() || 'LIMIT';
    const condKey = getEnumKey(ord.triggerCondition).toUpperCase();
    let labelType = typeKey === 'TRIGGERMARKET' ? 'TRIGGER' : typeKey;
    if (typeKey === 'TRIGGERMARKET' || typeKey === 'TRIGGERLIMIT') {
      const isLongClose = isVariant(ord.direction, 'short');
      if (isLongClose) {
        labelType = condKey === 'ABOVE' ? 'TP' : 'SL';
      } else {
        labelType = condKey === 'BELOW' ? 'TP' : 'SL';
      }
    }

    openOrders.push({
      id: String(ord.orderId),
      orderId: Number(ord.orderId),
      marketId: market.id,
      pair: market.pair,
      driftMarketIndex: ord.marketIndex,
      side: isVariant(ord.direction, 'long') ? 'LONG' : 'SHORT',
      type: labelType,
      rawOrderType: typeKey,
      size: displaySize,
      price: rawPx > 0 ? rawPx / scale : 0,
      triggerPrice: rawTrigger > 0 ? rawTrigger / scale : 0,
      reduceOnly: Boolean(ord.reduceOnly),
      postOnly: Boolean(ord.postOnly),
      status: 'OPEN',
      createdAt: Number(ord.slot || 0)
    });
  }

  return {
    userExists: true,
    collateral: {
      USDC: Math.max(0, Number(usdcAmt.toFixed(6))),
      SOL: Math.max(0, Number(solAmt.toFixed(6))),
      jitoSOL: Math.max(0, Number(jitoAmt.toFixed(6)))
    },
    margin: {
      equity: Math.max(0, equity),
      availableBalance: Math.max(0, availableBalance),
      initialMarginRequirement: Math.max(0, initialMarginRequirement),
      maintenanceMarginRequirement: Math.max(0, maintenanceMarginRequirement),
      unrealizedPnl,
      leverage: Math.max(0, Number(rawLev.toFixed(2))),
      marginRatio
    },
    positions,
    openOrders,
    builderStatus,
    delegateStatus
  };
}

async function sendInstructionsWithDelegate({
  entry,
  instructions,
  delegateKp,
  transport,
  priorityMicroLamports
}) {
  const { client, connection } = entry;
  const txParams = resolveTxParams(client, priorityMicroLamports);
  const computeIxs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: txParams.computeUnits }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: txParams.computeUnitsPrice })
  ];
  const lookupTables = await client.fetchAllLookupTableAccounts().catch(() => []);
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const messageV0 = new TransactionMessage({
    payerKey: delegateKp.publicKey,
    recentBlockhash: blockhash,
    instructions: [...computeIxs, ...instructions]
  }).compileToV0Message(lookupTables);
  const tx = new VersionedTransaction(messageV0);
  tx.sign([delegateKp]);

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const signature = await transport.sendSignedTransaction(bytesToBase64(tx.serialize()));
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const isMainnet = transport?.cluster === 'mainnet-beta' || entry.rpcUrl?.includes('mainnet');
  return {
    signature,
    lane: '1-Click Delegate',
    mode: 'Confirmed Mainnet Tx (1-Click)',
    latencyMs: Math.max(1, Math.round(t1 - t0)),
    explorerUrl: `https://solscan.io/tx/${signature}${isMainnet ? '' : '?cluster=devnet'}`,
    delegated: true
  };
}

export async function driftEnableDelegate({
  rpcUrl,
  wallet,
  transport,
  fundSol = 0.01,
  priorityMicroLamports
}) {
  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true
  });
  const { client, ownerPubkey } = entry;
  if (entry.skipLoadUsers || !client.hasUser(0)) {
    throw new Error('Deposit collateral first to initialize your Cross-Margin account.');
  }

  const delegateKp = Keypair.generate();
  const ixs = [
    await client.getUpdateUserDelegateIx(delegateKp.publicKey, { subAccountId: 0 })
  ];
  const cleanFundSol = Math.max(0, Number(fundSol || 0));
  if (cleanFundSol > 0) {
    ixs.push(
      SystemProgram.transfer({
        fromPubkey: ownerPubkey,
        toPubkey: delegateKp.publicKey,
        lamports: Math.round(cleanFundSol * 1e9)
      })
    );
  }

  const sent = await signAndSendInstructions({
    entry,
    instructions: ixs,
    wallet,
    transport,
    priorityMicroLamports
  });
  await transport.confirmSignature(sent.signature).catch(() => {});
  saveStoredDelegate(wallet.address, delegateKp);
  await entry.accountLoader.load().catch(() => {});
  return {
    ...sent,
    delegatePubkey: delegateKp.publicKey.toBase58(),
    solBalance: cleanFundSol
  };
}

export async function driftRevokeDelegate({
  rpcUrl,
  wallet,
  transport,
  priorityMicroLamports
}) {
  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true
  });
  const { client, connection, ownerPubkey } = entry;
  if (entry.skipLoadUsers || !client.hasUser(0)) {
    clearStoredDelegate(wallet.address);
    throw new Error('No initialized Cross-Margin account found.');
  }

  let reclaimedSol = 0;
  const local = loadStoredDelegate(wallet.address);
  if (local) {
    try {
      const lamports = await connection.getBalance(local.keypair.publicKey).catch(() => 0);
      if (lamports > 10_000) {
        const reclaimLamports = lamports - 5_000;
        const { blockhash } = await connection.getLatestBlockhash('confirmed');
        const msg = new TransactionMessage({
          payerKey: local.keypair.publicKey,
          recentBlockhash: blockhash,
          instructions: [
            SystemProgram.transfer({
              fromPubkey: local.keypair.publicKey,
              toPubkey: ownerPubkey,
              lamports: reclaimLamports
            })
          ]
        }).compileToV0Message();
        const sweepTx = new VersionedTransaction(msg);
        sweepTx.sign([local.keypair]);
        const sweepSig = await transport.sendSignedTransaction(bytesToBase64(sweepTx.serialize())).catch(() => null);
        if (sweepSig) {
          await transport.confirmSignature(sweepSig).catch(() => {});
          reclaimedSol = reclaimLamports / 1e9;
        }
      }
    } catch {
      // Keep on-chain revoke unblocked even if SOL sweep fails
    }
  }

  const revokeIx = await client.getUpdateUserDelegateIx(PublicKey.default, { subAccountId: 0 });
  const sent = await signAndSendInstructions({
    entry,
    instructions: [revokeIx],
    wallet,
    transport,
    priorityMicroLamports
  });
  await transport.confirmSignature(sent.signature).catch(() => {});
  clearStoredDelegate(wallet.address);
  await entry.accountLoader.load().catch(() => {});
  return { ...sent, reclaimedSol };
}

async function signAndSendInstructions({
  entry,
  instructions,
  wallet,
  transport,
  priorityMicroLamports
}) {
  const { client } = entry;
  const txParams = resolveTxParams(client, priorityMicroLamports);
  const tx = await client.buildTransaction(instructions, txParams, 0);
  const serializedTxBase64 = serializeUnsignedTxBase64(tx);
  return signAndSendSerializedBase64WithWallet({
    wallet,
    transport,
    serializedTxBase64
  });
}

export async function driftDepositCollateral({
  rpcUrl,
  wallet,
  transport,
  asset = 'USDC',
  amount,
  autoApproveBuilder = true,
  priorityMicroLamports
}) {
  const spotMeta = DRIFT_SPOT_MARKETS[asset];
  if (!spotMeta) {
    throw new Error(`Unsupported collateral asset: ${asset}`);
  }
  const precision = SPOT_PRECISION_MAP[spotMeta.index];
  const amountBn = floatToBn(amount, precision);
  if (amountBn.lte(new BN(0))) {
    throw new Error('Deposit amount must be greater than zero.');
  }

  const entry = await getDriftClient({ rpcUrl, walletAddress: wallet.address });
  const { client, connection, ownerPubkey } = entry;
  const builderCfg = resolveBuilderConfig();
  const txParams = resolveTxParams(client, priorityMicroLamports);

  const userTokenAccount = await client.getAssociatedTokenAccount(spotMeta.index, true);
  let ixs = [];

  if (entry.skipLoadUsers || !client.hasUser(0)) {
    const initAndDeposit = await client.createInitializeUserAccountAndDepositCollateralIxs(
      amountBn,
      userTokenAccount,
      spotMeta.index,
      0,
      'Katz'
    );
    ixs.push(...initAndDeposit.ixs);
  } else {
    const depositIxs = await client.getDepositTxnIx(amountBn, spotMeta.index, userTokenAccount, 0);
    ixs.push(...depositIxs);
  }

  let includedBuilderApproval = false;
  if (autoApproveBuilder && builderCfg.configured) {
    try {
      const builderIxs = await buildEscrowAndApproveIxs(client, connection, ownerPubkey, builderCfg);
      if (builderIxs.length > 0) {
        const testIxs = [...ixs, ...builderIxs];
        // Verify atomic tx compiles within size budget before committing to it
        await client.buildTransaction(testIxs, txParams, 0);
        ixs = testIxs;
        includedBuilderApproval = true;
      }
    } catch {
      // Keep deposit unblocked even if atomic escrow setup exceeds single-tx size
      includedBuilderApproval = false;
    }
  }

  const sent = await signAndSendInstructions({
    entry,
    instructions: ixs,
    wallet,
    transport,
    priorityMicroLamports
  });
  await transport.confirmSignature(sent.signature).catch(() => {});
  await resetDriftClient();
  return { ...sent, includedBuilderApproval };
}

export async function driftWithdrawCollateral({
  rpcUrl,
  wallet,
  transport,
  asset = 'USDC',
  amount,
  reduceOnly = false,
  priorityMicroLamports
}) {
  const spotMeta = DRIFT_SPOT_MARKETS[asset];
  if (!spotMeta) {
    throw new Error(`Unsupported collateral asset: ${asset}`);
  }
  const precision = SPOT_PRECISION_MAP[spotMeta.index];
  const amountBn = floatToBn(amount, precision);
  if (amountBn.lte(new BN(0))) {
    throw new Error('Withdraw amount must be greater than zero.');
  }

  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true
  });
  const { client } = entry;
  if (entry.skipLoadUsers || !client.hasUser(0)) {
    throw new Error('Initialize and fund your Cross-Margin account before withdrawing.');
  }

  const userTokenAccount = await client.getAssociatedTokenAccount(spotMeta.index, true);
  const ixs = await client.getWithdrawalIxs(amountBn, spotMeta.index, userTokenAccount, reduceOnly, 0);
  const sent = await signAndSendInstructions({
    entry,
    instructions: ixs,
    wallet,
    transport,
    priorityMicroLamports
  });
  await transport.confirmSignature(sent.signature).catch(() => {});
  await entry.accountLoader.load().catch(() => {});
  return sent;
}

export async function driftApproveBuilder({
  rpcUrl,
  wallet,
  transport,
  priorityMicroLamports
}) {
  const builderCfg = resolveBuilderConfig();
  if (!builderCfg.configured || !builderCfg.pubkey) {
    throw new Error('Builder fee configuration is not set on this deployment.');
  }
  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true
  });
  const { client, connection, ownerPubkey } = entry;
  if (entry.skipLoadUsers || !client.hasUser(0)) {
    throw new Error('Deposit collateral to initialize your Cross-Margin account first.');
  }

  const ixs = [];
  const signedMsgReady = await client.isSignedMsgUserOrdersAccountInitialized(ownerPubkey).catch(() => true);
  if (!signedMsgReady) {
    const [, initSignedIx] = await client.getInitializeSignedMsgUserOrdersAccountIx(ownerPubkey, 8);
    ixs.push(initSignedIx);
  }
  const builderIxs = await buildEscrowAndApproveIxs(client, connection, ownerPubkey, builderCfg);
  ixs.push(...builderIxs);

  if (ixs.length === 0) {
    return { signature: '', mode: 'Already Enabled', latencyMs: 1, alreadyApproved: true };
  }

  const sent = await signAndSendInstructions({
    entry,
    instructions: ixs,
    wallet,
    transport,
    priorityMicroLamports
  });
  await transport.confirmSignature(sent.signature).catch(() => {});
  await entry.accountLoader.load().catch(() => {});
  return sent;
}

function buildTriggerOrderParams({
  marketIndex,
  closeDirection,
  baseAssetAmount,
  triggerPrice,
  isTakeProfit
}) {
  const closingLong = isVariant(closeDirection, 'short');
  const triggerCondition = isTakeProfit
    ? (closingLong ? OrderTriggerCondition.ABOVE : OrderTriggerCondition.BELOW)
    : (closingLong ? OrderTriggerCondition.BELOW : OrderTriggerCondition.ABOVE);
  return getTriggerMarketOrderParams({
    marketType: MarketType.PERP,
    marketIndex,
    direction: closeDirection,
    baseAssetAmount,
    triggerPrice,
    triggerCondition,
    reduceOnly: true
  });
}

export async function driftPlacePerpOrder({
  rpcUrl,
  wallet,
  transport,
  market,
  side,
  orderType = 'MARKET',
  sizeBase,
  limitPrice = null,
  reduceOnly = false,
  tif = 'GTC',
  takeProfit = null,
  stopLoss = null,
  markPrice = 0,
  priorityMicroLamports,
  useDelegate = true,
  referrer = ''
}) {
  if (!market || typeof market.driftMarketIndex !== 'number' || market.driftMarketIndex < 0) {
    throw new Error(`${market?.pair || 'Selected market'} is only available in Devnet mode.`);
  }

  const scale = Number(market.driftBaseScale || 1);
  const driftBase = Number(sizeBase) / scale;
  const baseAssetAmount = floatToBn(driftBase, BASE_PRECISION);
  if (baseAssetAmount.lte(new BN(0))) {
    throw new Error('Order size is too small for minimum step precision.');
  }

  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true,
    activeMarketIndex: market.driftMarketIndex
  });
  const { client, connection, ownerPubkey, programId } = entry;
  if (entry.skipLoadUsers || !client.hasUser(0)) {
    throw new Error('Deposit collateral first to initialize your Cross-Margin account.');
  }
  await ensurePerpMarketsSubscribed(entry, [market.driftMarketIndex]);
  const delegateKp = useDelegate ? resolveActiveDelegateKeypair(entry, wallet.address) : null;
  const cleanReferrer = String(referrer || '').trim();

  const isLong = String(side || '').toUpperCase() === 'LONG';
  const direction = isLong ? PositionDirection.LONG : PositionDirection.SHORT;
  const closeDirection = isLong ? PositionDirection.SHORT : PositionDirection.LONG;
  const refDriftPrice = Number(limitPrice || markPrice || market.initialPrice || 1) * scale;
  const slippage = isLong ? 1.015 : 0.985;
  const guardPriceBn = floatToBn(refDriftPrice * slippage, PRICE_PRECISION);
  const limitPriceBn = floatToBn(Number(limitPrice || markPrice) * scale, PRICE_PRECISION);

  const normType = String(orderType || 'MARKET').toUpperCase();
  const normTif = String(tif || 'GTC').toUpperCase();
  const isPostOnly = normType === 'LIMIT' && normTif === 'ALO';
  const isIoc = normTif === 'IOC';

  let primaryParams;
  if (normType === 'LIMIT' && limitPriceBn.gt(new BN(0))) {
    primaryParams = getLimitOrderParams({
      marketType: MarketType.PERP,
      marketIndex: market.driftMarketIndex,
      direction,
      baseAssetAmount,
      price: limitPriceBn,
      reduceOnly: Boolean(reduceOnly),
      postOnly: isPostOnly ? PostOnlyParams.MUST_POST_ONLY : PostOnlyParams.NONE,
      bitFlags: isIoc ? OrderParamsBitFlag.ImmediateOrCancel : 0
    });
  } else {
    const startMult = isLong ? 0.999 : 1.001;
    const endMult = isLong ? 1.015 : 0.985;
    primaryParams = getMarketOrderParams({
      marketType: MarketType.PERP,
      marketIndex: market.driftMarketIndex,
      direction,
      baseAssetAmount,
      price: guardPriceBn,
      reduceOnly: Boolean(reduceOnly),
      bitFlags: isIoc ? OrderParamsBitFlag.ImmediateOrCancel : 0,
      auctionDuration: 20,
      auctionStartPrice: floatToBn(refDriftPrice * startMult, PRICE_PRECISION),
      auctionEndPrice: floatToBn(refDriftPrice * endMult, PRICE_PRECISION)
    });
  }

  const tpNum = Number(takeProfit || 0);
  const slNum = Number(stopLoss || 0);
  const tpPriceBn = tpNum > 0 ? floatToBn(tpNum * scale, PRICE_PRECISION) : null;
  const slPriceBn = slNum > 0 ? floatToBn(slNum * scale, PRICE_PRECISION) : null;

  // Path A: Gasless Swift message order (zero wallet popup when 1-Click Delegate is active)
  const builderStatus = await resolveBuilderStatus(client, connection, ownerPubkey, programId);
  const canTrySwift = !isPostOnly && builderStatus.signedMsgInitialized;
  if (canTrySwift) {
    try {
      const slot = await connection.getSlot('confirmed');
      const uuid = generateSignedMsgUuid();
      const userAccountPubkey = await getUserAccountPublicKey(programId, ownerPubkey, 0);
      const isDelegatedSwift = Boolean(delegateKp);
      const orderParamsMessage = isDelegatedSwift
        ? {
            signedMsgOrderParams: primaryParams,
            slot: new BN(slot),
            uuid,
            takerPubkey: userAccountPubkey,
            takeProfitOrderParams: tpPriceBn
              ? { triggerPrice: tpPriceBn, baseAssetAmount }
              : null,
            stopLossOrderParams: slPriceBn
              ? { triggerPrice: slPriceBn, baseAssetAmount }
              : null,
            maxMarginRatio: null,
            builderIdx: builderStatus.builderApproved ? builderStatus.builderIdx : null,
            builderFeeTenthBps: builderStatus.builderApproved ? builderStatus.feeTenthBps : null,
            isolatedPositionDeposit: null
          }
        : {
            signedMsgOrderParams: primaryParams,
            subAccountId: 0,
            slot: new BN(slot),
            uuid,
            takeProfitOrderParams: tpPriceBn
              ? { triggerPrice: tpPriceBn, baseAssetAmount }
              : null,
            stopLossOrderParams: slPriceBn
              ? { triggerPrice: slPriceBn, baseAssetAmount }
              : null,
            maxMarginRatio: null,
            builderIdx: builderStatus.builderApproved ? builderStatus.builderIdx : null,
            builderFeeTenthBps: builderStatus.builderApproved ? builderStatus.feeTenthBps : null,
            isolatedPositionDeposit: null
          };

      const borshBuf = client.encodeSignedMsgOrderParamsMessage(orderParamsMessage, isDelegatedSwift);
      const hexStr = hexEncode(borshBuf);
      const utf8Bytes = new TextEncoder().encode(hexStr);
      const sigBytes = isDelegatedSwift
        ? signDetachedEd25519(utf8Bytes, delegateKp.secretKey)
        : await signUtf8MessageWithWallet(wallet, utf8Bytes);

      if (sigBytes) {
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const res = await postSwiftOrderPayload({
          market_type: 'perp',
          market_index: market.driftMarketIndex,
          message: hexStr,
          signature: bytesToBase64(sigBytes),
          taker_authority: wallet.address,
          ...(isDelegatedSwift ? { signing_authority: delegateKp.publicKey.toBase58() } : {}),
          ...(cleanReferrer && cleanReferrer !== wallet.address ? { referrer: cleanReferrer } : {})
        });

        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
          await entry.accountLoader.load().catch(() => {});
          return {
            signature: json?.orderId || json?.order_uuid || json?.uuid || `swift-${hexEncode(uuid).slice(0, 16)}`,
            lane: isDelegatedSwift ? '1-Click Gasless' : 'Gasless Matcher',
            latencyMs: Math.max(1, Math.round(t1 - t0)),
            explorerUrl: null,
            mode: isDelegatedSwift ? 'Gasless Mainnet Order (1-Click)' : 'Gasless Mainnet Order',
            swift: true,
            delegated: isDelegatedSwift,
            builderFeeTenthBps: builderStatus.builderApproved ? builderStatus.feeTenthBps : 0
          };
        }
      }
    } catch (swiftErr) {
      if (isWalletRejectionError(swiftErr)) {
        throw swiftErr;
      }
      // Gracefully fall back to Path B (atomic on-chain placeOrders)
    }
  }

  // Path B: Direct on-chain atomic placeOrders transaction
  const orderParamsList = [primaryParams];
  if (tpPriceBn && !reduceOnly) {
    orderParamsList.push(
      buildTriggerOrderParams({
        marketIndex: market.driftMarketIndex,
        closeDirection,
        baseAssetAmount,
        triggerPrice: tpPriceBn,
        isTakeProfit: true
      })
    );
  }
  if (slPriceBn && !reduceOnly) {
    orderParamsList.push(
      buildTriggerOrderParams({
        marketIndex: market.driftMarketIndex,
        closeDirection,
        baseAssetAmount,
        triggerPrice: slPriceBn,
        isTakeProfit: false
      })
    );
  }

  const delegateFunded = delegateKp ? await canDelegatePayTx(connection, delegateKp) : false;
  const placeIx = delegateFunded
    ? await client.getPlaceOrdersIx(orderParamsList, 0, { authority: delegateKp.publicKey })
    : await client.getPlaceOrdersIx(orderParamsList, 0);
  const sent = delegateFunded
    ? await sendInstructionsWithDelegate({
        entry,
        instructions: [placeIx],
        delegateKp,
        transport,
        priorityMicroLamports
      })
    : await signAndSendInstructions({
        entry,
        instructions: [placeIx],
        wallet,
        transport,
        priorityMicroLamports
      });
  await transport.confirmSignature(sent.signature).catch(() => {});
  await entry.accountLoader.load().catch(() => {});
  return { ...sent, swift: false, builderFeeTenthBps: 0 };
}

export async function driftCancelOrder({
  rpcUrl,
  wallet,
  transport,
  orderId,
  priorityMicroLamports,
  useDelegate = true
}) {
  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true
  });
  const delegateKp = useDelegate ? resolveActiveDelegateKeypair(entry, wallet.address) : null;
  const delegateFunded = delegateKp ? await canDelegatePayTx(entry.connection, delegateKp) : false;
  let ix;
  if (delegateFunded) {
    const prevWallet = entry.client.wallet;
    entry.client.wallet = createReadOnlyAdapter(delegateKp.publicKey.toBase58());
    try {
      ix = await entry.client.getCancelOrderIx(Number(orderId), 0);
    } finally {
      entry.client.wallet = prevWallet;
    }
  } else {
    ix = await entry.client.getCancelOrderIx(Number(orderId), 0);
  }
  const sent = delegateFunded
    ? await sendInstructionsWithDelegate({
        entry,
        instructions: [ix],
        delegateKp,
        transport,
        priorityMicroLamports
      })
    : await signAndSendInstructions({
        entry,
        instructions: [ix],
        wallet,
        transport,
        priorityMicroLamports
      });
  await transport.confirmSignature(sent.signature).catch(() => {});
  await entry.accountLoader.load().catch(() => {});
  return sent;
}

export async function driftCancelAllOrders({
  rpcUrl,
  wallet,
  transport,
  marketIndex = null,
  priorityMicroLamports,
  useDelegate = true
}) {
  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true,
    ...(marketIndex !== null && marketIndex !== undefined ? { activeMarketIndex: Number(marketIndex) } : {})
  });
  const delegateKp = useDelegate ? resolveActiveDelegateKeypair(entry, wallet.address) : null;
  const delegateFunded = delegateKp ? await canDelegatePayTx(entry.connection, delegateKp) : false;
  const mType = marketIndex !== null && marketIndex !== undefined ? MarketType.PERP : null;
  const mIdx = marketIndex !== null && marketIndex !== undefined ? Number(marketIndex) : null;
  let ix;
  if (delegateFunded) {
    const prevWallet = entry.client.wallet;
    entry.client.wallet = createReadOnlyAdapter(delegateKp.publicKey.toBase58());
    try {
      ix = await entry.client.getCancelOrdersIx(mType, mIdx, null, 0);
    } finally {
      entry.client.wallet = prevWallet;
    }
  } else {
    ix = await entry.client.getCancelOrdersIx(mType, mIdx, null, 0);
  }
  const sent = delegateFunded
    ? await sendInstructionsWithDelegate({
        entry,
        instructions: [ix],
        delegateKp,
        transport,
        priorityMicroLamports
      })
    : await signAndSendInstructions({
        entry,
        instructions: [ix],
        wallet,
        transport,
        priorityMicroLamports
      });
  await transport.confirmSignature(sent.signature).catch(() => {});
  await entry.accountLoader.load().catch(() => {});
  return sent;
}

export async function driftClosePosition({
  rpcUrl,
  wallet,
  transport,
  market,
  position,
  closeRatio = 1,
  markPrice = 0,
  priorityMicroLamports,
  useDelegate = true,
  referrer = ''
}) {
  const ratio = Math.min(1, Math.max(0.05, Number(closeRatio || 1)));
  const closeSize = Number(position.size) * ratio;
  const closeSide = position.side === 'LONG' ? 'SHORT' : 'LONG';
  return driftPlacePerpOrder({
    rpcUrl,
    wallet,
    transport,
    market,
    side: closeSide,
    orderType: 'MARKET',
    sizeBase: closeSize,
    limitPrice: null,
    reduceOnly: true,
    tif: 'IOC',
    markPrice: markPrice || position.markPrice,
    priorityMicroLamports,
    useDelegate,
    referrer
  });
}

export async function driftUpdatePositionTpsl({
  rpcUrl,
  wallet,
  transport,
  market,
  position,
  takeProfit = null,
  stopLoss = null,
  priorityMicroLamports,
  useDelegate = true
}) {
  if (!market || typeof market.driftMarketIndex !== 'number') {
    throw new Error('Market does not support on-chain TP/SL updates.');
  }
  const scale = Number(market.driftBaseScale || 1);
  const baseAssetAmount = floatToBn(Number(position.size) / scale, BASE_PRECISION);
  if (baseAssetAmount.lte(new BN(0))) {
    throw new Error('Position size is too small to attach TP/SL triggers.');
  }

  const tpNum = Number(takeProfit || 0);
  const slNum = Number(stopLoss || 0);
  if (tpNum <= 0 && slNum <= 0) {
    throw new Error('Enter at least a Take Profit or Stop Loss trigger price.');
  }

  const closeDirection = position.side === 'LONG' ? PositionDirection.SHORT : PositionDirection.LONG;
  const triggerOrders = [];
  if (tpNum > 0) {
    triggerOrders.push(
      buildTriggerOrderParams({
        marketIndex: market.driftMarketIndex,
        closeDirection,
        baseAssetAmount,
        triggerPrice: floatToBn(tpNum * scale, PRICE_PRECISION),
        isTakeProfit: true
      })
    );
  }
  if (slNum > 0) {
    triggerOrders.push(
      buildTriggerOrderParams({
        marketIndex: market.driftMarketIndex,
        closeDirection,
        baseAssetAmount,
        triggerPrice: floatToBn(slNum * scale, PRICE_PRECISION),
        isTakeProfit: false
      })
    );
  }

  const entry = await getDriftClient({
    rpcUrl,
    walletAddress: wallet.address,
    ensureUserSubscribed: true,
    activeMarketIndex: market.driftMarketIndex
  });
  await ensurePerpMarketsSubscribed(entry, [market.driftMarketIndex]);
  const delegateKp = useDelegate ? resolveActiveDelegateKeypair(entry, wallet.address) : null;
  const delegateFunded = delegateKp ? await canDelegatePayTx(entry.connection, delegateKp) : false;
  const placeIx = delegateFunded
    ? await entry.client.getPlaceOrdersIx(triggerOrders, 0, { authority: delegateKp.publicKey })
    : await entry.client.getPlaceOrdersIx(triggerOrders, 0);
  const sent = delegateFunded
    ? await sendInstructionsWithDelegate({
        entry,
        instructions: [placeIx],
        delegateKp,
        transport,
        priorityMicroLamports
      })
    : await signAndSendInstructions({
        entry,
        instructions: [placeIx],
        wallet,
        transport,
        priorityMicroLamports
      });
  await transport.confirmSignature(sent.signature).catch(() => {});
  await entry.accountLoader.load().catch(() => {});
  return sent;
}
