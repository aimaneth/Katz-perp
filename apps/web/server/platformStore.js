import {
  base58ToBytes,
  fetchPacificaAccountSnapshot,
  fetchPacificaUserHistory,
  findMarket,
  findSpotToken,
  sortJsonKeysRecursive
} from '@katz/sdk';

export const DEFAULT_FEE_TIERS = [
  { name: 'Bronze', minVolumeUsd: 0, builderFeeBps: 5, swapFeeBps: 20, pointsMultiplier: 1.0 },
  { name: 'Silver', minVolumeUsd: 50_000, builderFeeBps: 4, swapFeeBps: 15, pointsMultiplier: 1.25 },
  { name: 'Gold', minVolumeUsd: 250_000, builderFeeBps: 3, swapFeeBps: 10, pointsMultiplier: 1.5 },
  { name: 'Platinum', minVolumeUsd: 1_000_000, builderFeeBps: 2, swapFeeBps: 5, pointsMultiplier: 2.0 },
  { name: 'Diamond', minVolumeUsd: 5_000_000, builderFeeBps: 0, swapFeeBps: 0, pointsMultiplier: 3.0 }
];

export const DEFAULT_COMPLIANCE_POLICY = {
  mode: 'defi_open',
  kycProvider: 'none',
  sasIssuerPubkey: '',
  blockedCountries: [],
  products: {
    crypto_perps: { label: 'Crypto Perpetuals', minKycTier: 0 },
    equity_perps: { label: 'Stocks & Index Perps', minKycTier: 0 },
    commodity_fx_perps: { label: 'Commodities & FX Perps', minKycTier: 0 },
    crypto_spot: { label: 'Crypto Spot Swaps & Orders', minKycTier: 0 },
    stock_spot: { label: 'Tokenized Stock Spot', minKycTier: 0 },
    fiat_rails: { label: 'Fiat On/Off-Ramps', minKycTier: 1 }
  },
  updatedBy: '',
  updatedAt: 0
};

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS platform_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    builder_code TEXT NOT NULL DEFAULT '',
    base_builder_fee_bps REAL NOT NULL DEFAULT 5.0,
    swap_fee_wallet TEXT NOT NULL DEFAULT '',
    swap_fee_bps INTEGER NOT NULL DEFAULT 20,
    referral_invitee_discount_pct REAL NOT NULL DEFAULT 10.0,
    referral_kickback_pct REAL NOT NULL DEFAULT 20.0,
    announcement TEXT NOT NULL DEFAULT '',
    season_name TEXT NOT NULL DEFAULT 'Season 1',
    fee_tiers_json TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS trader_stats (
    wallet TEXT PRIMARY KEY,
    handle TEXT NOT NULL DEFAULT '',
    referrer_wallet TEXT NOT NULL DEFAULT '',
    volume_24h REAL NOT NULL DEFAULT 0,
    volume_7d REAL NOT NULL DEFAULT 0,
    volume_30d REAL NOT NULL DEFAULT 0,
    volume_all REAL NOT NULL DEFAULT 0,
    pnl_24h REAL NOT NULL DEFAULT 0,
    pnl_7d REAL NOT NULL DEFAULT 0,
    pnl_30d REAL NOT NULL DEFAULT 0,
    pnl_all REAL NOT NULL DEFAULT 0,
    equity_usd REAL NOT NULL DEFAULT 0,
    roi_pct REAL NOT NULL DEFAULT 0,
    trades_count INTEGER NOT NULL DEFAULT 0,
    win_rate REAL NOT NULL DEFAULT 0,
    points REAL NOT NULL DEFAULT 0,
    tier_name TEXT NOT NULL DEFAULT 'Bronze',
    last_synced_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS referrals (
    referee_wallet TEXT PRIMARY KEY,
    referrer_wallet TEXT NOT NULL,
    referred_volume_usd REAL NOT NULL DEFAULT 0,
    kickback_earned_usd REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS feed_posts (
    id TEXT PRIMARY KEY,
    author_wallet TEXT NOT NULL,
    author_handle TEXT NOT NULL DEFAULT '',
    market_id TEXT NOT NULL DEFAULT 'SOL-PERP',
    side TEXT NOT NULL DEFAULT 'NEUTRAL',
    leverage REAL NOT NULL DEFAULT 1,
    body TEXT NOT NULL,
    parent_id TEXT NOT NULL DEFAULT '',
    verified_position_json TEXT NOT NULL DEFAULT '',
    likes_count INTEGER NOT NULL DEFAULT 0,
    replies_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS feed_likes (
    post_id TEXT NOT NULL,
    wallet TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, wallet)
  )`,
  `CREATE TABLE IF NOT EXISTS accounts (
    account_id TEXT PRIMARY KEY,
    primary_wallet TEXT NOT NULL UNIQUE,
    handle TEXT NOT NULL DEFAULT '',
    account_mode TEXT NOT NULL DEFAULT 'defi',
    kyc_tier INTEGER NOT NULL DEFAULT 0,
    kyc_status TEXT NOT NULL DEFAULT 'none',
    jurisdiction_country TEXT NOT NULL DEFAULT '',
    compliance_provider TEXT NOT NULL DEFAULT 'none',
    attestation_pda TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS account_wallets (
    wallet TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    chain TEXT NOT NULL DEFAULT 'solana',
    custody_type TEXT NOT NULL DEFAULT 'self_custody',
    label TEXT NOT NULL DEFAULT 'Primary Wallet',
    is_primary INTEGER NOT NULL DEFAULT 0,
    verified_at INTEGER NOT NULL,
    revoked_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_account_wallets_account ON account_wallets (account_id)`,
  `CREATE TABLE IF NOT EXISTS auth_identities (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    provider_subject TEXT NOT NULL,
    verified_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE(provider, provider_subject)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_auth_identities_account ON auth_identities (account_id)`,
  `CREATE TABLE IF NOT EXISTS account_sessions (
    token_hash TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    wallet TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_account_sessions_account ON account_sessions (account_id)`,
  `CREATE TABLE IF NOT EXISTS compliance_attestations (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    external_ref_id TEXT NOT NULL DEFAULT '',
    tier INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    jurisdiction_country TEXT NOT NULL DEFAULT '',
    onchain_attestation_pda TEXT NOT NULL DEFAULT '',
    issued_at INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_compliance_attestations_account ON compliance_attestations (account_id)`,
  `CREATE TABLE IF NOT EXISTS account_audit_log (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    wallet TEXT NOT NULL DEFAULT '',
    event_type TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_log_account ON account_audit_log (account_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS compliance_policy (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    mode TEXT NOT NULL DEFAULT 'defi_open',
    kyc_provider TEXT NOT NULL DEFAULT 'none',
    sas_issuer_pubkey TEXT NOT NULL DEFAULT '',
    blocked_countries_json TEXT NOT NULL DEFAULT '[]',
    products_json TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`
];

const initializedDbs = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

const memoryStore = {
  config: null,
  traders: new Map(),
  referrals: new Map(),
  posts: new Map(),
  likes: new Set(),
  postRates: new Map(),
  accounts: new Map(),
  accountWallets: new Map(),
  authIdentities: new Map(),
  accountSessions: new Map(),
  complianceAttestations: new Map(),
  auditLogs: [],
  compliancePolicy: null
};

export function resetMemoryPlatformStore() {
  memoryStore.config = null;
  memoryStore.traders.clear();
  memoryStore.referrals.clear();
  memoryStore.posts.clear();
  memoryStore.likes.clear();
  memoryStore.postRates.clear();
  memoryStore.accounts.clear();
  memoryStore.accountWallets.clear();
  memoryStore.authIdentities.clear();
  memoryStore.accountSessions.clear();
  memoryStore.complianceAttestations.clear();
  memoryStore.auditLogs.length = 0;
  memoryStore.compliancePolicy = null;
}

function makeHttpError(message, status = 400) {
  const err = new Error(String(message || 'Request failed'));
  err.status = status;
  return err;
}

export function isValidSolanaPubkey(addr) {
  const s = String(addr || '').trim();
  if (!s || s.length < 32 || s.length > 44) return false;
  try {
    return base58ToBytes(s).length === 32;
  } catch {
    return false;
  }
}

export function parseAdminWallets(env = {}) {
  const raw = String(env?.KATZ_ADMIN_WALLETS || env?.VITE_KATZ_ADMIN_WALLETS || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((w) => w.trim())
      .filter((w) => isValidSolanaPubkey(w))
  );
}

export function isAdminWallet(wallet, env = {}) {
  const clean = String(wallet || '').trim();
  if (!isValidSolanaPubkey(clean)) return false;
  return parseAdminWallets(env).has(clean);
}

/**
 * Verifies a client wallet's off-chain Ed25519 signature over:
 * `KATZ_AUTH_V1|<action>|<wallet>|<timestamp>|<sortedCanonicalJsonPayload>`
 */
export async function verifySignedWalletAction({ wallet, action, timestamp, signature, payload = {} }) {
  const cleanWallet = String(wallet || '').trim();
  const cleanAction = String(action || '').trim();
  const cleanSig = String(signature || '').trim();
  const ts = Number(timestamp || 0);

  if (!isValidSolanaPubkey(cleanWallet)) {
    throw makeHttpError('Invalid or missing Solana wallet address.', 401);
  }
  if (!cleanAction) {
    throw makeHttpError('Missing signed action identifier.', 400);
  }
  if (!cleanSig) {
    throw makeHttpError('Wallet signature is required for this action.', 401);
  }
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 300_000) {
    throw makeHttpError('Signature timestamp expired or invalid. Please sign again.', 401);
  }

  let pubBytes;
  let sigBytes;
  try {
    pubBytes = base58ToBytes(cleanWallet, 32);
    sigBytes = base58ToBytes(cleanSig, 64);
  } catch {
    throw makeHttpError('Malformed Base58 wallet or signature.', 401);
  }
  if (pubBytes.length !== 32 || sigBytes.length !== 64) {
    throw makeHttpError('Invalid Ed25519 public key or signature length.', 401);
  }

  const canonicalMsg = `KATZ_AUTH_V1|${cleanAction}|${cleanWallet}|${ts}|${JSON.stringify(
    sortJsonKeysRecursive(payload || {})
  )}`;
  const msgBytes = new TextEncoder().encode(canonicalMsg);

  let valid = false;
  try {
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      pubBytes,
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    valid = await crypto.subtle.verify('Ed25519', cryptoKey, sigBytes, msgBytes);
  } catch {
    valid = false;
  }

  if (!valid) {
    throw makeHttpError('Invalid wallet Ed25519 signature.', 401);
  }
  return cleanWallet;
}

function getDb(env = {}) {
  const db = env?.KATZ_DB;
  return db && typeof db.prepare === 'function' ? db : null;
}

async function ensureD1Schema(db) {
  if (!db) return;
  if (initializedDbs && initializedDbs.has(db)) return;
  if (typeof db.batch === 'function') {
    await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  } else {
    for (const sql of SCHEMA_STATEMENTS) {
      await db.prepare(sql).run();
    }
  }
  if (initializedDbs) initializedDbs.add(db);
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeFeeTiers(tiers, baseBuilderBps, baseSwapBps) {
  const src = Array.isArray(tiers) && tiers.length >= 2 ? tiers : DEFAULT_FEE_TIERS;
  const cleaned = src.slice(0, 8).map((t, idx) => ({
    name: String(t?.name || `Tier ${idx + 1}`).trim().slice(0, 24) || `Tier ${idx + 1}`,
    minVolumeUsd: idx === 0 ? 0 : Math.max(1, Math.round(Number(t?.minVolumeUsd || 0))),
    builderFeeBps: Number(clampNum(t?.builderFeeBps, 0, 10, idx === 0 ? baseBuilderBps : 2).toFixed(2)),
    swapFeeBps: Math.round(clampNum(t?.swapFeeBps, 0, 200, idx === 0 ? baseSwapBps : 10)),
    pointsMultiplier: Number(clampNum(t?.pointsMultiplier, 0.5, 10, 1.0).toFixed(2))
  }));
  cleaned.sort((a, b) => a.minVolumeUsd - b.minVolumeUsd);
  cleaned[0].minVolumeUsd = 0;
  return cleaned;
}

function buildSeedConfig(env = {}) {
  const builderCode = String(env?.VITE_PACIFICA_BUILDER_CODE || env?.PACIFICA_BUILDER_CODE || '').trim();
  const maxRate = Number(env?.VITE_PACIFICA_MAX_FEE_RATE || 0.0005);
  const envBuilderBps = Number.isFinite(maxRate) && maxRate > 0 ? maxRate * 10_000 : 5;
  const baseBuilderFeeBps = Number(clampNum(env?.KATZ_BUILDER_FEE_BPS ?? envBuilderBps, 0, 10, 5).toFixed(2));
  const swapFeeWallet = String(
    env?.KATZ_SWAP_FEE_WALLET || env?.KATZ_BUILDER_WALLET || env?.VITE_KATZ_BUILDER_WALLET || ''
  ).trim();
  const swapFeeBps = Math.round(clampNum(env?.KATZ_SWAP_FEE_BPS ?? 20, 0, 200, 20));
  const feeTiers = DEFAULT_FEE_TIERS.map((t, i) =>
    i === 0 ? { ...t, builderFeeBps: baseBuilderFeeBps, swapFeeBps } : { ...t }
  );
  return {
    builderCode,
    baseBuilderFeeBps,
    swapFeeWallet,
    swapFeeBps,
    referralInviteeDiscountPct: 10,
    referralKickbackPct: 20,
    announcement: '',
    seasonName: 'Season 1',
    feeTiers,
    updatedBy: '',
    updatedAt: 0
  };
}

export async function getPlatformConfig(env = {}) {
  const seed = buildSeedConfig(env);
  const db = getDb(env);
  let row = null;

  if (db) {
    await ensureD1Schema(db);
    row = await db.prepare('SELECT * FROM platform_config WHERE id = 1').first();
  } else {
    row = memoryStore.config;
  }

  if (!row) {
    return { ...seed, storageMode: db ? 'd1' : 'memory' };
  }

  let parsedTiers = seed.feeTiers;
  try {
    const rawTiers = typeof row.fee_tiers_json === 'string'
      ? JSON.parse(row.fee_tiers_json)
      : row.feeTiers;
    parsedTiers = sanitizeFeeTiers(
      rawTiers,
      row.base_builder_fee_bps ?? row.baseBuilderFeeBps ?? seed.baseBuilderFeeBps,
      row.swap_fee_bps ?? row.swapFeeBps ?? seed.swapFeeBps
    );
  } catch {
    parsedTiers = seed.feeTiers;
  }

  const swapWallet = String(row.swap_fee_wallet ?? row.swapFeeWallet ?? '').trim() || seed.swapFeeWallet;
  const bCode = String(row.builder_code ?? row.builderCode ?? '').trim() || seed.builderCode;

  return {
    builderCode: bCode,
    baseBuilderFeeBps: Number(row.base_builder_fee_bps ?? row.baseBuilderFeeBps ?? seed.baseBuilderFeeBps),
    swapFeeWallet: swapWallet,
    swapFeeBps: Math.round(Number(row.swap_fee_bps ?? row.swapFeeBps ?? seed.swapFeeBps)),
    referralInviteeDiscountPct: Number(row.referral_invitee_discount_pct ?? row.referralInviteeDiscountPct ?? 10),
    referralKickbackPct: Number(row.referral_kickback_pct ?? row.referralKickbackPct ?? 20),
    announcement: String(row.announcement ?? ''),
    seasonName: String(row.season_name ?? row.seasonName ?? 'Season 1') || 'Season 1',
    feeTiers: parsedTiers,
    updatedBy: String(row.updated_by ?? row.updatedBy ?? ''),
    updatedAt: Number(row.updated_at ?? row.updatedAt ?? 0),
    storageMode: db ? 'd1' : 'memory'
  };
}

export async function savePlatformConfig(env = {}, updates = {}, adminWallet = '') {
  if (!isAdminWallet(adminWallet, env)) {
    throw makeHttpError('Wallet is not authorized as a Katz platform admin.', 403);
  }

  const current = await getPlatformConfig(env);
  const nextBuilderCode =
    updates.builderCode !== undefined
      ? String(updates.builderCode).trim().slice(0, 32)
      : current.builderCode;
  const nextBaseBuilderBps = Number(
    clampNum(updates.baseBuilderFeeBps, 0, 10, current.baseBuilderFeeBps).toFixed(2)
  );
  const nextSwapWallet =
    updates.swapFeeWallet !== undefined ? String(updates.swapFeeWallet).trim() : current.swapFeeWallet;
  if (nextSwapWallet && !isValidSolanaPubkey(nextSwapWallet)) {
    throw makeHttpError('Swap fee treasury must be a valid Solana wallet address.', 400);
  }
  const nextSwapBps = Math.round(clampNum(updates.swapFeeBps, 0, 200, current.swapFeeBps));
  const nextInviteeDisc = Number(
    clampNum(updates.referralInviteeDiscountPct, 0, 50, current.referralInviteeDiscountPct).toFixed(2)
  );
  const nextKickback = Number(
    clampNum(updates.referralKickbackPct, 0, 50, current.referralKickbackPct).toFixed(2)
  );
  const nextAnnouncement =
    updates.announcement !== undefined
      ? String(updates.announcement).trim().slice(0, 180)
      : current.announcement;
  const nextSeason =
    updates.seasonName !== undefined
      ? String(updates.seasonName).trim().slice(0, 40) || 'Season 1'
      : current.seasonName;

  let nextTiers = sanitizeFeeTiers(
    updates.feeTiers !== undefined ? updates.feeTiers : current.feeTiers,
    nextBaseBuilderBps,
    nextSwapBps
  );
  // Keep entry Bronze tier synchronized when admin adjusts base fees without submitting custom tiers
  if (updates.feeTiers === undefined && nextTiers.length > 0) {
    nextTiers = nextTiers.map((t, idx) =>
      idx === 0
        ? {
            ...t,
            ...(updates.baseBuilderFeeBps !== undefined ? { builderFeeBps: nextBaseBuilderBps } : {}),
            ...(updates.swapFeeBps !== undefined ? { swapFeeBps: nextSwapBps } : {})
          }
        : t
    );
  }

  const now = Date.now();
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare(
        `INSERT INTO platform_config (
          id, builder_code, base_builder_fee_bps, swap_fee_wallet, swap_fee_bps,
          referral_invitee_discount_pct, referral_kickback_pct, announcement, season_name,
          fee_tiers_json, updated_by, updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          builder_code = excluded.builder_code,
          base_builder_fee_bps = excluded.base_builder_fee_bps,
          swap_fee_wallet = excluded.swap_fee_wallet,
          swap_fee_bps = excluded.swap_fee_bps,
          referral_invitee_discount_pct = excluded.referral_invitee_discount_pct,
          referral_kickback_pct = excluded.referral_kickback_pct,
          announcement = excluded.announcement,
          season_name = excluded.season_name,
          fee_tiers_json = excluded.fee_tiers_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`
      )
      .bind(
        nextBuilderCode,
        nextBaseBuilderBps,
        nextSwapWallet,
        nextSwapBps,
        nextInviteeDisc,
        nextKickback,
        nextAnnouncement,
        nextSeason,
        JSON.stringify(nextTiers),
        adminWallet,
        now
      )
      .run();
  } else {
    memoryStore.config = {
      builder_code: nextBuilderCode,
      base_builder_fee_bps: nextBaseBuilderBps,
      swap_fee_wallet: nextSwapWallet,
      swap_fee_bps: nextSwapBps,
      referral_invitee_discount_pct: nextInviteeDisc,
      referral_kickback_pct: nextKickback,
      announcement: nextAnnouncement,
      season_name: nextSeason,
      fee_tiers_json: JSON.stringify(nextTiers),
      updated_by: adminWallet,
      updated_at: now
    };
  }

  return getPlatformConfig(env);
}

function matchTierForVolume(feeTiers, volume30d) {
  let activeIdx = 0;
  for (let i = 0; i < feeTiers.length; i++) {
    if (volume30d >= Number(feeTiers[i].minVolumeUsd || 0)) {
      activeIdx = i;
    }
  }
  return {
    tier: feeTiers[activeIdx],
    nextTier: feeTiers[activeIdx + 1] || null
  };
}

async function getTraderRow(env, wallet) {
  const clean = String(wallet || '').trim();
  if (!isValidSolanaPubkey(clean)) return null;
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    return db.prepare('SELECT * FROM trader_stats WHERE wallet = ?').bind(clean).first();
  }
  return memoryStore.traders.get(clean) || null;
}

async function getReferralRow(env, refereeWallet) {
  const clean = String(refereeWallet || '').trim();
  if (!isValidSolanaPubkey(clean)) return null;
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    return db.prepare('SELECT * FROM referrals WHERE referee_wallet = ?').bind(clean).first();
  }
  return memoryStore.referrals.get(clean) || null;
}

export async function resolveUserFeeProfile(env = {}, wallet = '') {
  const cfg = await getPlatformConfig(env);
  const clean = String(wallet || '').trim();
  const [trader, refRow, linkedWallets] = clean
    ? await Promise.all([
        getTraderRow(env, clean),
        getReferralRow(env, clean),
        listAccountWalletsByMemberWallet(env, clean)
      ])
    : [null, null, []];

  let volume30d = Number(trader?.volume_30d || 0);
  let points = Number(trader?.points || 0);
  if (linkedWallets.length > 1) {
    const others = await Promise.all(
      linkedWallets
        .map((w) => w.wallet)
        .filter((w) => w !== clean)
        .map((w) => getTraderRow(env, w))
    );
    for (const row of others) {
      if (!row) continue;
      volume30d += Number(row.volume_30d || 0);
      points += Number(row.points || 0);
    }
  }

  const { tier, nextTier } = matchTierForVolume(cfg.feeTiers, volume30d);
  const referrerWallet = String(trader?.referrer_wallet || refRow?.referrer_wallet || '').trim();
  const hasReferrer = isValidSolanaPubkey(referrerWallet);
  const discountPct = hasReferrer ? Number(cfg.referralInviteeDiscountPct || 0) : 0;
  const mult = Math.max(0, 1 - discountPct / 100);

  return {
    wallet: clean,
    linkedWalletsCount: linkedWallets.length || (clean ? 1 : 0),
    tier: tier.name,
    nextTier: nextTier ? { name: nextTier.name, minVolumeUsd: nextTier.minVolumeUsd } : null,
    volume30d: Number(volume30d.toFixed(2)),
    points: Math.round(points),
    pointsMultiplier: Number(tier.pointsMultiplier || 1),
    effectiveBuilderFeeBps: Number((Number(tier.builderFeeBps || 0) * mult).toFixed(2)),
    effectiveSwapFeeBps: Math.round(Number(tier.swapFeeBps || 0) * mult),
    inviteeDiscountPct: discountPct,
    hasReferrer,
    referrerWallet: hasReferrer ? referrerWallet : ''
  };
}

export async function bindReferral(env = {}, { wallet, referrerWallet }) {
  const cleanWallet = String(wallet || '').trim();
  const cleanRef = String(referrerWallet || '').trim();
  if (!isValidSolanaPubkey(cleanWallet) || !isValidSolanaPubkey(cleanRef)) {
    throw makeHttpError('Both trader and referrer must be valid Solana wallet addresses.', 400);
  }
  if (cleanWallet === cleanRef) {
    throw makeHttpError('You cannot refer your own wallet address.', 400);
  }

  const existing = await getReferralRow(env, cleanWallet);
  if (existing) {
    throw makeHttpError('A referral code is already bound to this wallet.', 409);
  }

  const now = Date.now();
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare(
        'INSERT INTO referrals (referee_wallet, referrer_wallet, referred_volume_usd, kickback_earned_usd, created_at) VALUES (?, ?, 0, 0, ?)'
      )
      .bind(cleanWallet, cleanRef, now)
      .run();
    await db
      .prepare(
        `INSERT INTO trader_stats (wallet, referrer_wallet, last_synced_at) VALUES (?, ?, ?)
         ON CONFLICT(wallet) DO UPDATE SET referrer_wallet = excluded.referrer_wallet`
      )
      .bind(cleanWallet, cleanRef, now)
      .run();
  } else {
    memoryStore.referrals.set(cleanWallet, {
      referee_wallet: cleanWallet,
      referrer_wallet: cleanRef,
      referred_volume_usd: 0,
      kickback_earned_usd: 0,
      created_at: now
    });
    const prev = memoryStore.traders.get(cleanWallet) || {
      wallet: cleanWallet,
      handle: '',
      volume_24h: 0,
      volume_7d: 0,
      volume_30d: 0,
      volume_all: 0,
      pnl_24h: 0,
      pnl_7d: 0,
      pnl_30d: 0,
      pnl_all: 0,
      equity_usd: 0,
      roi_pct: 0,
      trades_count: 0,
      win_rate: 0,
      points: 0,
      tier_name: 'Bronze',
      last_synced_at: now
    };
    memoryStore.traders.set(cleanWallet, { ...prev, referrer_wallet: cleanRef });
  }

  return getReferralDashboard(env, cleanWallet);
}

export async function getReferralDashboard(env = {}, wallet = '') {
  const cfg = await getPlatformConfig(env);
  const clean = String(wallet || '').trim();
  if (!isValidSolanaPubkey(clean)) {
    throw makeHttpError('Valid wallet query parameter is required.', 400);
  }

  const db = getDb(env);
  let myRef = null;
  let invited = [];
  if (db) {
    await ensureD1Schema(db);
    myRef = await db.prepare('SELECT * FROM referrals WHERE referee_wallet = ?').bind(clean).first();
    const res = await db
      .prepare('SELECT * FROM referrals WHERE referrer_wallet = ? ORDER BY referred_volume_usd DESC, created_at DESC LIMIT 100')
      .bind(clean)
      .all();
    invited = Array.isArray(res?.results) ? res.results : [];
  } else {
    myRef = memoryStore.referrals.get(clean) || null;
    for (const row of memoryStore.referrals.values()) {
      if (row.referrer_wallet === clean) invited.push(row);
    }
    invited.sort((a, b) => Number(b.referred_volume_usd || 0) - Number(a.referred_volume_usd || 0));
  }

  const referredVolumeUsd = invited.reduce((s, r) => s + Number(r.referred_volume_usd || 0), 0);
  const kickbackEarnedUsd = invited.reduce((s, r) => s + Number(r.kickback_earned_usd || 0), 0);

  return {
    ok: true,
    wallet: clean,
    referrerWallet: myRef?.referrer_wallet || '',
    inviteeDiscountPct: cfg.referralInviteeDiscountPct,
    kickbackPct: cfg.referralKickbackPct,
    invitedCount: invited.length,
    referredVolumeUsd: Number(referredVolumeUsd.toFixed(2)),
    kickbackEarnedUsd: Number(kickbackEarnedUsd.toFixed(2)),
    referralPoints: Math.round(referredVolumeUsd * 0.002 + invited.length * 100),
    invitedTraders: invited.map((r) => ({
      wallet: r.referee_wallet,
      volumeUsd: Number(r.referred_volume_usd || 0),
      kickbackUsd: Number(r.kickback_earned_usd || 0),
      joinedAt: Number(r.created_at || 0)
    }))
  };
}

export async function syncTraderStats(env = {}, wallet, { handle = '' } = {}) {
  const clean = String(wallet || '').trim();
  if (!isValidSolanaPubkey(clean)) {
    throw makeHttpError('Valid Solana wallet address is required to sync stats.', 400);
  }

  const cfg = await getPlatformConfig(env);
  const [snapRes, histRes, prevTrader, myRef] = await Promise.allSettled([
    fetchPacificaAccountSnapshot(clean, { apiUrl: env?.PACIFICA_API_URL, timeoutMs: 6000 }),
    fetchPacificaUserHistory(clean, { limit: 100, apiUrl: env?.PACIFICA_API_URL, timeoutMs: 6000 }),
    getTraderRow(env, clean),
    getReferralRow(env, clean)
  ]);

  const snap = snapRes.status === 'fulfilled' ? snapRes.value : null;
  const hist = histRes.status === 'fulfilled' ? histRes.value : null;
  const existing = prevTrader.status === 'fulfilled' ? prevTrader.value : null;
  const refRow = myRef.status === 'fulfilled' ? myRef.value : null;

  const trades = Array.isArray(hist?.trades) ? hist.trades : [];
  const now = Date.now();
  const ms24h = now - 86_400_000;
  const ms7d = now - 7 * 86_400_000;
  const ms30d = now - 30 * 86_400_000;

  let vol24h = 0;
  let vol7d = 0;
  let vol30d = 0;
  let volAll = 0;
  let pnl24h = 0;
  let pnl7d = 0;
  let pnl30d = 0;
  let pnlAll = 0;
  let winTrades = 0;
  let closedTrades = 0;
  let totalFees = 0;

  for (const t of trades) {
    const ntl = Math.abs(Number(t?.notionalUsd || 0));
    const pnl = Number(t?.pnlUsd || 0);
    const fee = Math.abs(Number(t?.feeUsd || 0));
    const ts = Number(t?.ts || 0);
    volAll += ntl;
    pnlAll += pnl;
    totalFees += fee;
    if (pnl !== 0) {
      closedTrades++;
      if (pnl > 0) winTrades++;
    }
    if (ts >= ms30d) {
      vol30d += ntl;
      pnl30d += pnl;
    }
    if (ts >= ms7d) {
      vol7d += ntl;
      pnl7d += pnl;
    }
    if (ts >= ms24h) {
      vol24h += ntl;
      pnl24h += pnl;
    }
  }

  const unrealizedPnl = Number(snap?.margin?.unrealizedPnl || 0);
  const equityUsd = Number(snap?.margin?.equity || 0);
  const netPnlAll = pnlAll + unrealizedPnl;
  const baseCap = Math.max(100, equityUsd - netPnlAll);
  const roiPct = netPnlAll !== 0 ? (netPnlAll / baseCap) * 100 : 0;
  const winRate = closedTrades > 0 ? (winTrades / closedTrades) * 100 : 0;

  const { tier } = matchTierForVolume(cfg.feeTiers, vol30d);
  const refSummary = await getReferralDashboard(env, clean).catch(() => ({ referralPoints: 0 }));
  const points = Math.round(
    volAll * 0.01 * Number(tier.pointsMultiplier || 1) +
    trades.length * 25 +
    (netPnlAll > 0 ? Math.min(5000, netPnlAll * 0.5) : 0) +
    Number(refSummary.referralPoints || 0)
  );

  const referrerWallet = String(existing?.referrer_wallet || refRow?.referrer_wallet || '').trim();
  const cleanHandle = String(handle || existing?.handle || '').trim().slice(0, 28);

  const row = {
    wallet: clean,
    handle: cleanHandle,
    referrer_wallet: referrerWallet,
    volume_24h: Number(vol24h.toFixed(2)),
    volume_7d: Number(vol7d.toFixed(2)),
    volume_30d: Number(vol30d.toFixed(2)),
    volume_all: Number(volAll.toFixed(2)),
    pnl_24h: Number((pnl24h + unrealizedPnl).toFixed(2)),
    pnl_7d: Number((pnl7d + unrealizedPnl).toFixed(2)),
    pnl_30d: Number((pnl30d + unrealizedPnl).toFixed(2)),
    pnl_all: Number(netPnlAll.toFixed(2)),
    equity_usd: Number(equityUsd.toFixed(2)),
    roi_pct: Number(roiPct.toFixed(2)),
    trades_count: trades.length,
    win_rate: Number(winRate.toFixed(1)),
    points,
    tier_name: tier.name,
    last_synced_at: now
  };

  const kickbackUsd = Number((totalFees * (Number(cfg.referralKickbackPct || 0) / 100)).toFixed(4));
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare(
        `INSERT INTO trader_stats (
          wallet, handle, referrer_wallet, volume_24h, volume_7d, volume_30d, volume_all,
          pnl_24h, pnl_7d, pnl_30d, pnl_all, equity_usd, roi_pct, trades_count, win_rate,
          points, tier_name, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(wallet) DO UPDATE SET
          handle = excluded.handle,
          referrer_wallet = CASE WHEN excluded.referrer_wallet != '' THEN excluded.referrer_wallet ELSE trader_stats.referrer_wallet END,
          volume_24h = excluded.volume_24h,
          volume_7d = excluded.volume_7d,
          volume_30d = excluded.volume_30d,
          volume_all = excluded.volume_all,
          pnl_24h = excluded.pnl_24h,
          pnl_7d = excluded.pnl_7d,
          pnl_30d = excluded.pnl_30d,
          pnl_all = excluded.pnl_all,
          equity_usd = excluded.equity_usd,
          roi_pct = excluded.roi_pct,
          trades_count = excluded.trades_count,
          win_rate = excluded.win_rate,
          points = excluded.points,
          tier_name = excluded.tier_name,
          last_synced_at = excluded.last_synced_at`
      )
      .bind(
        row.wallet, row.handle, row.referrer_wallet,
        row.volume_24h, row.volume_7d, row.volume_30d, row.volume_all,
        row.pnl_24h, row.pnl_7d, row.pnl_30d, row.pnl_all,
        row.equity_usd, row.roi_pct, row.trades_count, row.win_rate,
        row.points, row.tier_name, row.last_synced_at
      )
      .run();

    if (referrerWallet) {
      await db
        .prepare('UPDATE referrals SET referred_volume_usd = ?, kickback_earned_usd = ? WHERE referee_wallet = ?')
        .bind(row.volume_all, kickbackUsd, clean)
        .run();
    }
  } else {
    memoryStore.traders.set(clean, row);
    if (referrerWallet && memoryStore.referrals.has(clean)) {
      const r = memoryStore.referrals.get(clean);
      memoryStore.referrals.set(clean, { ...r, referred_volume_usd: row.volume_all, kickback_earned_usd: kickbackUsd });
    }
  }

  return formatTraderEntry(row);
}

function formatTraderEntry(row, rank = null) {
  return {
    ...(rank !== null ? { rank } : {}),
    wallet: row.wallet,
    handle: row.handle || '',
    volume24h: Number(row.volume_24h || 0),
    volume7d: Number(row.volume_7d || 0),
    volume30d: Number(row.volume_30d || 0),
    volumeAll: Number(row.volume_all || 0),
    pnl24h: Number(row.pnl_24h || 0),
    pnl7d: Number(row.pnl_7d || 0),
    pnl30d: Number(row.pnl_30d || 0),
    pnlAll: Number(row.pnl_all || 0),
    equityUsd: Number(row.equity_usd || 0),
    roiPct: Number(row.roi_pct || 0),
    tradesCount: Number(row.trades_count || 0),
    winRate: Number(row.win_rate || 0),
    points: Number(row.points || 0),
    tierName: row.tier_name || 'Bronze',
    lastSyncedAt: Number(row.last_synced_at || 0)
  };
}

export async function getLeaderboard(env = {}, { window = '7d', sort = 'points', wallet = '', limit = 50 } = {}) {
  const cfg = await getPlatformConfig(env);
  const wKey = window === '24h' ? '24h' : window === '30d' ? '30d' : window === 'all' ? 'all' : '7d';
  const volCol = wKey === '24h' ? 'volume_24h' : wKey === '30d' ? 'volume_30d' : wKey === 'all' ? 'volume_all' : 'volume_7d';
  const pnlCol = wKey === '24h' ? 'pnl_24h' : wKey === '30d' ? 'pnl_30d' : wKey === 'all' ? 'pnl_all' : 'pnl_7d';
  const safeLimit = Math.min(100, Math.max(10, Number(limit || 50)));

  const db = getDb(env);
  let rows = [];
  if (db) {
    await ensureD1Schema(db);
    const res = await db.prepare('SELECT * FROM trader_stats ORDER BY points DESC LIMIT 500').all();
    rows = Array.isArray(res?.results) ? res.results : [];
  } else {
    rows = Array.from(memoryStore.traders.values());
  }

  const sorted = [...rows].sort((a, b) => {
    if (sort === 'pnl') return Number(b[pnlCol] || 0) - Number(a[pnlCol] || 0);
    if (sort === 'roi') return Number(b.roi_pct || 0) - Number(a.roi_pct || 0);
    if (sort === 'volume') return Number(b[volCol] || 0) - Number(a[volCol] || 0);
    return Number(b.points || 0) - Number(a.points || 0);
  });

  const ranked = sorted.map((r, i) => ({
    ...formatTraderEntry(r, i + 1),
    windowVolume: Number(r[volCol] || 0),
    windowPnl: Number(r[pnlCol] || 0)
  }));

  const cleanWallet = String(wallet || '').trim();
  const me = cleanWallet ? ranked.find((r) => r.wallet === cleanWallet) || null : null;

  return {
    ok: true,
    seasonName: cfg.seasonName,
    window: wKey,
    sort,
    storageMode: cfg.storageMode,
    totalTraders: ranked.length,
    traders: ranked.slice(0, safeLimit),
    me
  };
}

export async function listFeedPosts(
  env = {},
  { marketId = '', parentId = '', wallet = '', sort = 'latest', verifiedOnly = false, limit = 30 } = {}
) {
  const cleanMarket = String(marketId || '').trim().toUpperCase();
  const cleanParent = String(parentId || '').trim();
  const cleanWallet = String(wallet || '').trim();
  const safeLimit = Math.min(100, Math.max(5, Number(limit || 30)));

  const db = getDb(env);
  let posts = [];
  let likedSet = new Set();
  const tierByAuthor = new Map();

  if (db) {
    await ensureD1Schema(db);
    const clauses = ['parent_id = ?'];
    const binds = [cleanParent];
    if (cleanMarket) {
      clauses.push('market_id = ?');
      binds.push(cleanMarket);
    }
    if (verifiedOnly) {
      clauses.push("verified_position_json != ''");
    }
    const orderSql = sort === 'top' ? 'likes_count DESC, created_at DESC' : 'created_at DESC';
    const sql = `SELECT * FROM feed_posts WHERE ${clauses.join(' AND ')} ORDER BY ${orderSql} LIMIT ?`;
    const res = await db.prepare(sql).bind(...binds, safeLimit).all();
    posts = Array.isArray(res?.results) ? res.results : [];

    if (cleanWallet && posts.length > 0) {
      const likeRes = await db
        .prepare('SELECT post_id FROM feed_likes WHERE wallet = ?')
        .bind(cleanWallet)
        .all();
      for (const lr of likeRes?.results || []) {
        likedSet.add(lr.post_id);
      }
    }
    const tierRes = await db.prepare('SELECT wallet, tier_name FROM trader_stats').all();
    for (const tr of tierRes?.results || []) {
      tierByAuthor.set(tr.wallet, tr.tier_name || 'Bronze');
    }
  } else {
    posts = Array.from(memoryStore.posts.values()).filter((p) => {
      if (p.parent_id !== cleanParent) return false;
      if (cleanMarket && p.market_id !== cleanMarket) return false;
      if (verifiedOnly && !p.verified_position_json) return false;
      return true;
    });
    posts.sort((a, b) =>
      sort === 'top'
        ? (b.likes_count - a.likes_count) || (b.created_at - a.created_at)
        : b.created_at - a.created_at
    );
    posts = posts.slice(0, safeLimit);
    if (cleanWallet) {
      for (const p of posts) {
        if (memoryStore.likes.has(`${p.id}:${cleanWallet}`)) likedSet.add(p.id);
      }
    }
    for (const [w, tr] of memoryStore.traders.entries()) {
      tierByAuthor.set(w, tr.tier_name || 'Bronze');
    }
  }

  return {
    ok: true,
    posts: posts.map((p) => {
      let verifiedPosition = null;
      if (p.verified_position_json) {
        try {
          verifiedPosition = JSON.parse(p.verified_position_json);
        } catch {
          verifiedPosition = null;
        }
      }
      return {
        id: p.id,
        authorWallet: p.author_wallet,
        authorHandle: p.author_handle || '',
        authorTier: tierByAuthor.get(p.author_wallet) || 'Bronze',
        marketId: p.market_id,
        side: p.side,
        leverage: Number(p.leverage || 1),
        body: p.body,
        parentId: p.parent_id || '',
        verifiedPosition,
        likesCount: Number(p.likes_count || 0),
        repliesCount: Number(p.replies_count || 0),
        likedByMe: likedSet.has(p.id),
        createdAt: Number(p.created_at || 0)
      };
    })
  };
}

export async function createFeedPost(
  env = {},
  { wallet, handle = '', marketId = 'SOL-PERP', side = 'NEUTRAL', leverage = 1, body = '', parentId = '', attachPositionMarketId = '' }
) {
  const cleanWallet = String(wallet || '').trim();
  if (!isValidSolanaPubkey(cleanWallet)) {
    throw makeHttpError('Valid wallet is required to post.', 400);
  }
  const cleanBody = String(body || '').trim();
  if (cleanBody.length < 2 || cleanBody.length > 500) {
    throw makeHttpError('Post body must be between 2 and 500 characters.', 400);
  }

  const now = Date.now();
  const rateArr = (memoryStore.postRates.get(cleanWallet) || []).filter((ts) => now - ts < 60_000);
  if (rateArr.length >= 12) {
    throw makeHttpError('Posting rate limit exceeded. Wait a moment before posting again.', 429);
  }
  rateArr.push(now);
  memoryStore.postRates.set(cleanWallet, rateArr);

  const m = findMarket(marketId);
  const spotTok = !m ? findSpotToken(String(marketId || '').replace(/-SPOT$/i, '')) : null;
  const cleanMarketId = m?.id || (spotTok ? `${spotTok.symbol.toUpperCase()}-SPOT` : 'SOL-PERP');
  const cleanSide = side === 'LONG' || side === 'SHORT' ? side : 'NEUTRAL';
  const cleanLev = Number(clampNum(leverage, 1, 100, 1).toFixed(1));
  const cleanHandle = String(handle || '').trim().slice(0, 28);
  const cleanParentId = String(parentId || '').trim();

  let verifiedPosJson = '';
  const attachMarket = String(attachPositionMarketId || '').trim().toUpperCase();
  if (attachMarket) {
    const snap = await fetchPacificaAccountSnapshot(cleanWallet, {
      apiUrl: env?.PACIFICA_API_URL,
      timeoutMs: 5000
    });
    const matched = (snap?.positions || []).find((p) => String(p.marketId).toUpperCase() === attachMarket);
    if (!matched) {
      throw makeHttpError(`No live Cross-Margin position found on ${attachMarket} to verify.`, 400);
    }
    verifiedPosJson = JSON.stringify({
      marketId: matched.marketId,
      pair: matched.pair || matched.marketId,
      side: matched.side,
      leverage: Number(matched.leverage || 1),
      entryPrice: Number(matched.entryPrice || 0),
      sizeUsd: Number(matched.notionalUsd || 0),
      unrealizedPnl: Number(matched.unrealizedPnl || 0)
    });
  }

  const postId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `post-${now}-${Math.random().toString(16).slice(2, 10)}`;

  const row = {
    id: postId,
    author_wallet: cleanWallet,
    author_handle: cleanHandle,
    market_id: cleanMarketId,
    side: cleanSide,
    leverage: cleanLev,
    body: cleanBody,
    parent_id: cleanParentId,
    verified_position_json: verifiedPosJson,
    likes_count: 0,
    replies_count: 0,
    created_at: now
  };

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare(
        `INSERT INTO feed_posts (
          id, author_wallet, author_handle, market_id, side, leverage, body,
          parent_id, verified_position_json, likes_count, replies_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
      )
      .bind(
        row.id,
        row.author_wallet,
        row.author_handle,
        row.market_id,
        row.side,
        row.leverage,
        row.body,
        row.parent_id,
        row.verified_position_json,
        row.created_at
      )
      .run();
    if (cleanParentId) {
      await db
        .prepare('UPDATE feed_posts SET replies_count = replies_count + 1 WHERE id = ?')
        .bind(cleanParentId)
        .run();
    }
  } else {
    memoryStore.posts.set(row.id, row);
    if (cleanParentId && memoryStore.posts.has(cleanParentId)) {
      const parent = memoryStore.posts.get(cleanParentId);
      memoryStore.posts.set(cleanParentId, { ...parent, replies_count: Number(parent.replies_count || 0) + 1 });
    }
  }

  return {
    ok: true,
    post: {
      id: row.id,
      authorWallet: row.author_wallet,
      authorHandle: row.author_handle,
      authorTier: 'Bronze',
      marketId: row.market_id,
      side: row.side,
      leverage: row.leverage,
      body: row.body,
      parentId: row.parent_id,
      verifiedPosition: verifiedPosJson ? JSON.parse(verifiedPosJson) : null,
      likesCount: 0,
      repliesCount: 0,
      likedByMe: false,
      createdAt: row.created_at
    }
  };
}

export async function toggleFeedLike(env = {}, { wallet, postId }) {
  const cleanWallet = String(wallet || '').trim();
  const cleanPostId = String(postId || '').trim();
  if (!isValidSolanaPubkey(cleanWallet) || !cleanPostId) {
    throw makeHttpError('Wallet and postId are required.', 400);
  }

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    const existingPost = await db.prepare('SELECT id, likes_count FROM feed_posts WHERE id = ?').bind(cleanPostId).first();
    if (!existingPost) throw makeHttpError('Post not found.', 404);
    const liked = await db
      .prepare('SELECT 1 AS ok FROM feed_likes WHERE post_id = ? AND wallet = ?')
      .bind(cleanPostId, cleanWallet)
      .first();
    if (liked) {
      await db.prepare('DELETE FROM feed_likes WHERE post_id = ? AND wallet = ?').bind(cleanPostId, cleanWallet).run();
      await db.prepare('UPDATE feed_posts SET likes_count = MAX(0, likes_count - 1) WHERE id = ?').bind(cleanPostId).run();
      return { ok: true, postId: cleanPostId, liked: false, likesCount: Math.max(0, Number(existingPost.likes_count || 1) - 1) };
    }
    await db.prepare('INSERT INTO feed_likes (post_id, wallet, created_at) VALUES (?, ?, ?)').bind(cleanPostId, cleanWallet, Date.now()).run();
    await db.prepare('UPDATE feed_posts SET likes_count = likes_count + 1 WHERE id = ?').bind(cleanPostId).run();
    return { ok: true, postId: cleanPostId, liked: true, likesCount: Number(existingPost.likes_count || 0) + 1 };
  }

  const post = memoryStore.posts.get(cleanPostId);
  if (!post) throw makeHttpError('Post not found.', 404);
  const key = `${cleanPostId}:${cleanWallet}`;
  if (memoryStore.likes.has(key)) {
    memoryStore.likes.delete(key);
    const likesCount = Math.max(0, Number(post.likes_count || 1) - 1);
    memoryStore.posts.set(cleanPostId, { ...post, likes_count: likesCount });
    return { ok: true, postId: cleanPostId, liked: false, likesCount };
  }
  memoryStore.likes.add(key);
  const likesCount = Number(post.likes_count || 0) + 1;
  memoryStore.posts.set(cleanPostId, { ...post, likes_count: likesCount });
  return { ok: true, postId: cleanPostId, liked: true, likesCount };
}

export async function deleteFeedPost(env = {}, { wallet, postId, isAdmin = false }) {
  const cleanWallet = String(wallet || '').trim();
  const cleanPostId = String(postId || '').trim();
  if (!cleanPostId) throw makeHttpError('postId is required.', 400);

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    const post = await db.prepare('SELECT id, author_wallet, parent_id FROM feed_posts WHERE id = ?').bind(cleanPostId).first();
    if (!post) throw makeHttpError('Post not found.', 404);
    if (post.author_wallet !== cleanWallet && !isAdmin) {
      throw makeHttpError('Only the author or an admin can delete this post.', 403);
    }
    await db.prepare('DELETE FROM feed_posts WHERE id = ? OR parent_id = ?').bind(cleanPostId, cleanPostId).run();
    await db.prepare('DELETE FROM feed_likes WHERE post_id = ?').bind(cleanPostId).run();
    if (post.parent_id) {
      await db.prepare('UPDATE feed_posts SET replies_count = MAX(0, replies_count - 1) WHERE id = ?').bind(post.parent_id).run();
    }
    return { ok: true, deletedId: cleanPostId };
  }

  const post = memoryStore.posts.get(cleanPostId);
  if (!post) throw makeHttpError('Post not found.', 404);
  if (post.author_wallet !== cleanWallet && !isAdmin) {
    throw makeHttpError('Only the author or an admin can delete this post.', 403);
  }
  memoryStore.posts.delete(cleanPostId);
  for (const [id, p] of memoryStore.posts.entries()) {
    if (p.parent_id === cleanPostId) memoryStore.posts.delete(id);
  }
  if (post.parent_id && memoryStore.posts.has(post.parent_id)) {
    const parent = memoryStore.posts.get(post.parent_id);
    memoryStore.posts.set(post.parent_id, { ...parent, replies_count: Math.max(0, Number(parent.replies_count || 1) - 1) });
  }
  return { ok: true, deletedId: cleanPostId };
}

export async function getAdminOverview(env = {}) {
  const [cfg, compliancePolicy] = await Promise.all([getPlatformConfig(env), getCompliancePolicy(env)]);
  const db = getDb(env);
  let tradersCount = 0;
  let totalVolumeUsd = 0;
  let referralsCount = 0;
  let postsCount = 0;
  let accountsCount = 0;
  let verifiedAccountsCount = 0;

  if (db) {
    await ensureD1Schema(db);
    const [tRow, rRow, pRow, aRow] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(volume_all), 0) AS vol FROM trader_stats').first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM referrals').first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM feed_posts').first(),
      db
        .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(CASE WHEN kyc_tier >= 1 AND kyc_status = 'approved' THEN 1 ELSE 0 END), 0) AS ver FROM accounts")
        .first()
    ]);
    tradersCount = Number(tRow?.cnt || 0);
    totalVolumeUsd = Number(tRow?.vol || 0);
    referralsCount = Number(rRow?.cnt || 0);
    postsCount = Number(pRow?.cnt || 0);
    accountsCount = Number(aRow?.cnt || 0);
    verifiedAccountsCount = Number(aRow?.ver || 0);
  } else {
    tradersCount = memoryStore.traders.size;
    for (const t of memoryStore.traders.values()) totalVolumeUsd += Number(t.volume_all || 0);
    referralsCount = memoryStore.referrals.size;
    postsCount = memoryStore.posts.size;
    accountsCount = memoryStore.accounts.size;
    for (const a of memoryStore.accounts.values()) {
      if (Number(a.kyc_tier || 0) >= 1 && a.kyc_status === 'approved') verifiedAccountsCount++;
    }
  }

  const fallbackEnvCount = String(env?.SOLANA_FALLBACK_RPC_URLS || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((u) => /^https?:\/\//i.test(u)).length;

  return {
    ok: true,
    storageMode: cfg.storageMode,
    stats: {
      tradersCount,
      totalVolumeUsd: Number(totalVolumeUsd.toFixed(2)),
      referralsCount,
      postsCount,
      accountsCount,
      verifiedAccountsCount
    },
    infrastructure: {
      cluster: String(env?.KATZ_CLUSTER || env?.VITE_SOLANA_CLUSTER || 'mainnet-beta').trim() || 'mainnet-beta',
      d1Bound: Boolean(db),
      heliusConfigured: Boolean(String(env?.HELIUS_API_KEY || env?.HELIUS_RPC_URL || '').trim()),
      orbitflareConfigured: Boolean(String(env?.ORBITFLARE_RPC_URL || env?.ORBITFLARE_API_KEY || '').trim()),
      fallbackRpcsCount: 2 + fallbackEnvCount,
      jupiterKeyConfigured: Boolean(String(env?.JUPITER_API_KEY || '').trim()),
      swapFeeConfigured: Boolean(cfg.swapFeeWallet),
      builderCodeConfigured: Boolean(cfg.builderCode),
      kycWebhookConfigured: Boolean(String(env?.KATZ_KYC_WEBHOOK_SECRET || '').trim())
    },
    config: cfg,
    compliancePolicy
  };
}

// ---------------------------------------------------------------------------
// Unified DeFi-First -> CeDeFi / KYC-Ready Account & Policy Engine
// ---------------------------------------------------------------------------

function makeUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function generateSessionSecretHex() {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function getReqHeaderValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return String(headers.get(name) || '').trim();
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v !== undefined && v !== null) {
      return Array.isArray(v) ? String(v[0] || '').trim() : String(v).trim();
    }
  }
  return '';
}

function sanitizeProductsPolicy(rawProducts) {
  const out = {};
  for (const [key, def] of Object.entries(DEFAULT_COMPLIANCE_POLICY.products)) {
    const incoming = rawProducts && typeof rawProducts === 'object' ? rawProducts[key] : null;
    out[key] = {
      label: String(incoming?.label || def.label).trim().slice(0, 60) || def.label,
      minKycTier: Math.round(clampNum(incoming?.minKycTier ?? def.minKycTier, 0, 2, def.minKycTier))
    };
  }
  return out;
}

function sanitizeCountryList(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '')
        .split(/[\s,;]+/)
        .filter(Boolean);
  return Array.from(
    new Set(
      list
        .map((c) => String(c || '').trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c))
    )
  ).slice(0, 64);
}

export async function getCompliancePolicy(env = {}) {
  const db = getDb(env);
  let row = null;
  if (db) {
    await ensureD1Schema(db);
    row = await db.prepare('SELECT * FROM compliance_policy WHERE id = 1').first();
  } else {
    row = memoryStore.compliancePolicy;
  }
  if (!row) {
    return {
      ...DEFAULT_COMPLIANCE_POLICY,
      products: sanitizeProductsPolicy(DEFAULT_COMPLIANCE_POLICY.products)
    };
  }
  let blockedCountries = [];
  let products = DEFAULT_COMPLIANCE_POLICY.products;
  try {
    blockedCountries = sanitizeCountryList(
      typeof row.blocked_countries_json === 'string'
        ? JSON.parse(row.blocked_countries_json)
        : row.blockedCountries
    );
  } catch {}
  try {
    products = sanitizeProductsPolicy(
      typeof row.products_json === 'string' ? JSON.parse(row.products_json) : row.products
    );
  } catch {
    products = sanitizeProductsPolicy(DEFAULT_COMPLIANCE_POLICY.products);
  }

  return {
    mode: row.mode === 'hybrid_cedefi' ? 'hybrid_cedefi' : 'defi_open',
    kycProvider: ['sumsub', 'persona', 'civic', 'sas'].includes(row.kyc_provider) ? row.kyc_provider : 'none',
    sasIssuerPubkey: String(row.sas_issuer_pubkey || ''),
    blockedCountries,
    products,
    updatedBy: String(row.updated_by || ''),
    updatedAt: Number(row.updated_at || 0)
  };
}

export async function saveCompliancePolicy(env = {}, updates = {}, adminWallet = '') {
  if (!isAdminWallet(adminWallet, env)) {
    throw makeHttpError('Wallet is not authorized as a Katz platform admin.', 403);
  }
  const current = await getCompliancePolicy(env);
  const nextMode = updates.mode === 'hybrid_cedefi' ? 'hybrid_cedefi' : updates.mode === 'defi_open' ? 'defi_open' : current.mode;
  const rawProv = String(updates.kycProvider ?? current.kycProvider).toLowerCase();
  const nextProvider = ['none', 'sumsub', 'persona', 'civic', 'sas'].includes(rawProv) ? rawProv : current.kycProvider;
  const nextSasIssuer = updates.sasIssuerPubkey !== undefined ? String(updates.sasIssuerPubkey || '').trim() : current.sasIssuerPubkey;
  if (nextSasIssuer && !isValidSolanaPubkey(nextSasIssuer)) {
    throw makeHttpError('SAS issuer must be a valid Solana public key.', 400);
  }
  const nextBlocked =
    updates.blockedCountries !== undefined
      ? sanitizeCountryList(updates.blockedCountries)
      : current.blockedCountries;
  const mergedProducts = updates.products && typeof updates.products === 'object'
    ? { ...current.products, ...updates.products }
    : current.products;
  const nextProducts = sanitizeProductsPolicy(mergedProducts);
  const now = Date.now();

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare(
        `INSERT INTO compliance_policy (
          id, mode, kyc_provider, sas_issuer_pubkey, blocked_countries_json, products_json, updated_by, updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          mode = excluded.mode,
          kyc_provider = excluded.kyc_provider,
          sas_issuer_pubkey = excluded.sas_issuer_pubkey,
          blocked_countries_json = excluded.blocked_countries_json,
          products_json = excluded.products_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`
      )
      .bind(
        nextMode,
        nextProvider,
        nextSasIssuer,
        JSON.stringify(nextBlocked),
        JSON.stringify(nextProducts),
        adminWallet,
        now
      )
      .run();
  } else {
    memoryStore.compliancePolicy = {
      mode: nextMode,
      kyc_provider: nextProvider,
      sas_issuer_pubkey: nextSasIssuer,
      blocked_countries_json: JSON.stringify(nextBlocked),
      products_json: JSON.stringify(nextProducts),
      updated_by: adminWallet,
      updated_at: now
    };
  }
  return getCompliancePolicy(env);
}

