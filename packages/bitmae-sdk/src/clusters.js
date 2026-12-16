/**
 * Bitmae Cluster & Dual-Provider RPC Registry (Devnet-first, seamless Mainnet-Beta flip).
 *
 * Write Lane : Helius Developer (Staked Connections + getPriorityFeeEstimate + Sender)
 * Read Lane  : OrbitFlare Developer (Low-latency RPC + Auto-resubscribe WebSocket)
 * Session ER : MagicBlock Ephemeral Rollups (~10-50ms delegated execution)
 */

export const MAGICBLOCK_DELEGATION_PROGRAM_ID = 'DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh';
export const SECP256R1_PROGRAM_ID = 'Secp256r1SigVerify1111111111111111111111111';
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
export const COMPUTE_BUDGET_PROGRAM_ID = 'ComputeBudget111111111111111111111111111111';
export const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const CLOCK_SYSVAR_ID = 'SysvarC1ock11111111111111111111111111111111';
export const INSTRUCTIONS_SYSVAR_ID = 'Sysvar1nstructions1111111111111111111111111';
export const PYTH_RECEIVER_PROGRAM_ID = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ';
export const PYTH_PUSH_ORACLE_PROGRAM_ID = 'pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT';

export const SOL_PYTH_FEED_ID = 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';
export const JITOSOL_PYTH_FEED_ID = '67be9f519b95cf24338801051f9a808eff0a578ccb388db73b7f6fe1de019ffb';

export const COLLATERAL_ASSETS = {
  USDC: { symbol: 'USDC', name: 'USD Coin', decimals: 6, weightBps: 10_000, weightLabel: '100%' },
  SOL: { symbol: 'SOL', name: 'Solana', decimals: 9, weightBps: 8_500, weightLabel: '85%' },
  JITOSOL: { symbol: 'jitoSOL', name: 'Jito Staked SOL', decimals: 9, weightBps: 8_000, weightLabel: '80%' }
};

export const SOLANA_MAINNET_FALLBACK_RPCS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com'
];

export const SOLANA_DEVNET_FALLBACK_RPCS = [
  'https://api.devnet.solana.com'
];

export const JITO_BLOCK_ENGINE_URL = 'https://mainnet.block-engine.jito.wtf/api/v1/transactions';

export const JITO_TIP_ACCOUNTS = [
  '96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5',
  'HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe',
  'Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY',
  'ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49',
  'DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh',
  'ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt',
  'DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL',
  '3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT'
];

export const HELIUS_SENDER_TIP_ACCOUNTS = [
  '4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE',
  'D2L6yPZ2FmmmTKPgzaMKdhu6EWZcTpLy1Vhx8uvZe7NZ',
  '9bnz4RShgq1hAnLnZbP8kbgBg1kEmcJBYQq3gQbmnSta',
  '5VY91ws6B2hMmBFRsXkoAAdsPHBJwRfBht4DXox3xkwn',
  '2nyhqdwKcJZR2vcqCyrYsaPVdAnFoJjiksCXJ7hfEYgD',
  '2q5pghRs6arqVjRvT5gfgWfWcHWmw1ZuCzphgd5KfWGJ',
  'wyvPkWjVZz1M8fHQnMMCDTQDbkManefNNhweYk5WkcF',
  '3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT',
  '4vieeGHPYPG2MmyPRcYjdiDmmhN3ww7hsFNap8pVN3Ey',
  '4TQLFNWK8AovT1gFvda5jfw2oJeRMKEmw7aH6MGBJ3or'
];

const PRIORITY_EXECUTION_PRESETS = {
  Medium: {
    priorityLevel: 'medium',
    maxPriorityLamports: 500_000,
    jitoTipLamports: 0,
    heliusTipLamports: 200_000,
    swqosOnly: true
  },
  High: {
    priorityLevel: 'high',
    maxPriorityLamports: 1_500_000,
    jitoTipLamports: 200_000,
    heliusTipLamports: 200_000,
    swqosOnly: true
  },
  VeryHigh: {
    priorityLevel: 'veryHigh',
    maxPriorityLamports: 3_000_000,
    jitoTipLamports: 1_000_000,
    heliusTipLamports: 1_000_000,
    swqosOnly: false
  }
};

export function resolvePriorityExecutionConfig(priorityTier = 'High', { bump = false } = {}) {
  const norm =
    priorityTier === 'VeryHigh' || priorityTier === 'veryHigh'
      ? 'VeryHigh'
      : priorityTier === 'Medium' || priorityTier === 'medium'
        ? 'Medium'
        : 'High';

  if (bump && norm === 'VeryHigh') {
    const base = PRIORITY_EXECUTION_PRESETS.VeryHigh;
    return {
      priorityLevel: base.priorityLevel,
      maxPriorityLamports: Math.round(base.maxPriorityLamports * 1.5),
      jitoTipLamports: Math.round(base.jitoTipLamports * 1.5),
      heliusTipLamports: Math.round(base.heliusTipLamports * 1.5),
      swqosOnly: false
    };
  }

  const effectiveTier = bump ? (norm === 'Medium' ? 'High' : 'VeryHigh') : norm;
  return { ...PRIORITY_EXECUTION_PRESETS[effectiveTier] };
}

