import { bytesToBase58, sortJsonKeysRecursive } from '@katz/sdk';
import { signOffchainMessageWithWallet } from './walletStandard';

async function parseJsonResponse(res, fallbackMsg) {
  const ct = res?.headers?.get?.('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(fallbackMsg || `Unexpected response (${res?.status || 'network'})`);
  }
  const json = await res.json();
  if (!res.ok || json?.ok === false) {
    throw new Error(json?.error || fallbackMsg || `Request failed (${res.status})`);
  }
  return json;
}

/**
 * Signs a canonical KATZ_AUTH_V1 payload with the connected Solana wallet (0 SOL gas).
 */
export async function buildSignedPlatformRequest({ wallet, action, payload = {} }) {
  if (!wallet?.address) {
    throw new Error('Connect a Solana wallet first.');
  }
  const timestamp = Date.now();
  const canonical = `KATZ_AUTH_V1|${action}|${wallet.address}|${timestamp}|${JSON.stringify(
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
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'bind_referral',
    payload: { referrerWallet }
  });
  const res = await fetch('/api/referrals/bind', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, 'Failed to bind referral code');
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
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'create_post',
    payload
  });
  const res = await fetch('/api/feed/post', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, 'Failed to publish post');
}

export async function toggleFeedLikeSigned({ wallet, postId }) {
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'like_post',
    payload: { postId }
  });
  const res = await fetch('/api/feed/like', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, 'Failed to update like');
}

export async function deleteFeedPostSigned({ wallet, postId }) {
  const signedBody = await buildSignedPlatformRequest({
    wallet,
    action: 'delete_post',
    payload: { postId }
  });
  const res = await fetch('/api/feed/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signedBody)
  });
  return parseJsonResponse(res, 'Failed to delete post');
}

export async function fetchAdminOverviewData(walletAddress) {
  const res = await fetch(`/api/admin/overview?wallet=${encodeURIComponent(walletAddress)}`);
  return parseJsonResponse(res, 'Failed to load admin overview');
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