async function appendAuditEvent(env, { accountId, wallet = '', eventType, metadata = {} }) {
  if (!accountId || !eventType) return;
  const id = `evt_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();
  const metaStr = JSON.stringify(metadata || {}).slice(0, 1000);
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare('INSERT INTO account_audit_log (id, account_id, wallet, event_type, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, accountId, wallet, eventType, metaStr, now)
      .run();
  } else {
    memoryStore.auditLogs.push({
      id,
      account_id: accountId,
      wallet,
      event_type: eventType,
      metadata_json: metaStr,
      created_at: now
    });
  }
}

async function listAccountWalletsByMemberWallet(env, wallet) {
  const clean = String(wallet || '').trim();
  if (!isValidSolanaPubkey(clean)) return [];
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    const link = await db
      .prepare('SELECT account_id FROM account_wallets WHERE wallet = ? AND revoked_at = 0')
      .bind(clean)
      .first();
    if (!link?.account_id) return [];
    const rows = await db
      .prepare('SELECT * FROM account_wallets WHERE account_id = ? AND revoked_at = 0 ORDER BY is_primary DESC, verified_at ASC')
      .bind(link.account_id)
      .all();
    return Array.isArray(rows?.results) ? rows.results : [];
  }
  const link = memoryStore.accountWallets.get(clean);
  if (!link || Number(link.revoked_at || 0) > 0) return [];
  const out = [];
  for (const row of memoryStore.accountWallets.values()) {
    if (row.account_id === link.account_id && Number(row.revoked_at || 0) === 0) out.push(row);
  }
  return out.sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.verified_at - b.verified_at);
}

function formatAccountRow(row) {
  if (!row) return null;
  return {
    accountId: row.account_id,
    primaryWallet: row.primary_wallet,
    handle: row.handle || '',
    accountMode: row.account_mode || 'defi',
    kycTier: Number(row.kyc_tier || 0),
    kycStatus: row.kyc_status || 'none',
    jurisdictionCountry: row.jurisdiction_country || '',
    complianceProvider: row.compliance_provider || 'none',
    attestationPda: row.attestation_pda || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0)
  };
}

export async function ensureAccountForWallet(env = {}, wallet = '') {
  const clean = String(wallet || '').trim();
  if (!isValidSolanaPubkey(clean)) {
    throw makeHttpError('Valid Solana wallet address is required.', 400);
  }
  const db = getDb(env);
  const now = Date.now();

  if (db) {
    await ensureD1Schema(db);
    const walletRow = await db
      .prepare('SELECT * FROM account_wallets WHERE wallet = ? AND revoked_at = 0')
      .bind(clean)
      .first();
    if (walletRow?.account_id) {
      const acct = await db.prepare('SELECT * FROM accounts WHERE account_id = ?').bind(walletRow.account_id).first();
      if (acct) return formatAccountRow(acct);
    }
    const existingPrimary = await db.prepare('SELECT * FROM accounts WHERE primary_wallet = ?').bind(clean).first();
    if (existingPrimary) return formatAccountRow(existingPrimary);

    const accountId = `acct_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
    const trader = await getTraderRow(env, clean);
    const handle = String(trader?.handle || '').trim();
    await db
      .prepare(
        `INSERT INTO accounts (
          account_id, primary_wallet, handle, account_mode, kyc_tier, kyc_status,
          jurisdiction_country, compliance_provider, attestation_pda, created_at, updated_at
        ) VALUES (?, ?, ?, 'defi', 0, 'none', '', 'none', '', ?, ?)`
      )
      .bind(accountId, clean, handle, now, now)
      .run();
    await db
      .prepare(
        `INSERT INTO account_wallets (wallet, account_id, chain, custody_type, label, is_primary, verified_at, revoked_at)
         VALUES (?, ?, 'solana', 'self_custody', 'Primary Wallet', 1, ?, 0)
         ON CONFLICT(wallet) DO UPDATE SET account_id = excluded.account_id, is_primary = 1, revoked_at = 0`
      )
      .bind(clean, accountId, now)
      .run();
    const idKey = `id_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
    await db
      .prepare(
        `INSERT OR IGNORE INTO auth_identities (id, account_id, provider, provider_subject, verified_at, created_at)
         VALUES (?, ?, 'solana_siws', ?, ?, ?)`
      )
      .bind(idKey, accountId, clean, now, now)
      .run();
    await appendAuditEvent(env, {
      accountId,
      wallet: clean,
      eventType: 'account_created',
      metadata: { mode: 'defi', custodyType: 'self_custody' }
    });
    const created = await db.prepare('SELECT * FROM accounts WHERE account_id = ?').bind(accountId).first();
    return formatAccountRow(created);
  }

  const memWallet = memoryStore.accountWallets.get(clean);
  if (memWallet && Number(memWallet.revoked_at || 0) === 0 && memoryStore.accounts.has(memWallet.account_id)) {
    return formatAccountRow(memoryStore.accounts.get(memWallet.account_id));
  }
  for (const a of memoryStore.accounts.values()) {
    if (a.primary_wallet === clean) return formatAccountRow(a);
  }
  const accountId = `acct_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
  const trader = memoryStore.traders.get(clean);
  const row = {
    account_id: accountId,
    primary_wallet: clean,
    handle: String(trader?.handle || '').trim(),
    account_mode: 'defi',
    kyc_tier: 0,
    kyc_status: 'none',
    jurisdiction_country: '',
    compliance_provider: 'none',
    attestation_pda: '',
    created_at: now,
    updated_at: now
  };
  memoryStore.accounts.set(accountId, row);
  memoryStore.accountWallets.set(clean, {
    wallet: clean,
    account_id: accountId,
    chain: 'solana',
    custody_type: 'self_custody',
    label: 'Primary Wallet',
    is_primary: 1,
    verified_at: now,
    revoked_at: 0
  });
  memoryStore.authIdentities.set(`solana_siws:${clean}`, {
    id: `id_${makeUuid().replace(/-/g, '').slice(0, 16)}`,
    account_id: accountId,
    provider: 'solana_siws',
    provider_subject: clean,
    verified_at: now,
    created_at: now
  });
  await appendAuditEvent(env, {
    accountId,
    wallet: clean,
    eventType: 'account_created',
    metadata: { mode: 'defi', custodyType: 'self_custody' }
  });
  return formatAccountRow(row);
}

