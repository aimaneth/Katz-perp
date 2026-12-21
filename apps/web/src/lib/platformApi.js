import { bytesToBase58, sortJsonKeysRecursive } from '@bitmae/sdk';
import { signOffchainMessageWithWallet } from './walletStandard';

const SIWS_STORAGE_KEY = 'bitmae_siws_sessions_v1';

async function parseJsonResponse(res, fallbackMsg) {
  const ct = res?.headers?.get?.('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(fallbackMsg || `Unexpected response (${res?.status || 'network'})`);
  }
  const json = await res.json();
  if (!res.ok || json?.ok === false) {
    const err = new Error(json?.error || fallbackMsg || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return json;
}

export function getStoredSiwsSession(walletAddress = '') {
  const clean = String(walletAddress || '').trim();
  if (!clean || typeof localStorage === 'undefined') return null;
  try {
    const map = JSON.parse(localStorage.getItem(SIWS_STORAGE_KEY) || '{}');
    const entry = map[clean];
    if (!entry?.token || !entry?.expiresAt || Number(entry.expiresAt) <= Date.now() + 30_000) {
      return null;
    }
    return { token: entry.token, expiresAt: Number(entry.expiresAt) };
  } catch {
    return null;
  }
}

export function setStoredSiwsSession(walletAddress, token, expiresAt) {
  const clean = String(walletAddress || '').trim();
  if (!clean || !token || typeof localStorage === 'undefined') return;
  try {
    const map = JSON.parse(localStorage.getItem(SIWS_STORAGE_KEY) || '{}');
    map[clean] = { token, expiresAt: Number(expiresAt || Date.now() + 7 * 86_400_000) };
    localStorage.setItem(SIWS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export function clearStoredSiwsSession(walletAddress = '') {
  const clean = String(walletAddress || '').trim();
  if (!clean || typeof localStorage === 'undefined') return;
  try {
    const map = JSON.parse(localStorage.getItem(SIWS_STORAGE_KEY) || '{}');
    delete map[clean];
    localStorage.setItem(SIWS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

let lastSignedTimestampMs = 0;

function nextSignedTimestampMs() {
  lastSignedTimestampMs = Math.max(Date.now(), lastSignedTimestampMs + 1);
  return lastSignedTimestampMs;
}

/**
 * Signs a canonical BITMAE_AUTH_V1 payload with the connected Solana wallet (0 SOL gas).
 */
export async function buildSignedPlatformRequest({ wallet, action, payload = {} }) {
  if (!wallet?.address) {
    throw new Error('Connect a Solana wallet first.');
  }
  const timestamp = nextSignedTimestampMs();
  const canonical = `BITMAE_AUTH_V1|${action}|${wallet.address}|${timestamp}|${JSON.stringify(
    sortJsonKeysRecursive(payload || {})
  )}`;
  const msgBytes = new TextEncoder().encode(canonical);

  let sigBytes;
  if (wallet.type === 'local-devnet' && wallet.signer?.keyPair?.privateKey) {
    const sigBuf = await crypto.subtle.sign('Ed25519', wallet.signer.keyPair.privateKey, msgBytes);
    sigBytes = new Uint8Array(sigBuf);
  } else {
    sigBytes = await signOffchainMessageWithWallet(wallet, msgBytes);
  }

  return {
    wallet: wallet.address,
    action,
    timestamp,
    signature: bytesToBase58(sigBytes),
    payload
  };
}

async function postWithSessionOrSignature({ url, wallet, action, payload = {}, fallbackMsg = 'Request failed' }) {
  const stored = getStoredSiwsSession(wallet?.address);
  if (stored?.token) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${stored.token}`
        },
        body: JSON.stringify({ wallet: wallet.address, payload })
      });
      return await parseJsonResponse(res, fallbackMsg);
    } catch (err) {
      if (err?.status === 401) {
        clearStoredSiwsSession(wallet?.address);
      } else {
        throw err;
      }
    }
  }
  const signedBody = await buildSignedPlatformRequest({ wallet, action, payload });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, fallbackMsg);
}

export async function fetchPublicPlatformConfig(walletAddress = '') {
  const qs = walletAddress ? `?wallet=${encodeURIComponent(walletAddress)}` : '';
  const res = await fetch(`/api/config/public${qs}`);
  return parseJsonResponse(res, 'Failed to load platform config');
}

export async function fetchLeaderboardData({ window = '7d', sort = 'points', wallet = '', limit = 50 } = {}) {
  const params = new URLSearchParams({ window, sort, limit: String(limit) });
  if (wallet) params.set('wallet', wallet);
  const res = await fetch(`/api/leaderboard?${params.toString()}`);
  return parseJsonResponse(res, 'Failed to load leaderboard');
}

export async function syncLeaderboardProfile({ walletAddress, handle = '' }) {
  const res = await fetch('/api/leaderboard/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ wallet: walletAddress, handle })
  });
  return parseJsonResponse(res, 'Failed to sync leaderboard stats');
}

export async function fetchReferralDashboardData(walletAddress) {
  const res = await fetch(`/api/referrals/me?wallet=${encodeURIComponent(walletAddress)}`);
  return parseJsonResponse(res, 'Failed to load referral stats');
}

export async function bindReferralSigned({ wallet, referrerWallet }) {
  return postWithSessionOrSignature({
    url: '/api/referrals/bind',
    wallet,
    action: 'bind_referral',
    payload: { referrerWallet },
    fallbackMsg: 'Failed to bind referral code'
  });
}

export async function fetchFeedPostsData({ market = '', parentId = '', wallet = '', sort = 'latest', verifiedOnly = false, limit = 30 } = {}) {
  const params = new URLSearchParams({ sort, limit: String(limit) });
  if (market) params.set('market', market);
  if (parentId) params.set('parentId', parentId);
  if (wallet) params.set('wallet', wallet);
  if (verifiedOnly) params.set('verifiedOnly', '1');
  const res = await fetch(`/api/feed?${params.toString()}`);
  return parseJsonResponse(res, 'Failed to load trade feed');
}

export async function createFeedPostSigned({ wallet, payload }) {
  return postWithSessionOrSignature({
    url: '/api/feed/post',
    wallet,
    action: 'create_post',
    payload,
    fallbackMsg: 'Failed to publish post'
  });
}

export async function toggleFeedLikeSigned({ wallet, postId }) {
  return postWithSessionOrSignature({
    url: '/api/feed/like',
    wallet,
    action: 'like_post',
    payload: { postId },
    fallbackMsg: 'Failed to update like'
  });
}

export async function deleteFeedPostSigned({ wallet, postId }) {
  return postWithSessionOrSignature({
    url: '/api/feed/delete',
    wallet,
    action: 'delete_post',
    payload: { postId },
    fallbackMsg: 'Failed to delete post'
  });
}

export async function fetchAdminOverviewData(walletAddress) {
  const res = await fetch(`/api/admin/overview?wallet=${encodeURIComponent(walletAddress)}`);
  return parseJsonResponse(res, 'Failed to load admin overview');
}

export async function fetchAdminFeeAtasData({ wallet, treasury = '', preset = 'core' }) {
  const qs = new URLSearchParams({
    wallet: String(wallet || '').trim(),
    preset: String(preset || 'core')
  });
  if (String(treasury || '').trim()) {
    qs.set('treasury', String(treasury).trim());
  }
  const res = await fetch(`/api/admin/fee-atas?${qs.toString()}`);
  return parseJsonResponse(res, 'Failed to inspect treasury fee ATAs');
}

export async function saveAdminConfigSigned({ wallet, payload }) {
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'admin_config',
    payload
  });
  const res = await fetch('/api/admin/config', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, 'Failed to save platform config');
}

export async function saveCompliancePolicySigned({ wallet, payload }) {
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'admin_compliance_policy',
    payload
  });
  const res = await fetch('/api/admin/compliance-policy', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, 'Failed to update compliance policy');
}

export async function adminUpdateAccountKycSigned({ wallet, payload }) {
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'admin_account_kyc',
    payload
  });
  const res = await fetch('/api/admin/account-kyc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, 'Failed to update account verification');
}

// Spot Trading APIs (with client SWR cache & in-flight deduplication)
const SPOT_CATALOG_CACHE_KEY = 'bitmae_spot_catalog_swr_v1';
let spotCatalogMem = { ts: 0, payload: null };
let spotCatalogInFlight = null;

export function getCachedSpotCatalog() {
  if (Array.isArray(spotCatalogMem.payload?.tokens) && spotCatalogMem.payload.tokens.length > 0) {
    return spotCatalogMem.payload.tokens;
  }
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SPOT_CATALOG_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.tokens) && Date.now() - Number(parsed.ts || 0) < 300_000) {
      return parsed.tokens;
    }
  } catch {}
  return [];
}

export async function fetchSpotCatalogData(query = '', { force = false } = {}) {
  const cleanQ = String(query || '').trim();
  if (cleanQ) {
    const res = await fetch(`/api/spot/tokens?q=${encodeURIComponent(cleanQ)}`);
    return parseJsonResponse(res, 'Failed to load spot tokens');
  }
  const now = Date.now();
  if (!force && spotCatalogMem.payload && now - spotCatalogMem.ts <= 10_000) {
    return spotCatalogMem.payload;
  }
  if (!force && spotCatalogInFlight) {
    return spotCatalogInFlight;
  }
  const req = fetch('/api/spot/tokens')
    .then((res) => parseJsonResponse(res, 'Failed to load spot tokens'))
    .then((json) => {
      if (Array.isArray(json?.tokens) && json.tokens.length > 0) {
        spotCatalogMem = { ts: Date.now(), payload: json };
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(
              SPOT_CATALOG_CACHE_KEY,
              JSON.stringify({ ts: Date.now(), tokens: json.tokens })
            );
          } catch {}
        }
      }
      return json;
    })
    .finally(() => {
      if (spotCatalogInFlight === req) spotCatalogInFlight = null;
    });
  spotCatalogInFlight = req;
  return req;
}

export async function fetchSpotTokensByMints(mints = []) {
  const list = Array.from(
    new Set(
      (Array.isArray(mints) ? mints : [])
        .map((m) => String(m || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 30);
  if (list.length === 0) return { ok: true, tokens: [], byMint: {} };
  const res = await fetch(`/api/spot/tokens?mints=${encodeURIComponent(list.join(','))}`);
  return parseJsonResponse(res, 'Failed to refresh spot token metadata');
}

const spotCandlesClientCache = new Map();
const spotCandlesInFlight = new Map();
const SPOT_CANDLES_CLIENT_TTL_MS = 30_000;

function makeSpotCandleCacheKey(mint, interval = '1h', limit = 120, before = 0) {
  return `${String(mint || '').trim()}:${interval}:${limit}:${Number(before || 0) || 0}`;
}

export function getCachedSpotCandles(mint, interval = '1h', limit = 120, before = 0) {
  const key = makeSpotCandleCacheKey(mint, interval, limit, before);
  const hit = spotCandlesClientCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > SPOT_CANDLES_CLIENT_TTL_MS) {
    spotCandlesClientCache.delete(key);
    return null;
  }
  return hit.data;
}

export function setCachedSpotCandles(mint, interval = '1h', limit = 120, data = null) {
  const cleanMint = String(mint || '').trim();
  if (!cleanMint || !Array.isArray(data?.candles) || data.candles.length === 0) return;
  const key = makeSpotCandleCacheKey(cleanMint, interval, limit, 0);
  if (spotCandlesClientCache.size >= 60) {
    const oldest = spotCandlesClientCache.keys().next().value;
    if (oldest) spotCandlesClientCache.delete(oldest);
  }
  spotCandlesClientCache.set(key, { ts: Date.now(), data });
}

const spotStocksDirCache = new Map();
const spotStocksDirInFlight = new Map();
const SPOT_STOCKS_DIR_TTL_MS = 60_000;

export function getCachedSpotStocksDirectory(region = 'ALL', tradableOnly = false) {
  const key = `${String(region || 'ALL').toUpperCase()}:${tradableOnly ? 1 : 0}`;
  const hit = spotStocksDirCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > SPOT_STOCKS_DIR_TTL_MS) {
    spotStocksDirCache.delete(key);
    return null;
  }
  return hit.data;
}

export async function fetchSpotStocksDirectory({ region = 'ALL', tradableOnly = false, force = false } = {}) {
  const normRegion = String(region || 'ALL').toUpperCase();
  const key = `${normRegion}:${tradableOnly ? 1 : 0}`;
  if (!force) {
    const cached = getCachedSpotStocksDirectory(normRegion, tradableOnly);
    if (cached) return cached;
    const inflight = spotStocksDirInFlight.get(key);
    if (inflight) return inflight;
  }
  const qs = new URLSearchParams({
    scope: 'stocks',
    region: normRegion,
    tradableOnly: tradableOnly ? '1' : '0'
  });
  const req = fetch(`/api/spot/tokens?${qs.toString()}`)
    .then((res) => parseJsonResponse(res, 'Failed to load tokenized stocks catalog'))
    .then((json) => {
      if (Array.isArray(json?.tokens)) {
        spotStocksDirCache.set(key, { ts: Date.now(), data: json });
      }
      return json;
    })
    .finally(() => {
      if (spotStocksDirInFlight.get(key) === req) spotStocksDirInFlight.delete(key);
    });
  spotStocksDirInFlight.set(key, req);
  return req;
}

export async function fetchSpotCandlesData(mint, interval = '1h', limit = 120, { force = false, before = 0, symbol = '', name = '', ticker = '' } = {}) {
  const cleanMint = String(mint || '').trim();
  const beforeSec = Number(before || 0) > 0 ? Math.floor(Number(before)) : 0;
  const cleanTicker = String(ticker || '').trim().slice(0, 16);
  const key = makeSpotCandleCacheKey(cleanMint, interval, limit, beforeSec);
  if (!force) {
    const cached = getCachedSpotCandles(cleanMint, interval, limit, beforeSec);
    if (cached) return cached;
    const inflight = spotCandlesInFlight.get(key);
    if (inflight) return inflight;
  }
  const qs = new URLSearchParams({ mint: cleanMint, interval, limit: String(limit) });
  if (beforeSec > 0) qs.set('before', String(beforeSec));
  if (symbol) qs.set('symbol', String(symbol).trim().slice(0, 24));
  if (name) qs.set('name', String(name).trim().slice(0, 80));
  if (cleanTicker) qs.set('ticker', cleanTicker);
  const req = fetch(`/api/spot/candles?${qs.toString()}`)
    .then((res) => parseJsonResponse(res, 'Failed to load spot candles'))
    .then((json) => {
      if (Array.isArray(json?.candles) && json.candles.length > 0) {
        if (spotCandlesClientCache.size >= 60) {
          const oldest = spotCandlesClientCache.keys().next().value;
          if (oldest) spotCandlesClientCache.delete(oldest);
        }
        spotCandlesClientCache.set(key, { ts: Date.now(), data: json });
      }
      return json;
    })
    .finally(() => {
      if (spotCandlesInFlight.get(key) === req) spotCandlesInFlight.delete(key);
    });
  spotCandlesInFlight.set(key, req);
  return req;
}

export async function fetchSpotBalancesData(walletAddress, cluster = 'mainnet-beta') {
  const qs = new URLSearchParams({ wallet: walletAddress, cluster });
  const res = await fetch(`/api/spot/balances?${qs.toString()}`);
  return parseJsonResponse(res, 'Failed to load spot balances');
}

export async function fetchSpotLimitOrdersData(walletAddress, status = 'active') {
  const qs = new URLSearchParams({ wallet: walletAddress, status });
  const res = await fetch(`/api/spot/limit/orders?${qs.toString()}`);
  return parseJsonResponse(res, 'Failed to load spot limit orders');
}

export async function createSpotLimitOrderTx(body) {
  const res = await fetch('/api/spot/limit/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return parseJsonResponse(res, 'Failed to build spot limit order');
}

export async function cancelSpotLimitOrderTx(body) {
  const res = await fetch('/api/spot/limit/cancel', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return parseJsonResponse(res, 'Failed to cancel spot limit order');
}

export async function fetchSpotDcaOrdersData(walletAddress, status = 'active') {
  const qs = new URLSearchParams({ wallet: walletAddress, status });
  const res = await fetch(`/api/spot/dca/orders?${qs.toString()}`);
  return parseJsonResponse(res, 'Failed to load recurring DCA plans');
}

export async function createSpotDcaTx(body) {
  const res = await fetch('/api/spot/dca/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return parseJsonResponse(res, 'Failed to create recurring DCA plan');
}

export async function cancelSpotDcaTx(body) {
  const res = await fetch('/api/spot/dca/cancel', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return parseJsonResponse(res, 'Failed to cancel recurring DCA plan');
}

export async function recordSpotSwapFillApi({
  wallet,
  txSignature,
  inputMint = '',
  outputMint = '',
  notionalUsd = 0,
  feeBps = 0
}) {
  const res = await fetch('/api/spot/record-fill', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      wallet,
      txSignature,
      inputMint,
      outputMint,
      notionalUsd,
      feeBps
    })
  });
  return parseJsonResponse(res, 'Failed to record swap fill');
}

export async function fetchSpotSwapsApi(wallet, limit = 100) {
  const res = await fetch(
    `/api/spot/swaps?wallet=${encodeURIComponent(wallet)}&limit=${encodeURIComponent(limit)}`
  );
  return parseJsonResponse(res, 'Failed to load spot swap history');
}

// Unified Account & CeDeFi Verification APIs
export async function fetchAccountProfileData(walletAddress) {
  const res = await fetch(`/api/account/me?wallet=${encodeURIComponent(walletAddress)}`);
  return parseJsonResponse(res, 'Failed to load account profile');
}

export async function loginSiwsSession(wallet) {
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'siws_login',
    payload: { domain: typeof window !== 'undefined' ? window.location.host : 'bitmae' }
  });
  const res = await fetch('/api/account/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  const data = await parseJsonResponse(res, 'Failed to create SIWS session');
  if (data.sessionToken) {
    setStoredSiwsSession(wallet.address, data.sessionToken, data.expiresAt);
  }
  return data;
}

export async function revokeSiwsSessionApi({ wallet, revokeAll = false }) {
  const stored = getStoredSiwsSession(wallet?.address);
  let body = { wallet: wallet?.address, revokeAll };
  const headers = { 'content-type': 'application/json' };
  if (stored?.token) {
    headers.authorization = `Bearer ${stored.token}`;
  } else {
    body = await buildSignedPlatformRequest({ wallet, action: 'siws_revoke', payload: { revokeAll } });
  }
  const res = await fetch('/api/account/session/revoke', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  clearStoredSiwsSession(wallet?.address);
  return parseJsonResponse(res, 'Failed to revoke session');
}

export async function updateAccountProfileApi({ wallet, handle, jurisdictionCountry }) {
  return postWithSessionOrSignature({
    url: '/api/account/profile',
    wallet,
    action: 'update_profile',
    payload: {
      ...(handle !== undefined ? { handle } : {}),
      ...(jurisdictionCountry !== undefined ? { jurisdictionCountry } : {})
    },
    fallbackMsg: 'Failed to update account profile'
  });
}

export async function signLinkWalletProof({ secondaryWalletObj, primaryWalletAddress }) {
  if (!secondaryWalletObj?.address) {
    throw new Error('Secondary wallet connection is required.');
  }
  if (!primaryWalletAddress) {
    throw new Error('Primary wallet address is required.');
  }
  const signed = await buildSignedPlatformRequest({
    wallet: secondaryWalletObj,
    action: 'link_wallet',
    payload: { primaryWallet: primaryWalletAddress }
  });
  return {
    secondaryWallet: secondaryWalletObj.address,
    secondaryTimestamp: signed.timestamp,
    secondarySignature: signed.signature
  };
}

export async function linkSecondaryWalletApi({ wallet, secondaryWallet, secondaryTimestamp, secondarySignature, label, custodyType }) {
  return postWithSessionOrSignature({
    url: '/api/account/wallets/link',
    wallet,
    action: 'link_wallet_primary',
    payload: { secondaryWallet, secondaryTimestamp, secondarySignature, label, custodyType },
    fallbackMsg: 'Failed to link secondary wallet'
  });
}

// ---------------------------------------------------------------------------
// Waitlist, Priority Referrals & Invite-Code Access API
// ---------------------------------------------------------------------------

const ACCESS_PASS_STORAGE_KEY = 'bitmae_access_pass_v1';

export function getStoredAccessPass() {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACCESS_PASS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setStoredAccessPass(pass) {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!pass?.token) return;
    localStorage.setItem(
      ACCESS_PASS_STORAGE_KEY,
      JSON.stringify({
        token: String(pass.token),
        code: String(pass.code || ''),
        tierLabel: String(pass.tierLabel || 'GENESIS'),
        redeemedAt: Number(pass.redeemedAt || Date.now())
      })
    );
  } catch {}
}

export function clearStoredAccessPass() {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(ACCESS_PASS_STORAGE_KEY);
  } catch {}
}

export async function fetchWaitlistStatsData() {
  const res = await fetch('/api/waitlist/stats');
  return parseJsonResponse(res, 'Failed to fetch waitlist status');
}

export async function joinWaitlistApi({
  email,
  wallet = '',
  twitterHandle = '',
  role = 'Trader',
  monthlyVolumeBand = '$100K',
  primaryVenue = 'Other',
  referredByCode = ''
}) {
  const res = await fetch('/api/waitlist/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      wallet,
      twitterHandle,
      role,
      monthlyVolumeBand,
      primaryVenue,
      referredByCode
    })
  });
  return parseJsonResponse(res, 'Failed to submit waitlist application');
}

export async function verifyInviteCodeApi({ code, wallet = '', email = '' }) {
  const res = await fetch('/api/waitlist/verify-code', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, wallet, email })
  });
  const data = await parseJsonResponse(res, 'Invalid invite code');
  if (data?.passToken) {
    setStoredAccessPass({
      token: data.passToken,
      code: data.code,
      tierLabel: data.tierLabel,
      redeemedAt: data.redeemedAt
    });
  }
  return data;
}

export async function fetchWaitlistAccessData({ token = '', wallet = '' } = {}) {
  const params = new URLSearchParams();
  if (wallet) params.set('wallet', wallet);
  const qs = params.toString();
  const headers = {};
  if (token) headers['x-bitmae-access-token'] = token;
  const res = await fetch(`/api/waitlist/access${qs ? `?${qs}` : ''}`, { headers });
  return parseJsonResponse(res, 'Failed to verify access gate status');
}

export async function fetchAdminWaitlistData(wallet) {
  const res = await fetch(`/api/admin/waitlist?wallet=${encodeURIComponent(wallet || '')}`);
  return parseJsonResponse(res, 'Failed to load waitlist admin overview');
}

export async function adminManageInviteAccessSigned({ wallet, action, payload = {} }) {
  const fullPayload = { action, ...(payload || {}) };
  const body = await buildSignedPlatformRequest({
    wallet,
    action: 'admin_invite_code',
    payload: fullPayload
  });
  const res = await fetch('/api/admin/invite-code', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return parseJsonResponse(res, 'Failed to update waitlist / invite configuration');
}

export async function unlinkSecondaryWalletApi({ wallet, targetWallet }) {
  return postWithSessionOrSignature({
    url: '/api/account/wallets/unlink',
    wallet,
    action: 'unlink_wallet',
    payload: { targetWallet },
    fallbackMsg: 'Failed to unlink wallet'
  });
}

export async function requestComplianceUpgradeApi({ wallet, provider, targetTier, jurisdictionCountry, attestationPda }) {
  return postWithSessionOrSignature({
    url: '/api/account/compliance/request',
    wallet,
    action: 'request_compliance',
    payload: { provider, targetTier, jurisdictionCountry, attestationPda },
    fallbackMsg: 'Failed to submit verification request'
  });
}

// ---------------------------------------------------------------------------
// Notifications Center & Market Listing / Delisting Feed API
// ---------------------------------------------------------------------------

export async function fetchNotificationsData(limit = 40) {
  const qs = new URLSearchParams({ limit: String(Math.max(1, Math.min(100, Number(limit || 40)))) });
  const res = await fetch(`/api/notifications?${qs.toString()}`);
  return parseJsonResponse(res, 'Failed to load notifications');
}

export async function fetchAdminNotificationsData(walletAddress) {
  const qs = new URLSearchParams({ wallet: String(walletAddress || '') });
  const res = await fetch(`/api/admin/notifications?${qs.toString()}`);
  return parseJsonResponse(res, 'Failed to load admin notifications & catalog state');
}

export async function adminManageNotificationsSigned({ wallet, action, payload = {} }) {
  const fullPayload = { action, ...(payload || {}) };
  const body = await buildSignedPlatformRequest({
    wallet,
    action: 'admin_notifications',
    payload: fullPayload
  });
  const res = await fetch('/api/admin/notifications', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return parseJsonResponse(res, 'Failed to manage notifications');
}