export const CLUSTERS = {
  devnet: {
    id: 'devnet',
    label: 'Solana Devnet',
    shortLabel: 'Devnet',
    isMainnet: false,
    bitmaeCoreProgramId: 'BitmaeCore111111111111111111111111111111111',
    bitmaeMatcherProgramId: 'BitmaeMatch11111111111111111111111111111111',
    pythReceiverProgramId: PYTH_RECEIVER_PROGRAM_ID,
    magicblockDelegationProgramId: MAGICBLOCK_DELEGATION_PROGRAM_ID,
    defaultRpcUrl: 'https://api.devnet.solana.com',
    defaultWsUrl: 'wss://api.devnet.solana.com',
    magicblockErRpcUrl: 'https://devnet-as.magicblock.app',
    magicblockErWsUrl: 'wss://devnet-as.magicblock.app',
    magicblockErValidator: 'MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57',
    pythHermesUrl: 'https://hermes.pyth.network',
    pythSolFeedAccount: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE',
    pythJitosolFeedAccount: '4Z1SLH9g4ikNBV8uP2Z6oZq2u2F8vZ2N5L2H7qR5R2k8',
    mints: {
      USDC: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
      WSOL: 'So11111111111111111111111111111111111111112',
      JITOSOL: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn'
    }
  },
  'mainnet-beta': {
    id: 'mainnet-beta',
    label: 'Solana Mainnet',
    shortLabel: 'Mainnet',
    isMainnet: true,
    bitmaeCoreProgramId: 'BitmaeCoreMainnet1111111111111111111111111111',
    bitmaeMatcherProgramId: 'BitmaeMatchMainnet111111111111111111111111111',
    pythReceiverProgramId: PYTH_RECEIVER_PROGRAM_ID,
    magicblockDelegationProgramId: MAGICBLOCK_DELEGATION_PROGRAM_ID,
    defaultRpcUrl: 'https://api.mainnet-beta.solana.com',
    defaultWsUrl: 'wss://api.mainnet-beta.solana.com',
    magicblockErRpcUrl: 'https://as.magicblock.app',
    magicblockErWsUrl: 'wss://as.magicblock.app',
    magicblockErValidator: 'MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57',
    pythHermesUrl: 'https://hermes.pyth.network',
    pythSolFeedAccount: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE',
    pythJitosolFeedAccount: 'Ax9ujW5B9oqcv59N8m6f1BpTBq2rG122v6m7P9kX6j7p',
    mints: {
      USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      WSOL: 'So11111111111111111111111111111111111111112',
      JITOSOL: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn'
    }
  }
};

/**
 * Returns true only when `bitmaeCoreProgramId` points to an actual deployed program pubkey
 * rather than an undeployed placeholder prefix.
 */
export function isLiveDeployedProgram(programId) {
  if (!programId || typeof programId !== 'string') return false;
  const clean = programId.trim();
  if (clean.length < 32) return false;
  return !clean.startsWith('BitmaeCore1111') && !clean.startsWith('BitmaeCoreMainnet1111');
}