export async function verifySessionToken(env = {}, authHeader = '') {
  const raw = String(authHeader || '').trim();
  const match = raw.match(/^Bearer\s+([A-Za-z0-9._-]+)$/i);
  if (!match) return null;
  const token = match[1];
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    const row = await db
      .prepare('SELECT * FROM account_sessions WHERE token_hash = ?')
      .bind(tokenHash)
      .first();
    if (!row || Number(row.revoked_at || 0) > 0 || Number(row.expires_at || 0) <= now) {
      return null;
    }
    return {
      tokenHash,
      accountId: row.account_id,
      wallet: row.wallet,
      expiresAt: Number(row.expires_at)
    };
  }
  const row = memoryStore.accountSessions.get(tokenHash);
  if (!row || Number(row.revoked_at || 0) > 0 || Number(row.expires_at || 0) <= now) {
    return null;
  }
  return {
    tokenHash,
    accountId: row.account_id,
    wallet: row.wallet,
    expiresAt: Number(row.expires_at)
  };
}

export async function createSiwsSession(env = {}, { wallet, timestamp, signature, payload = {} } = {}) {
  const verifiedWallet = await verifySignedWalletAction({
    wallet,
    action: 'siws_login',
    timestamp,
    signature,
    payload: payload || {}
  });
  const account = await ensureAccountForWallet(env, verifiedWallet);
  const sessionToken = generateSessionSecretHex();
  const tokenHash = await sha256Hex(sessionToken);
  const now = Date.now();
  const ttlMs = 7 * 86_400_000;
  const expiresAt = now + ttlMs;

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare('INSERT INTO account_sessions (token_hash, account_id, wallet, expires_at, revoked_at, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      .bind(tokenHash, account.accountId, verifiedWallet, expiresAt, now)
      .run();
  } else {
    memoryStore.accountSessions.set(tokenHash, {
      token_hash: tokenHash,
      account_id: account.accountId,
      wallet: verifiedWallet,
      expires_at: expiresAt,
      revoked_at: 0,
      created_at: now
    });
  }

  await appendAuditEvent(env, {
    accountId: account.accountId,
    wallet: verifiedWallet,
    eventType: 'session_created',
    metadata: { expiresAt }
  });

  return { ok: true, sessionToken, expiresAt, account };
}

export async function verifyAuthOrSignedAction(env = {}, { reqHeaders = {}, bodyJson = {}, action = '' } = {}) {
  const authHeader = getReqHeaderValue(reqHeaders, 'authorization');
  const session = await verifySessionToken(env, authHeader);
  if (session) {
    const requestedWallet = String(bodyJson?.wallet || '').trim();
    if (requestedWallet && requestedWallet !== session.wallet) {
      const wallets = await listAccountWalletsByMemberWallet(env, session.wallet);
      const belongs = wallets.some((w) => w.wallet === requestedWallet);
      if (!belongs) {
        throw makeHttpError('Session wallet does not match request wallet.', 403);
      }
      return { wallet: requestedWallet, accountId: session.accountId, via: 'session', tokenHash: session.tokenHash };
    }
    return { wallet: session.wallet, accountId: session.accountId, via: 'session', tokenHash: session.tokenHash };
  }

  const signedWallet = await verifySignedWalletAction({
    wallet: bodyJson?.wallet,
    action,
    timestamp: bodyJson?.timestamp,
    signature: bodyJson?.signature,
    payload: bodyJson?.payload || {}
  });
  const account = await ensureAccountForWallet(env, signedWallet);
  return { wallet: signedWallet, accountId: account.accountId, via: 'signature', tokenHash: null };
}