function appendQueryApiKey(url, apiKey) {
  if (!url || !apiKey) return url;
  if (/api[_-]key=/i.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(apiKey)}`;
}

export function resolveClusterConfig(cluster = 'devnet', overrides = {}) {
  const key = cluster === 'mainnet' || cluster === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
  const base = CLUSTERS[key];

  const heliusApiKey = String(overrides.heliusApiKey || '').trim();
  const heliusRpcFromKey = heliusApiKey
    ? key === 'mainnet-beta'
      ? `https://mainnet.helius-rpc.com/?api-key=${heliusApiKey}`
      : `https://devnet.helius-rpc.com/?api-key=${heliusApiKey}`
    : '';

  const rawHeliusRpcUrl = String(overrides.heliusRpcUrl || '').trim();
  const oppositeHeliusCluster =
    Boolean(heliusApiKey && rawHeliusRpcUrl) &&
    ((key === 'devnet' && rawHeliusRpcUrl.includes('mainnet.helius-rpc.com')) ||
      (key === 'mainnet-beta' && rawHeliusRpcUrl.includes('devnet.helius-rpc.com')));

  const heliusRpcUrl = oppositeHeliusCluster
    ? heliusRpcFromKey
    : rawHeliusRpcUrl || heliusRpcFromKey;
  const heliusSenderUrl = String(overrides.heliusSenderUrl || '').trim() || (
    key === 'mainnet-beta' && heliusApiKey ? 'https://sender.helius-rpc.com/fast' : ''
  );

  const orbitflareApiKey = String(overrides.orbitflareApiKey || '').trim();
  const rawOrbitRpc = String(
    (key === 'devnet' ? overrides.orbitflareDevnetRpcUrl : overrides.orbitflareMainnetRpcUrl) ||
      overrides.orbitflareRpcUrl ||
      ''
  ).trim();
  const rawOrbitWs = String(
    (key === 'devnet' ? overrides.orbitflareDevnetWsUrl : overrides.orbitflareMainnetWsUrl) ||
      overrides.orbitflareWsUrl ||
      ''
  ).trim();

  const isOrbitHost = rawOrbitRpc.toLowerCase().includes('orbitflare.com');
  const hasOrbitAuth = /api[_-]key=/i.test(rawOrbitRpc) || Boolean(orbitflareApiKey);
  const orbitflareNeedsApiKey = Boolean(isOrbitHost && !hasOrbitAuth);

  const orbitflareBlockedForCluster =
    (key === 'devnet' && String(overrides.orbitflareCluster || '').trim() === 'mainnet-beta') ||
    orbitflareNeedsApiKey;
  const orbitflareRpcUrl = orbitflareBlockedForCluster ? '' : appendQueryApiKey(rawOrbitRpc, orbitflareApiKey);
  const orbitflareWsUrl = orbitflareBlockedForCluster ? '' : appendQueryApiKey(rawOrbitWs, orbitflareApiKey);

  const writeRpcUrl = heliusRpcUrl || orbitflareRpcUrl || overrides.customRpcUrl || base.defaultRpcUrl;
  const readRpcUrl = orbitflareRpcUrl || heliusRpcUrl || overrides.customRpcUrl || base.defaultRpcUrl;
  const usesEdgeRpcProxy = Boolean(!heliusRpcUrl && !orbitflareRpcUrl && String(overrides.customRpcUrl || '').includes('/api/rpc'));
  const extraFallbacks = String(overrides.fallbackRpcUrls || '')
    .split(/[\s,;]+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));
  const clusterFallbacks = key === 'mainnet-beta' ? SOLANA_MAINNET_FALLBACK_RPCS : SOLANA_DEVNET_FALLBACK_RPCS;
  const uniqueUrls = (arr) => Array.from(new Set(arr.filter(Boolean)));
  const readRpcPool = usesEdgeRpcProxy
    ? [overrides.customRpcUrl]
    : uniqueUrls([orbitflareRpcUrl, heliusRpcUrl, overrides.customRpcUrl, ...extraFallbacks, ...clusterFallbacks]);
  const writeRpcPool = usesEdgeRpcProxy
    ? [overrides.customRpcUrl]
    : uniqueUrls([heliusRpcUrl, orbitflareRpcUrl, overrides.customRpcUrl, ...extraFallbacks, ...clusterFallbacks]);
  const hasDedicatedWs = Boolean(orbitflareWsUrl || orbitflareRpcUrl || heliusRpcUrl);
  const readWsUrl = usesEdgeRpcProxy
    ? ''
    : orbitflareWsUrl ||
      (orbitflareRpcUrl ? orbitflareRpcUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') : '') ||
      (heliusRpcUrl ? heliusRpcUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') : '') ||
      base.defaultWsUrl;

  return {
    ...base,
    pythPushOracleProgramId: PYTH_PUSH_ORACLE_PROGRAM_ID,
    bitmaeCoreProgramId: String(overrides.bitmaeCoreProgramId || '').trim() || base.bitmaeCoreProgramId,
    bitmaeMatcherProgramId: String(overrides.bitmaeMatcherProgramId || '').trim() || base.bitmaeMatcherProgramId,
    heliusApiKey,
    heliusRpcUrl,
    heliusClusterAutoFixed: oppositeHeliusCluster,
    heliusSenderUrl,
    orbitflareApiKey,
    orbitflareNeedsApiKey,
    orbitflareRpcUrl,
    orbitflareWsUrl,
    usesEdgeRpcProxy,
    hasDedicatedWs,
    magicblockErRpcUrl: String(overrides.magicblockErRpcUrl || '').trim() || base.magicblockErRpcUrl,
    magicblockErWsUrl: String(overrides.magicblockErWsUrl || '').trim() || base.magicblockErWsUrl,
    pythHermesUrl: String(overrides.pythHermesUrl || '').trim() || base.pythHermesUrl,
    writeRpcUrl,
    readRpcUrl,
    readRpcPool,
    writeRpcPool,
    readWsUrl,
    writeProvider: heliusRpcUrl ? 'Helius Staked' : orbitflareRpcUrl ? 'OrbitFlare' : usesEdgeRpcProxy ? 'Bitmae Edge RPC' : 'Solana Public',
    readProvider: orbitflareRpcUrl ? 'OrbitFlare WS' : heliusRpcUrl ? 'Helius RPC' : usesEdgeRpcProxy ? 'Bitmae Edge RPC' : 'Solana Public'
  };
}

export function getSolscanTxUrl(signature, cluster = 'devnet') {
  const clean = encodeURIComponent(String(signature || ''));
  return cluster === 'mainnet-beta'
    ? `https://solscan.io/tx/${clean}`
    : `https://solscan.io/tx/${clean}?cluster=devnet`;
}

export function getSolscanAccountUrl(address, cluster = 'devnet') {
  const clean = encodeURIComponent(String(address || ''));
  return cluster === 'mainnet-beta'
    ? `https://solscan.io/account/${clean}`
    : `https://solscan.io/account/${clean}?cluster=devnet`;
}