export async function revokeSiwsSession(env = {}, { reqHeaders = {}, bodyJson = {}, revokeAll = false } = {}) {
  const authHeader = getReqHeaderValue(reqHeaders, 'authorization');
  const session = await verifySessionToken(env, authHeader);
  let targetAccountId = session?.accountId || '';
  let targetWallet = session?.wallet || '';
  const targetHash = session?.tokenHash || '';

  if (!session) {
    const verified = await verifySignedWalletAction({
      wallet: bodyJson?.wallet,
      action: 'siws_revoke',
      timestamp: bodyJson?.timestamp,
      signature: bodyJson?.signature,
      payload: bodyJson?.payload || {}
    });
    const acct = await ensureAccountForWallet(env, verified);
    targetAccountId = acct.accountId;
    targetWallet = verified;
  }

  const now = Date.now();
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    if (revokeAll || !targetHash) {
      await db.prepare('UPDATE account_sessions SET revoked_at = ? WHERE account_id = ?').bind(now, targetAccountId).run();
    } else {
      await db.prepare('UPDATE account_sessions SET revoked_at = ? WHERE token_hash = ?').bind(now, targetHash).run();
    }
  } else {
    for (const [k, s] of memoryStore.accountSessions.entries()) {
      if ((revokeAll || !targetHash) && s.account_id === targetAccountId) {
        memoryStore.accountSessions.set(k, { ...s, revoked_at: now });
      } else if (k === targetHash) {
        memoryStore.accountSessions.set(k, { ...s, revoked_at: now });
      }
    }
  }

  await appendAuditEvent(env, {
    accountId: targetAccountId,
    wallet: targetWallet,
    eventType: 'session_revoked',
    metadata: { revokeAll: Boolean(revokeAll || !targetHash) }
  });

  return { ok: true, revoked: true };
}

export async function getAccountProfile(env = {}, wallet = '') {
  const clean = String(wallet || '').trim();
  if (!isValidSolanaPubkey(clean)) {
    throw makeHttpError('Valid wallet query parameter is required.', 400);
  }
  const account = await ensureAccountForWallet(env, clean);
  const db = getDb(env);
  let wallets = [];
  let identities = [];
  let attestations = [];
  let auditLog = [];

  if (db) {
    await ensureD1Schema(db);
    const [wRes, iRes, cRes, aRes] = await Promise.all([
      db.prepare('SELECT * FROM account_wallets WHERE account_id = ? AND revoked_at = 0 ORDER BY is_primary DESC, verified_at ASC').bind(account.accountId).all(),
      db.prepare('SELECT * FROM auth_identities WHERE account_id = ? ORDER BY created_at ASC').bind(account.accountId).all(),
      db.prepare('SELECT * FROM compliance_attestations WHERE account_id = ? ORDER BY updated_at DESC LIMIT 20').bind(account.accountId).all(),
      db.prepare('SELECT * FROM account_audit_log WHERE account_id = ? ORDER BY created_at DESC LIMIT 25').bind(account.accountId).all()
    ]);
    wallets = wRes?.results || [];
    identities = iRes?.results || [];
    attestations = cRes?.results || [];
    auditLog = aRes?.results || [];
  } else {
    for (const row of memoryStore.accountWallets.values()) {
      if (row.account_id === account.accountId && Number(row.revoked_at || 0) === 0) wallets.push(row);
    }
    wallets.sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.verified_at - b.verified_at);
    for (const row of memoryStore.authIdentities.values()) {
      if (row.account_id === account.accountId) identities.push(row);
    }
    for (const row of memoryStore.complianceAttestations.values()) {
      if (row.account_id === account.accountId) attestations.push(row);
    }
    attestations.sort((a, b) => b.updated_at - a.updated_at);
    auditLog = memoryStore.auditLogs
      .filter((l) => l.account_id === account.accountId)
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 25);
  }

  const [feeProfile, compliancePolicy] = await Promise.all([
    resolveUserFeeProfile(env, clean),
    getCompliancePolicy(env)
  ]);

  return {
    ok: true,
    account,
    wallets: wallets.map((w) => ({
      wallet: w.wallet,
      chain: w.chain || 'solana',
      custodyType: w.custody_type || 'self_custody',
      label: w.label || 'Wallet',
      isPrimary: Boolean(w.is_primary),
      verifiedAt: Number(w.verified_at || 0)
    })),
    identities: identities.map((i) => ({
      id: i.id,
      provider: i.provider,
      subject: i.provider_subject,
      verifiedAt: Number(i.verified_at || 0)
    })),
    attestations: attestations.map((c) => ({
      id: c.id,
      provider: c.provider,
      externalRefId: c.external_ref_id || '',
      tier: Number(c.tier || 0),
      status: c.status,
      jurisdictionCountry: c.jurisdiction_country || '',
      onchainAttestationPda: c.onchain_attestation_pda || '',
      issuedAt: Number(c.issued_at || 0),
      expiresAt: Number(c.expires_at || 0),
      updatedAt: Number(c.updated_at || 0)
    })),
    auditLog: auditLog.map((l) => {
      let metadata = {};
      try {
        metadata = JSON.parse(l.metadata_json || '{}');
      } catch {}
      return {
        id: l.id,
        wallet: l.wallet || '',
        eventType: l.event_type,
        metadata,
        createdAt: Number(l.created_at || 0)
      };
    }),
    feeProfile,
    compliancePolicy
  };
}

export async function updateAccountProfile(env = {}, { wallet, handle, jurisdictionCountry } = {}) {
  const account = await ensureAccountForWallet(env, wallet);
  const nextHandle =
    handle !== undefined ? String(handle || '').trim().slice(0, 28) : account.handle;
  const rawCountry = jurisdictionCountry !== undefined ? String(jurisdictionCountry || '').trim().toUpperCase() : account.jurisdictionCountry;
  const nextCountry = rawCountry === '' ? '' : /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : account.jurisdictionCountry;
  const now = Date.now();
  const db = getDb(env);

  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare('UPDATE accounts SET handle = ?, jurisdiction_country = ?, updated_at = ? WHERE account_id = ?')
      .bind(nextHandle, nextCountry, now, account.accountId)
      .run();
    if (handle !== undefined) {
      await db.prepare('UPDATE trader_stats SET handle = ? WHERE wallet = ?').bind(nextHandle, account.primaryWallet).run();
    }
  } else {
    const prev = memoryStore.accounts.get(account.accountId);
    if (prev) {
      memoryStore.accounts.set(account.accountId, {
        ...prev,
        handle: nextHandle,
        jurisdiction_country: nextCountry,
        updated_at: now
      });
    }
    if (handle !== undefined && memoryStore.traders.has(account.primaryWallet)) {
      const tr = memoryStore.traders.get(account.primaryWallet);
      memoryStore.traders.set(account.primaryWallet, { ...tr, handle: nextHandle });
    }
  }

  await appendAuditEvent(env, {
    accountId: account.accountId,
    wallet,
    eventType: 'profile_updated',
    metadata: { handle: nextHandle, jurisdictionCountry: nextCountry }
  });
  return getAccountProfile(env, wallet);
}

export async function linkSecondaryWallet(
  env = {},
  {
    primaryWallet,
    secondaryWallet,
    secondaryTimestamp,
    secondarySignature,
    label = 'Linked Wallet',
    custodyType = 'self_custody'
  } = {}
) {
  const cleanPrimary = String(primaryWallet || '').trim();
  const verifiedSecondary = await verifySignedWalletAction({
    wallet: secondaryWallet,
    action: 'link_wallet',
    timestamp: secondaryTimestamp,
    signature: secondarySignature,
    payload: { primaryWallet: cleanPrimary }
  });
  if (verifiedSecondary === cleanPrimary) {
    throw makeHttpError('Secondary wallet must be different from your primary wallet.', 400);
  }

  const account = await ensureAccountForWallet(env, cleanPrimary);
  const cleanLabel = String(label || 'Linked Wallet').trim().slice(0, 32) || 'Linked Wallet';
  const cleanCustody = custodyType === 'mpc_passkey' || custodyType === 'delegated' ? custodyType : 'self_custody';
  const now = Date.now();
  const db = getDb(env);

  if (db) {
    await ensureD1Schema(db);
    const existing = await db
      .prepare('SELECT * FROM account_wallets WHERE wallet = ? AND revoked_at = 0')
      .bind(verifiedSecondary)
      .first();
    if (existing && existing.account_id !== account.accountId) {
      throw makeHttpError('That wallet is already linked to another active account.', 409);
    }
    await db
      .prepare(
        `INSERT INTO account_wallets (wallet, account_id, chain, custody_type, label, is_primary, verified_at, revoked_at)
         VALUES (?, ?, 'solana', ?, ?, 0, ?, 0)
         ON CONFLICT(wallet) DO UPDATE SET account_id = excluded.account_id, custody_type = excluded.custody_type, label = excluded.label, is_primary = 0, verified_at = excluded.verified_at, revoked_at = 0`
      )
      .bind(verifiedSecondary, account.accountId, cleanCustody, cleanLabel, now)
      .run();
    const idKey = `id_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
    await db
      .prepare(
        `INSERT OR IGNORE INTO auth_identities (id, account_id, provider, provider_subject, verified_at, created_at)
         VALUES (?, ?, 'solana_siws', ?, ?, ?)`
      )
      .bind(idKey, account.accountId, verifiedSecondary, now, now)
      .run();
  } else {
    const existing = memoryStore.accountWallets.get(verifiedSecondary);
    if (existing && Number(existing.revoked_at || 0) === 0 && existing.account_id !== account.accountId) {
      throw makeHttpError('That wallet is already linked to another active account.', 409);
    }
    memoryStore.accountWallets.set(verifiedSecondary, {
      wallet: verifiedSecondary,
      account_id: account.accountId,
      chain: 'solana',
      custody_type: cleanCustody,
      label: cleanLabel,
      is_primary: 0,
      verified_at: now,
      revoked_at: 0
    });
    memoryStore.authIdentities.set(`solana_siws:${verifiedSecondary}`, {
      id: `id_${makeUuid().replace(/-/g, '').slice(0, 16)}`,
      account_id: account.accountId,
      provider: 'solana_siws',
      provider_subject: verifiedSecondary,
      verified_at: now,
      created_at: now
    });
  }

  await appendAuditEvent(env, {
    accountId: account.accountId,
    wallet: cleanPrimary,
    eventType: 'wallet_linked',
    metadata: { secondaryWallet: verifiedSecondary, label: cleanLabel, custodyType: cleanCustody }
  });
  return getAccountProfile(env, cleanPrimary);
}

export async function unlinkSecondaryWallet(env = {}, { wallet, targetWallet } = {}) {
  const account = await ensureAccountForWallet(env, wallet);
  const target = String(targetWallet || '').trim();
  if (!isValidSolanaPubkey(target)) {
    throw makeHttpError('Valid targetWallet is required.', 400);
  }
  if (target === account.primaryWallet) {
    throw makeHttpError('Primary account wallet cannot be unlinked.', 400);
  }
  const now = Date.now();
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare('UPDATE account_wallets SET revoked_at = ? WHERE account_id = ? AND wallet = ?')
      .bind(now, account.accountId, target)
      .run();
  } else {
    const prev = memoryStore.accountWallets.get(target);
    if (prev && prev.account_id === account.accountId) {
      memoryStore.accountWallets.set(target, { ...prev, revoked_at: now });
    }
  }
  await appendAuditEvent(env, {
    accountId: account.accountId,
    wallet,
    eventType: 'wallet_unlinked',
    metadata: { targetWallet: target }
  });
  return getAccountProfile(env, wallet);
}

export async function submitComplianceRequest(
  env = {},
  { wallet, provider = 'sas', targetTier = 1, jurisdictionCountry = '', attestationPda = '', externalRefId = '' } = {}
) {
  const account = await ensureAccountForWallet(env, wallet);
  const rawProv = String(provider || 'sas').toLowerCase();
  const cleanProv = ['sumsub', 'persona', 'civic', 'sas'].includes(rawProv) ? rawProv : 'sas';
  const cleanTier = Math.round(clampNum(targetTier, 1, 2, 1));
  const cleanCountry = String(jurisdictionCountry || '').trim().toUpperCase();
  if (cleanCountry && !/^[A-Z]{2}$/.test(cleanCountry)) {
    throw makeHttpError('jurisdictionCountry must be a 2-letter ISO code (e.g. SG, GB, US).', 400);
  }
  const cleanPda = String(attestationPda || '').trim();
  if (cleanPda && !isValidSolanaPubkey(cleanPda)) {
    throw makeHttpError('attestationPda must be a valid Solana address.', 400);
  }
  const cleanRef = String(externalRefId || '').trim().slice(0, 64);
  const id = `cmp_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare(
        `INSERT INTO compliance_attestations (
          id, account_id, provider, external_ref_id, tier, status,
          jurisdiction_country, onchain_attestation_pda, issued_at, expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, 0, 0, ?)`
      )
      .bind(id, account.accountId, cleanProv, cleanRef, cleanTier, cleanCountry, cleanPda, now)
      .run();
    await db
      .prepare(
        "UPDATE accounts SET kyc_status = ?, compliance_provider = ?, jurisdiction_country = COALESCE(NULLIF(?, ''), jurisdiction_country), attestation_pda = COALESCE(NULLIF(?, ''), attestation_pda), updated_at = ? WHERE account_id = ?"
      )
      .bind('pending', cleanProv, cleanCountry, cleanPda, now, account.accountId)
      .run();
  } else {
    memoryStore.complianceAttestations.set(id, {
      id,
      account_id: account.accountId,
      provider: cleanProv,
      external_ref_id: cleanRef,
      tier: cleanTier,
      status: 'pending',
      jurisdiction_country: cleanCountry,
      onchain_attestation_pda: cleanPda,
      issued_at: 0,
      expires_at: 0,
      updated_at: now
    });
    const prev = memoryStore.accounts.get(account.accountId);
    if (prev) {
      memoryStore.accounts.set(account.accountId, {
        ...prev,
        kyc_status: 'pending',
        compliance_provider: cleanProv,
        jurisdiction_country: cleanCountry || prev.jurisdiction_country,
        attestation_pda: cleanPda || prev.attestation_pda,
        updated_at: now
      });
    }
  }

  await appendAuditEvent(env, {
    accountId: account.accountId,
    wallet,
    eventType: 'compliance_requested',
    metadata: { provider: cleanProv, targetTier: cleanTier, attestationPda: cleanPda }
  });
  return getAccountProfile(env, wallet);
}

export async function applyComplianceDecision(
  env = {},
  {
    targetWallet,
    kycTier = 1,
    kycStatus = 'approved',
    provider = 'sas',
    jurisdictionCountry = '',
    attestationPda = '',
    externalRefId = '',
    actor = 'admin'
  } = {}
) {
  const account = await ensureAccountForWallet(env, targetWallet);
  const cleanTier = Math.round(clampNum(kycTier, 0, 2, 0));
  const cleanStatus = ['none', 'pending', 'approved', 'rejected'].includes(kycStatus) ? kycStatus : 'approved';
  const cleanProv = ['none', 'sumsub', 'persona', 'civic', 'sas'].includes(String(provider || '').toLowerCase())
    ? String(provider).toLowerCase()
    : 'sas';
  const cleanCountry = String(jurisdictionCountry || account.jurisdictionCountry || '').trim().toUpperCase();
  const cleanPda = String(attestationPda || '').trim();
  if (cleanPda && !isValidSolanaPubkey(cleanPda)) {
    throw makeHttpError('Invalid on-chain attestation PDA pubkey.', 400);
  }
  const now = Date.now();
  const nextMode = cleanTier >= 1 && cleanStatus === 'approved' ? 'cedefi' : 'defi';
  const db = getDb(env);

  if (db) {
    await ensureD1Schema(db);
    await db
      .prepare(
        `UPDATE accounts SET
          account_mode = ?, kyc_tier = ?, kyc_status = ?, compliance_provider = ?,
          jurisdiction_country = ?, attestation_pda = ?, updated_at = ?
         WHERE account_id = ?`
      )
      .bind(nextMode, cleanTier, cleanStatus, cleanProv, cleanCountry, cleanPda, now, account.accountId)
      .run();
    const cmpId = `cmp_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
    await db
      .prepare(
        `INSERT INTO compliance_attestations (
          id, account_id, provider, external_ref_id, tier, status,
          jurisdiction_country, onchain_attestation_pda, issued_at, expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        cmpId,
        account.accountId,
        cleanProv,
        String(externalRefId || '').slice(0, 64),
        cleanTier,
        cleanStatus,
        cleanCountry,
        cleanPda,
        cleanStatus === 'approved' ? now : 0,
        cleanStatus === 'approved' ? now + 365 * 86_400_000 : 0,
        now
      )
      .run();
  } else {
    const prev = memoryStore.accounts.get(account.accountId);
    if (prev) {
      memoryStore.accounts.set(account.accountId, {
        ...prev,
        account_mode: nextMode,
        kyc_tier: cleanTier,
        kyc_status: cleanStatus,
        compliance_provider: cleanProv,
        jurisdiction_country: cleanCountry,
        attestation_pda: cleanPda,
        updated_at: now
      });
    }
    const cmpId = `cmp_${makeUuid().replace(/-/g, '').slice(0, 16)}`;
    memoryStore.complianceAttestations.set(cmpId, {
      id: cmpId,
      account_id: account.accountId,
      provider: cleanProv,
      external_ref_id: String(externalRefId || '').slice(0, 64),
      tier: cleanTier,
      status: cleanStatus,
      jurisdiction_country: cleanCountry,
      onchain_attestation_pda: cleanPda,
      issued_at: cleanStatus === 'approved' ? now : 0,
      expires_at: cleanStatus === 'approved' ? now + 365 * 86_400_000 : 0,
      updated_at: now
    });
  }

  await appendAuditEvent(env, {
    accountId: account.accountId,
    wallet: targetWallet,
    eventType: 'compliance_updated',
    metadata: { actor, kycTier: cleanTier, kycStatus: cleanStatus, provider: cleanProv, attestationPda: cleanPda }
  });
  return getAccountProfile(env, targetWallet);
}

export async function adminUpdateAccountCompliance(env = {}, params = {}) {
  if (!isAdminWallet(params.adminWallet, env)) {
    throw makeHttpError('Wallet is not authorized as a Katz platform admin.', 403);
  }
  return applyComplianceDecision(env, { ...params, actor: `admin:${params.adminWallet}` });
}

function timingSafeEqualHex(aHex, bHex) {
  const a = String(aHex || '').trim().toLowerCase().replace(/^sha256=/, '');
  const b = String(bHex || '').trim().toLowerCase().replace(/^sha256=/, '');
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function processComplianceWebhook(env = {}, { rawBody = '', signatureHeader = '' } = {}) {
  const secret = String(env?.KATZ_KYC_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    throw makeHttpError('KATZ_KYC_WEBHOOK_SECRET is not configured on this server.', 503);
  }
  if (!signatureHeader) {
    throw makeHttpError('Missing compliance webhook HMAC signature.', 401);
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const macBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(macBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  if (!timingSafeEqualHex(expectedHex, signatureHeader)) {
    throw makeHttpError('Invalid compliance webhook HMAC signature.', 401);
  }

  let body;
  try {
    body = JSON.parse(rawBody || '{}');
  } catch {
    throw makeHttpError('Malformed JSON webhook payload.', 400);
  }
  const wallet = String(body.wallet || body.externalUserId || '').trim();
  if (!isValidSolanaPubkey(wallet)) {
    throw makeHttpError('Webhook payload must identify a valid Solana wallet.', 400);
  }
  return applyComplianceDecision(env, {
    targetWallet: wallet,
    kycTier: body.kycTier ?? body.tier ?? 1,
    kycStatus: body.kycStatus ?? body.status ?? 'approved',
    provider: body.provider ?? 'sumsub',
    jurisdictionCountry: body.jurisdictionCountry ?? body.country ?? '',
    attestationPda: body.attestationPda ?? body.onchainAttestationPda ?? '',
    externalRefId: body.externalRefId ?? body.applicantId ?? '',
    actor: `webhook:${body.provider || 'kyc'}`
  });
}

export async function checkProductCompliance(env = {}, { wallet = '', productKey = 'crypto_spot', countryHeader = '' } = {}) {
  const policy = await getCompliancePolicy(env);
  const spec = policy.products[productKey] || DEFAULT_COMPLIANCE_POLICY.products[productKey] || { label: productKey, minKycTier: 0 };
  const requiredTier = Number(spec.minKycTier || 0);

  let account = null;
  if (wallet && isValidSolanaPubkey(wallet)) {
    account = await ensureAccountForWallet(env, wallet);
  }

  const resolvedCountry = String(account?.jurisdictionCountry || countryHeader || '').trim().toUpperCase();
  if (resolvedCountry && policy.blockedCountries.includes(resolvedCountry)) {
    throw makeHttpError(`${spec.label} is unavailable in restricted jurisdiction (${resolvedCountry}).`, 403);
  }

  const currentTier = account?.kycStatus === 'approved' ? Number(account.kycTier || 0) : 0;
  if (requiredTier > 0 && currentTier < requiredTier) {
    throw makeHttpError(
      `${spec.label} requires Verification Tier ${requiredTier} (${policy.kycProvider === 'none' ? 'CeDeFi KYC' : policy.kycProvider.toUpperCase()}). Complete verification in Account.`,
      403
    );
  }

  return {
    allowed: true,
    mode: policy.mode,
    productKey,
    requiredTier,
    currentTier,
    jurisdictionCountry: resolvedCountry
  };
}
