import {
  base58ToBytes,
  fetchPacificaAccountSnapshot,
  fetchPacificaBuilderHistory,
  fetchPacificaInfo,
  fetchPacificaUserHistory,
  findMarket,
  findSpotToken,
  sortJsonKeysRecursive
} from '@bitmae/sdk';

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
  )`,
  `CREATE TABLE IF NOT EXISTS waitlist_entries (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    wallet TEXT NOT NULL DEFAULT '',
    twitter_handle TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'Trader',
    monthly_volume_band TEXT NOT NULL DEFAULT '$100K',
    monthly_volume_usd REAL NOT NULL DEFAULT 100000,
    primary_venue TEXT NOT NULL DEFAULT 'Other',
    referral_code TEXT NOT NULL UNIQUE,
    referred_by_code TEXT NOT NULL DEFAULT '',
    referrals_count INTEGER NOT NULL DEFAULT 0,
    priority_score INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    assigned_invite_code TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_waitlist_score ON waitlist_entries(priority_score DESC, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_waitlist_ref ON waitlist_entries(referral_code)`,
  `CREATE TABLE IF NOT EXISTS invite_codes (
    code TEXT PRIMARY KEY,
    tier_label TEXT NOT NULL DEFAULT 'GENESIS',
    note TEXT NOT NULL DEFAULT '',
    max_uses INTEGER NOT NULL DEFAULT 1,
    used_count INTEGER NOT NULL DEFAULT 0,
    issued_to_email TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    expires_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS invite_redemptions (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    pass_token_hash TEXT NOT NULL UNIQUE,
    wallet TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    redeemed_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_invite_redemptions_hash ON invite_redemptions(pass_token_hash)`,
  `CREATE TABLE IF NOT EXISTS access_gate_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 1,
    headline TEXT NOT NULL DEFAULT 'Private Mainnet Access',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS spot_swaps (
    tx_signature TEXT PRIMARY KEY,
    wallet TEXT NOT NULL,
    input_mint TEXT NOT NULL DEFAULT '',
    output_mint TEXT NOT NULL DEFAULT '',
    notional_usd REAL NOT NULL DEFAULT 0,
    fee_bps INTEGER NOT NULL DEFAULT 0,
    fee_usd REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_spot_swaps_wallet ON spot_swaps (wallet, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS used_auth_nonces (
    sig_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS market_catalog_state (
    symbol TEXT PRIMARY KEY,
    market_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    max_leverage REAL NOT NULL DEFAULT 0,
    tick_size REAL NOT NULL DEFAULT 0,
    lot_size REAL NOT NULL DEFAULT 0,
    min_order_size REAL NOT NULL DEFAULT 0,
    missed_polls INTEGER NOT NULL DEFAULT 0,
    is_seed INTEGER NOT NULL DEFAULT 0,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    delisted_at INTEGER,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS platform_notifications (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    market_id TEXT NOT NULL DEFAULT '',
    symbol TEXT NOT NULL DEFAULT '',
    action_url TEXT NOT NULL DEFAULT '',
    show_banner INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at INTEGER NOT NULL,
    expires_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_platform_notifications_created ON platform_notifications (active, created_at DESC)`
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
  compliancePolicy: null,
  waitlistEntries: new Map(),
  waitlistByRefCode: new Map(),
  inviteCodes: new Map(),
  inviteRedemptions: new Map(),
  accessGateConfig: null,
  spotSwaps: new Map(),
  usedAuthNonces: new Map(),
  marketCatalogState: new Map(),
  platformNotifications: new Map()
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
  memoryStore.waitlistEntries.clear();
  memoryStore.waitlistByRefCode.clear();
  memoryStore.inviteCodes.clear();
  memoryStore.inviteRedemptions.clear();
  memoryStore.accessGateConfig = null;
  memoryStore.spotSwaps.clear();
  memoryStore.usedAuthNonces.clear();
  memoryStore.marketCatalogState.clear();
  memoryStore.platformNotifications.clear();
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
  const raw = String(
    env?.BITMAE_ADMIN_WALLETS ||
      env?.VITE_BITMAE_ADMIN_WALLETS ||
      env?.KATZ_ADMIN_WALLETS ||
      env?.VITE_KATZ_ADMIN_WALLETS ||
      ''
  ).trim();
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
 * `BITMAE_AUTH_V1|<action>|<wallet>|<timestamp>|<sortedCanonicalJsonPayload>`
 */
export async function verifySignedWalletAction({ wallet, action, timestamp, signature, payload = {} }, env = null) {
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

  const canonicalMsg = `BITMAE_AUTH_V1|${cleanAction}|${cleanWallet}|${ts}|${JSON.stringify(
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

  // Single-use signature replay protection inside the 5-minute window
  const now = Date.now();
  const exp = now + 310_000;
  const replayHash = await sha256Hex(`${cleanAction}|${cleanWallet}|${ts}|${cleanSig}`);
  if (memoryStore.usedAuthNonces.size > 500) {
    for (const [k, v] of memoryStore.usedAuthNonces) {
      if (v <= now) memoryStore.usedAuthNonces.delete(k);
    }
  }
  const existingExp = memoryStore.usedAuthNonces.get(replayHash);
  if (existingExp && existingExp > now) {
    throw makeHttpError('Signed request already used (replay blocked). Please sign again.', 401);
  }
  const db = env ? getDb(env) : null;
  if (db) {
    await ensureD1Schema(db);
    await db.prepare('DELETE FROM used_auth_nonces WHERE expires_at <= ?').bind(now).run().catch(() => {});
    const ins = await db
      .prepare('INSERT OR IGNORE INTO used_auth_nonces (sig_hash, expires_at) VALUES (?, ?)')
      .bind(replayHash, exp)
      .run();
    if (Number(ins?.meta?.changes ?? 1) === 0) {
      throw makeHttpError('Signed request already used (replay blocked). Please sign again.', 401);
    }
  }
  memoryStore.usedAuthNonces.set(replayHash, exp);

  return cleanWallet;
}

function getDb(env = {}) {
  const db = env?.BITMAE_DB || env?.KATZ_DB;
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
  const baseBuilderFeeBps = Number(
    clampNum(env?.BITMAE_BUILDER_FEE_BPS ?? env?.KATZ_BUILDER_FEE_BPS ?? envBuilderBps, 0, 10, 5).toFixed(2)
  );
  const swapFeeWallet = String(
    env?.BITMAE_SWAP_FEE_WALLET ||
      env?.BITMAE_BUILDER_WALLET ||
      env?.VITE_BITMAE_BUILDER_WALLET ||
      env?.KATZ_SWAP_FEE_WALLET ||
      env?.KATZ_BUILDER_WALLET ||
      env?.VITE_KATZ_BUILDER_WALLET ||
      ''
  ).trim();
  const swapFeeBps = Math.round(clampNum(env?.BITMAE_SWAP_FEE_BPS ?? env?.KATZ_SWAP_FEE_BPS ?? 20, 0, 200, 20));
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
    throw makeHttpError('Wallet is not authorized as a Bitmae platform admin.', 403);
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

async function getSpotSwapAggregates(env = {}, wallet = '') {
  const clean = String(wallet || '').trim();
  const empty = { vol24h: 0, vol7d: 0, vol30d: 0, volAll: 0, feesAll: 0, count: 0 };
  if (!isValidSolanaPubkey(clean)) return empty;

  const now = Date.now();
  const ms24h = now - 86_400_000;
  const ms7d = now - 7 * 86_400_000;
  const ms30d = now - 30 * 86_400_000;

  let rows = [];
  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    const res = await db
      .prepare('SELECT notional_usd, fee_usd, created_at FROM spot_swaps WHERE wallet = ?')
      .bind(clean)
      .all();
    rows = Array.isArray(res?.results) ? res.results : [];
  } else {
    for (const row of memoryStore.spotSwaps.values()) {
      if (row.wallet === clean) rows.push(row);
    }
  }

  let vol24h = 0;
  let vol7d = 0;
  let vol30d = 0;
  let volAll = 0;
  let feesAll = 0;
  for (const r of rows) {
    const ntl = Math.abs(Number(r.notional_usd || 0));
    const fee = Math.abs(Number(r.fee_usd || 0));
    const ts = Number(r.created_at || 0);
    volAll += ntl;
    feesAll += fee;
    if (ts >= ms30d) vol30d += ntl;
    if (ts >= ms7d) vol7d += ntl;
    if (ts >= ms24h) vol24h += ntl;
  }

  return {
    vol24h,
    vol7d,
    vol30d,
    volAll,
    feesAll,
    count: rows.length
  };
}

export async function recordSpotSwapFill(
  env = {},
  { wallet = '', txSignature = '', inputMint = '', outputMint = '', notionalUsd = 0, feeBps = 0 } = {}
) {
  const cleanWallet = String(wallet || '').trim();
  const cleanSig = String(txSignature || '').trim();
  if (!isValidSolanaPubkey(cleanWallet)) {
    throw makeHttpError('Valid Solana wallet address is required.', 400);
  }
  let sigBytesLen = 0;
  try {
    sigBytesLen = base58ToBytes(cleanSig, 64).length;
  } catch {
    sigBytesLen = 0;
  }
  if (!cleanSig || sigBytesLen !== 64) {
    throw makeHttpError('Valid 64-byte Base58 transaction signature is required.', 400);
  }

  const rawNotional = Number(notionalUsd);
  if (!Number.isFinite(rawNotional) || rawNotional <= 0) {
    throw makeHttpError('Positive notionalUsd is required.', 400);
  }
  const cleanNotional = Number(clampNum(rawNotional, 0.01, 50_000_000, 0).toFixed(4));
  const cleanFeeBps = Math.round(clampNum(feeBps, 0, 200, 0));
  const feeUsd = Number((cleanNotional * (cleanFeeBps / 10_000)).toFixed(6));
  const cleanInMint = String(inputMint || '').trim().slice(0, 64);
  const cleanOutMint = String(outputMint || '').trim().slice(0, 64);
  const now = Date.now();

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    const existing = await db
      .prepare('SELECT tx_signature FROM spot_swaps WHERE tx_signature = ?')
      .bind(cleanSig)
      .first();
    if (existing) {
      const existingTrader = await getTraderRow(env, cleanWallet);
      return {
        ok: true,
        duplicate: true,
        txSignature: cleanSig,
        trader: existingTrader ? formatTraderEntry(existingTrader) : null
      };
    }
    await db
      .prepare(
        `INSERT INTO spot_swaps (
          tx_signature, wallet, input_mint, output_mint, notional_usd, fee_bps, fee_usd, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(cleanSig, cleanWallet, cleanInMint, cleanOutMint, cleanNotional, cleanFeeBps, feeUsd, now)
      .run();
  } else {
    if (memoryStore.spotSwaps.has(cleanSig)) {
      const existingTrader = await getTraderRow(env, cleanWallet);
      return {
        ok: true,
        duplicate: true,
        txSignature: cleanSig,
        trader: existingTrader ? formatTraderEntry(existingTrader) : null
      };
    }
    memoryStore.spotSwaps.set(cleanSig, {
      tx_signature: cleanSig,
      wallet: cleanWallet,
      input_mint: cleanInMint,
      output_mint: cleanOutMint,
      notional_usd: cleanNotional,
      fee_bps: cleanFeeBps,
      fee_usd: feeUsd,
      created_at: now
    });
  }

  const trader = await syncTraderStats(env, cleanWallet);
  return {
    ok: true,
    duplicate: false,
    txSignature: cleanSig,
    notionalUsd: cleanNotional,
    feeBps: cleanFeeBps,
    feeUsd,
    trader
  };
}

export async function listSpotSwaps(env = {}, { wallet = '', limit = 100 } = {}) {
  const cleanWallet = String(wallet || '').trim();
  if (!cleanWallet || !isValidSolanaPubkey(cleanWallet)) {
    throw makeHttpError('Valid Solana wallet address is required.', 400);
  }
  const cleanLimit = Math.max(1, Math.min(200, Math.round(Number(limit || 100))));
  const formatRow = (r) => ({
    txSignature: r.tx_signature,
    wallet: r.wallet,
    inputMint: r.input_mint,
    outputMint: r.output_mint,
    notionalUsd: Number(r.notional_usd || 0),
    feeBps: Number(r.fee_bps || 0),
    feeUsd: Number(r.fee_usd || 0),
    createdAt: Number(r.created_at || 0),
    verified: true
  });

  const db = getDb(env);
  if (db) {
    await ensureD1Schema(db);
    const { results = [] } = await db
      .prepare(
        `SELECT tx_signature, wallet, input_mint, output_mint, notional_usd, fee_bps, fee_usd, created_at
         FROM spot_swaps WHERE wallet = ? ORDER BY created_at DESC LIMIT ?`
      )
      .bind(cleanWallet, cleanLimit)
      .all();
    return results.map(formatRow);
  }

  return Array.from(memoryStore.spotSwaps.values())
    .filter((r) => r.wallet === cleanWallet)
    .sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0))
    .slice(0, cleanLimit)
    .map(formatRow);
}

export async function bindReferral(env = {}, { wallet, referrerWallet }) {
  const cleanWallet = String(wallet || '').trim();
  const rawRefInput = String(referrerWallet || '').trim();
  if (!isValidSolanaPubkey(cleanWallet)) {
    throw makeHttpError('Trader must be a valid Solana wallet address.', 400);
  }
  if (!rawRefInput) {
    throw makeHttpError('Referrer Solana address or Bitmae referral code is required.', 400);
  }

  const db = getDb(env);
  if (db) await ensureD1Schema(db);

  let cleanRef = rawRefInput;
  if (/^BM-[A-Z0-9]{4,16}$/i.test(rawRefInput)) {
    const codeUpper = normalizeInviteCodeInput(rawRefInput);
    let waitlistRefRow = null;
    if (db) {
      waitlistRefRow = await db
        .prepare('SELECT wallet, referral_code FROM waitlist_entries WHERE referral_code = ?')
        .bind(codeUpper)
        .first();
    } else {
      const refEmail = memoryStore.waitlistByRefCode.get(codeUpper);
      waitlistRefRow = refEmail ? memoryStore.waitlistEntries.get(refEmail) : null;
    }
    const linked = String(waitlistRefRow?.wallet || '').trim();
    if (!waitlistRefRow || !isValidSolanaPubkey(linked)) {
      throw makeHttpError('Referral code was not found or has no linked Solana wallet yet.', 400);
    }
    cleanRef = linked;
  }

  if (!isValidSolanaPubkey(cleanRef)) {
    throw makeHttpError('Referrer must be a valid Solana wallet address or BM-XXXXXX code.', 400);
  }
  if (cleanWallet === cleanRef) {
    throw makeHttpError('You cannot refer your own wallet address.', 400);
  }

  const existing = await getReferralRow(env, cleanWallet);
  if (existing) {
    throw makeHttpError('A referral code is already bound to this wallet.', 409);
  }

  const now = Date.now();
  if (db) {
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
  let myWaitlistRow = null;
  let suggestedReferrerWallet = '';

  if (db) {
    await ensureD1Schema(db);
    const [refRowRes, invitedRes, wlRes] = await Promise.all([
      db.prepare('SELECT * FROM referrals WHERE referee_wallet = ?').bind(clean).first(),
      db
        .prepare('SELECT * FROM referrals WHERE referrer_wallet = ? ORDER BY referred_volume_usd DESC, created_at DESC LIMIT 100')
        .bind(clean)
        .all(),
      db
        .prepare('SELECT referral_code, referred_by_code FROM waitlist_entries WHERE wallet = ? ORDER BY updated_at DESC LIMIT 1')
        .bind(clean)
        .first()
    ]);
    myRef = refRowRes;
    invited = Array.isArray(invitedRes?.results) ? invitedRes.results : [];
    myWaitlistRow = wlRes;

    if (!myRef && myWaitlistRow?.referred_by_code) {
      const suggRow = await db
        .prepare('SELECT wallet FROM waitlist_entries WHERE referral_code = ?')
        .bind(myWaitlistRow.referred_by_code)
        .first();
      const cand = String(suggRow?.wallet || '').trim();
      if (isValidSolanaPubkey(cand) && cand !== clean) {
        suggestedReferrerWallet = cand;
      }
    }
  } else {
    myRef = memoryStore.referrals.get(clean) || null;
    for (const row of memoryStore.referrals.values()) {
      if (row.referrer_wallet === clean) invited.push(row);
    }
    invited.sort((a, b) => Number(b.referred_volume_usd || 0) - Number(a.referred_volume_usd || 0));

    for (const entry of memoryStore.waitlistEntries.values()) {
      if (entry.wallet === clean) {
        if (!myWaitlistRow || Number(entry.updated_at || 0) > Number(myWaitlistRow.updated_at || 0)) {
          myWaitlistRow = entry;
        }
      }
    }
    if (!myRef && myWaitlistRow?.referred_by_code) {
      const refEmail = memoryStore.waitlistByRefCode.get(myWaitlistRow.referred_by_code);
      const refEntry = refEmail ? memoryStore.waitlistEntries.get(refEmail) : null;
      const cand = String(refEntry?.wallet || '').trim();
      if (isValidSolanaPubkey(cand) && cand !== clean) {
        suggestedReferrerWallet = cand;
      }
    }
  }

  const referredVolumeUsd = invited.reduce((s, r) => s + Number(r.referred_volume_usd || 0), 0);
  const kickbackEarnedUsd = invited.reduce((s, r) => s + Number(r.kickback_earned_usd || 0), 0);

  return {
    ok: true,
    wallet: clean,
    referrerWallet: myRef?.referrer_wallet || '',
    waitlistReferralCode: myWaitlistRow?.referral_code || '',
    suggestedReferrerWallet,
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
  const [snapRes, histRes, prevTrader, myRef, spotRes] = await Promise.allSettled([
    fetchPacificaAccountSnapshot(clean, { apiUrl: env?.PACIFICA_API_URL, timeoutMs: 6000 }),
    fetchPacificaUserHistory(clean, { limit: 100, apiUrl: env?.PACIFICA_API_URL, timeoutMs: 6000 }),
    getTraderRow(env, clean),
    getReferralRow(env, clean),
    getSpotSwapAggregates(env, clean)
  ]);

  const snap = snapRes.status === 'fulfilled' ? snapRes.value : null;
  const hist = histRes.status === 'fulfilled' ? histRes.value : null;
  const existing = prevTrader.status === 'fulfilled' ? prevTrader.value : null;
  const refRow = myRef.status === 'fulfilled' ? myRef.value : null;
  const spotAgg =
    spotRes.status === 'fulfilled' && spotRes.value
      ? spotRes.value
      : { vol24h: 0, vol7d: 0, vol30d: 0, volAll: 0, feesAll: 0, count: 0 };

  const trades = Array.isArray(hist?.trades) ? hist.trades : [];
  const now = Date.now();
  const ms24h = now - 86_400_000;
  const ms7d = now - 7 * 86_400_000;
  const ms30d = now - 30 * 86_400_000;

  let vol24h = spotAgg.vol24h;
  let vol7d = spotAgg.vol7d;
  let vol30d = spotAgg.vol30d;
  let volAll = spotAgg.volAll;
  let pnl24h = 0;
  let pnl7d = 0;
  let pnl30d = 0;
  let pnlAll = 0;
  let winTrades = 0;
  let closedTrades = 0;
  let totalFees = spotAgg.feesAll;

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

  const tradesCount = trades.length + Number(spotAgg.count || 0);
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
    tradesCount * 25 +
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
    trades_count: tradesCount,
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
  const [cfg, compliancePolicy, accessGate] = await Promise.all([
    getPlatformConfig(env),
    getCompliancePolicy(env),
    getAccessGateConfig(env)
  ]);
  const db = getDb(env);
  let tradersCount = 0;
  let totalVolumeUsd = 0;
  let referralsCount = 0;
  let postsCount = 0;
  let accountsCount = 0;
  let verifiedAccountsCount = 0;
  let waitlistCount = 0;

  if (db) {
    await ensureD1Schema(db);
    const [tRow, rRow, pRow, aRow, wRow] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(volume_all), 0) AS vol FROM trader_stats').first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM referrals').first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM feed_posts').first(),
      db
        .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(CASE WHEN kyc_tier >= 1 AND kyc_status = 'approved' THEN 1 ELSE 0 END), 0) AS ver FROM accounts")
        .first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM waitlist_entries').first()
    ]);
    tradersCount = Number(tRow?.cnt || 0);
    totalVolumeUsd = Number(tRow?.vol || 0);
    referralsCount = Number(rRow?.cnt || 0);
    postsCount = Number(pRow?.cnt || 0);
    accountsCount = Number(aRow?.cnt || 0);
    verifiedAccountsCount = Number(aRow?.ver || 0);
    waitlistCount = Number(wRow?.cnt || 0);
  } else {
    tradersCount = memoryStore.traders.size;
    for (const t of memoryStore.traders.values()) totalVolumeUsd += Number(t.volume_all || 0);
    referralsCount = memoryStore.referrals.size;
    postsCount = memoryStore.posts.size;
    accountsCount = memoryStore.accounts.size;
    for (const a of memoryStore.accounts.values()) {
      if (Number(a.kyc_tier || 0) >= 1 && a.kyc_status === 'approved') verifiedAccountsCount++;
    }
    waitlistCount = memoryStore.waitlistEntries.size;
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
      verifiedAccountsCount,
      waitlistCount,
      accessGateEnabled: accessGate.enabled
    },
    infrastructure: {
      cluster:
        String(env?.BITMAE_CLUSTER || env?.KATZ_CLUSTER || env?.VITE_SOLANA_CLUSTER || 'mainnet-beta').trim() ||
        'mainnet-beta',
      d1Bound: Boolean(db),
      heliusConfigured: Boolean(String(env?.HELIUS_API_KEY || env?.HELIUS_RPC_URL || '').trim()),
      orbitflareConfigured: Boolean(String(env?.ORBITFLARE_RPC_URL || env?.ORBITFLARE_API_KEY || '').trim()),
      fallbackRpcsCount: 2 + fallbackEnvCount,
      jupiterKeyConfigured: Boolean(String(env?.JUPITER_API_KEY || '').trim()),
      swapFeeConfigured: Boolean(cfg.swapFeeWallet),
      builderCodeConfigured: Boolean(cfg.builderCode),
      kycWebhookConfigured: Boolean(String(env?.BITMAE_KYC_WEBHOOK_SECRET || env?.KATZ_KYC_WEBHOOK_SECRET || '').trim())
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
    throw makeHttpError('Wallet is not authorized as a Bitmae platform admin.', 403);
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
  }, env);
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
  }, env);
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
    }, env);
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
  }, env);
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
    throw makeHttpError('Wallet is not authorized as a Bitmae platform admin.', 403);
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
  const secret = String(env?.BITMAE_KYC_WEBHOOK_SECRET || env?.KATZ_KYC_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    throw makeHttpError('BITMAE_KYC_WEBHOOK_SECRET is not configured on this server.', 503);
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

// ---------------------------------------------------------------------------
// Waitlist, Referral Priority Queue & Invite-Code Access Gate (D1 + Memory)
// ---------------------------------------------------------------------------

const WAITLIST_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const WAITLIST_VOLUME_SPECS = [
  { band: '< $50K', usd: 25_000, score: 10 },
  { band: '$100K', usd: 100_000, score: 20 },
  { band: '$1M', usd: 1_000_000, score: 35 },
  { band: '$10M', usd: 10_000_000, score: 55 },
  { band: '$100M', usd: 100_000_000, score: 80 },
  { band: '$500M', usd: 500_000_000, score: 100 },
  { band: '$1B+', usd: 1_000_000_000, score: 130 }
];

const WAITLIST_ROLE_SET = new Set(['Trader', 'Market Maker', 'Builder', 'Institutional']);

function randomFromAlphabet(len) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += WAITLIST_CODE_ALPHABET[bytes[i] % WAITLIST_CODE_ALPHABET.length];
  }
  return out;
}

function generateWaitlistReferralCode() {
  return `BM-${randomFromAlphabet(6)}`;
}

function generateInviteCodeString() {
  return `BITMAE-${randomFromAlphabet(4)}-${randomFromAlphabet(4)}`;
}

function normalizeInviteCodeInput(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function resolveVolumeSpec(rawBand) {
  const cleaned = String(rawBand || '').trim().toUpperCase();
  const exact = WAITLIST_VOLUME_SPECS.find((v) => v.band.toUpperCase() === cleaned);
  if (exact) return exact;
  if (cleaned.includes('50K')) return WAITLIST_VOLUME_SPECS[0];
  if (cleaned.includes('100K')) return WAITLIST_VOLUME_SPECS[1];
  if (cleaned.includes('500M')) return WAITLIST_VOLUME_SPECS[5];
  if (cleaned.includes('100M')) return WAITLIST_VOLUME_SPECS[4];
  if (cleaned.includes('10M')) return WAITLIST_VOLUME_SPECS[3];
  if (cleaned.includes('1B')) return WAITLIST_VOLUME_SPECS[6];
  if (cleaned.includes('1M')) return WAITLIST_VOLUME_SPECS[2];
  return WAITLIST_VOLUME_SPECS[1];
}

function normalizeWaitlistEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 160) {
    throw makeHttpError('Please enter a valid email address.', 400);
  }
  return email;
}

function normalizeWaitlistRole(raw) {
  const clean = String(raw || 'Trader').trim();
  return WAITLIST_ROLE_SET.has(clean) ? clean : 'Trader';
}

function normalizeSocialHandle(raw) {
  const clean = String(raw || '').trim().replace(/^@+/, '').slice(0, 32);
  return clean ? `@${clean}` : '';
}

function computePriorityScore({ volumeBand, referralsCount = 0, wallet = '', role = 'Trader' }) {
  const spec = resolveVolumeSpec(volumeBand);
  const refBoost = Math.max(0, Number(referralsCount || 0)) * 50;
  const walletBoost = isValidSolanaPubkey(wallet) ? 15 : 0;
  const roleBoost = role === 'Market Maker' || role === 'Institutional' ? 20 : role === 'Builder' ? 10 : 0;
  return spec.score + refBoost + walletBoost + roleBoost;
}

function formatWaitlistRow(row, rank = null) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    wallet: row.wallet || '',
    twitterHandle: row.twitter_handle || '',
    role: row.role || 'Trader',
    monthlyVolumeBand: row.monthly_volume_band || '$100K',
    monthlyVolumeUsd: Number(row.monthly_volume_usd || 100_000),
    primaryVenue: row.primary_venue || 'Other',
    referralCode: row.referral_code,
    referredByCode: row.referred_by_code || '',
    referralsCount: Number(row.referrals_count || 0),
    priorityScore: Number(row.priority_score || 0),
    status: row.status || 'queued',
    assignedInviteCode: row.assigned_invite_code || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    ...(rank !== null ? { position: rank } : {})
  };
}

function formatInviteCodeRow(row) {
  if (!row) return null;
  return {
    code: row.code,
    tierLabel: row.tier_label || 'GENESIS',
    note: row.note || '',
    maxUses: Number(row.max_uses || 1),
    usedCount: Number(row.used_count || 0),
    issuedToEmail: row.issued_to_email || '',
    createdBy: row.created_by || '',
    active: Number(row.active ?? 1) === 1,
    expiresAt: Number(row.expires_at || 0),
    createdAt: Number(row.created_at || 0)
  };
}

function parseBootstrapInviteCodes(env = {}) {
  const raw = String(env?.BITMAE_BOOTSTRAP_INVITE_CODES || env?.KATZ_BOOTSTRAP_INVITE_CODES || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((c) => normalizeInviteCodeInput(c))
      .filter((c) => /^[A-Z0-9-]{4,32}$/.test(c))
  );
}

function getDefaultGateEnabled(env = {}) {
  const raw = String(env?.BITMAE_ACCESS_GATE ?? env?.KATZ_ACCESS_GATE ?? '').trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'off') return false;
  return true;
}

export async function getAccessGateConfig(env = {}) {
  const db = getDb(env);
  const fallbackEnabled = getDefaultGateEnabled(env);
  let row = null;
  if (db) {
    await ensureD1Schema(db);
    row = await db.prepare('SELECT * FROM access_gate_config WHERE id = 1').first();
  } else {
    row = memoryStore.accessGateConfig;
  }

  if (!row) {
    return {
      enabled: fallbackEnabled,
      headline: 'Private Mainnet Access',
      updatedBy: '',
      updatedAt: 0,
      storageMode: db ? 'd1' : 'memory'
    };
  }
  return {
    enabled: Number(row.enabled ?? (fallbackEnabled ? 1 : 0)) === 1,
    headline: String(row.headline || 'Private Mainnet Access'),
    updatedBy: String(row.updated_by || ''),
    updatedAt: Number(row.updated_at || 0),
    storageMode: db ? 'd1' : 'memory'
  };
}

export async function getWaitlistStats(env = {}) {
  const gate = await getAccessGateConfig(env);
  const db = getDb(env);
  let totalApplicants = 0;
  let approvedCount = 0;
  let activeCodesCount = 0;
  let redeemedCount = 0;

  if (db) {
    await ensureD1Schema(db);
    const [wRow, cRow, rRow] = await Promise.all([
      db
        .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(CASE WHEN status IN ('approved','admitted') THEN 1 ELSE 0 END), 0) AS app FROM waitlist_entries")
        .first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM invite_codes WHERE active = 1').first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM invite_redemptions').first()
    ]);
    totalApplicants = Number(wRow?.cnt || 0);
    approvedCount = Number(wRow?.app || 0);
    activeCodesCount = Number(cRow?.cnt || 0);
    redeemedCount = Number(rRow?.cnt || 0);
  } else {
    totalApplicants = memoryStore.waitlistEntries.size;
    for (const entry of memoryStore.waitlistEntries.values()) {
      if (entry.status === 'approved' || entry.status === 'admitted') approvedCount++;
    }
    for (const codeRow of memoryStore.inviteCodes.values()) {
      if (Number(codeRow.active ?? 1) === 1) activeCodesCount++;
    }
    redeemedCount = memoryStore.inviteRedemptions.size;
  }

  return {
    ok: true,
    storageMode: gate.storageMode,
    gateEnabled: gate.enabled,
    headline: gate.headline,
    totalApplicants,
    approvedCount,
    activeCodesCount,
    redeemedCount
  };
}

async function computeWaitlistRank(db, entry) {
  if (!entry) return { position: 1, totalApplicants: 1 };
  if (db) {
    const [aheadRow, totalRow] = await Promise.all([
      db
        .prepare(
          'SELECT COUNT(*) AS ahead FROM waitlist_entries WHERE priority_score > ? OR (priority_score = ? AND created_at < ?)'
        )
        .bind(entry.priority_score, entry.priority_score, entry.created_at)
        .first(),
      db.prepare('SELECT COUNT(*) AS cnt FROM waitlist_entries').first()
    ]);
    return {
      position: Number(aheadRow?.ahead || 0) + 1,
      totalApplicants: Number(totalRow?.cnt || 1)
    };
  }
  let ahead = 0;
  for (const other of memoryStore.waitlistEntries.values()) {
    if (
      other.priority_score > entry.priority_score ||
      (other.priority_score === entry.priority_score && other.created_at < entry.created_at)
    ) {
      ahead++;
    }
  }
  return {
    position: ahead + 1,
    totalApplicants: memoryStore.waitlistEntries.size
  };
}

export async function joinWaitlist(env = {}, payload = {}) {
  const email = normalizeWaitlistEmail(payload.email);
  const rawWallet = String(payload.wallet || '').trim();
  if (rawWallet && !isValidSolanaPubkey(rawWallet)) {
    throw makeHttpError('Connected Solana wallet address is invalid.', 400);
  }
  const role = normalizeWaitlistRole(payload.role);
  const volSpec = resolveVolumeSpec(payload.monthlyVolumeBand);
  const primaryVenue = String(payload.primaryVenue || 'Other').trim().slice(0, 32) || 'Other';
  const twitterHandle = normalizeSocialHandle(payload.twitterHandle);
  const referredByCode = normalizeInviteCodeInput(payload.referredByCode || '');
  const now = Date.now();
  const db = getDb(env);

  if (db) {
    await ensureD1Schema(db);
    const existing = await db.prepare('SELECT * FROM waitlist_entries WHERE email = ?').bind(email).first();
    if (existing) {
      const nextWallet = rawWallet || existing.wallet || '';
      const nextTwitter = twitterHandle || existing.twitter_handle || '';
      const nextPriority = computePriorityScore({
        volumeBand: volSpec.band,
        referralsCount: existing.referrals_count,
        wallet: nextWallet,
        role
      });
      await db
        .prepare(
          `UPDATE waitlist_entries
           SET wallet = ?, twitter_handle = ?, role = ?, monthly_volume_band = ?,
               monthly_volume_usd = ?, primary_venue = ?, priority_score = ?, updated_at = ?
           WHERE id = ?`
        )
        .bind(nextWallet, nextTwitter, role, volSpec.band, volSpec.usd, primaryVenue, nextPriority, now, existing.id)
        .run();
      const updated = await db.prepare('SELECT * FROM waitlist_entries WHERE id = ?').bind(existing.id).first();
      const rank = await computeWaitlistRank(db, updated);
      return {
        ok: true,
        alreadyRegistered: true,
        entry: formatWaitlistRow(updated, rank.position),
        position: rank.position,
        totalApplicants: rank.totalApplicants,
        referralCode: updated.referral_code
      };
    }

    let refRow = null;
    if (referredByCode) {
      refRow = await db.prepare('SELECT * FROM waitlist_entries WHERE referral_code = ?').bind(referredByCode).first();
    }
    const cleanRefCode = refRow ? refRow.referral_code : '';

    let referralCode = generateWaitlistReferralCode();
    for (let i = 0; i < 5; i++) {
      const clash = await db.prepare('SELECT 1 FROM waitlist_entries WHERE referral_code = ?').bind(referralCode).first();
      if (!clash) break;
      referralCode = generateWaitlistReferralCode();
    }

    const id = makeUuid();
    const priorityScore = computePriorityScore({
      volumeBand: volSpec.band,
      referralsCount: 0,
      wallet: rawWallet,
      role
    });
    await db
      .prepare(
        `INSERT INTO waitlist_entries (
          id, email, wallet, twitter_handle, role, monthly_volume_band, monthly_volume_usd,
          primary_venue, referral_code, referred_by_code, referrals_count, priority_score,
          status, assigned_invite_code, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'queued', '', ?, ?)`
      )
      .bind(
        id,
        email,
        rawWallet,
        twitterHandle,
        role,
        volSpec.band,
        volSpec.usd,
        primaryVenue,
        referralCode,
        cleanRefCode,
        priorityScore,
        now,
        now
      )
      .run();

    if (refRow) {
      await db
        .prepare(
          'UPDATE waitlist_entries SET referrals_count = referrals_count + 1, priority_score = priority_score + 50, updated_at = ? WHERE id = ?'
        )
        .bind(now, refRow.id)
        .run();
    }

    const created = await db.prepare('SELECT * FROM waitlist_entries WHERE id = ?').bind(id).first();
    const rank = await computeWaitlistRank(db, created);
    notifyAdminWebhook(env, {
      event: 'waitlist',
      title: `New Waitlist Signup (#${rank.position})`,
      body: `${email}${twitterHandle ? ` · ${twitterHandle}` : ''} · ${role} (${volSpec.band})`,
      fields: [
        { name: 'Venue', value: primaryVenue || '—', inline: true },
        { name: 'Score', value: String(created.priority_score || 0), inline: true }
      ]
    }).catch(() => {});
    return {
      ok: true,
      alreadyRegistered: false,
      entry: formatWaitlistRow(created, rank.position),
      position: rank.position,
      totalApplicants: rank.totalApplicants,
      referralCode: created.referral_code
    };
  }

  // Memory fallback
  const existing = memoryStore.waitlistEntries.get(email);
  if (existing) {
    const nextWallet = rawWallet || existing.wallet || '';
    const nextTwitter = twitterHandle || existing.twitter_handle || '';
    const updated = {
      ...existing,
      wallet: nextWallet,
      twitter_handle: nextTwitter,
      role,
      monthly_volume_band: volSpec.band,
      monthly_volume_usd: volSpec.usd,
      primary_venue: primaryVenue,
      priority_score: computePriorityScore({
        volumeBand: volSpec.band,
        referralsCount: existing.referrals_count,
        wallet: nextWallet,
        role
      }),
      updated_at: now
    };
    memoryStore.waitlistEntries.set(email, updated);
    const rank = await computeWaitlistRank(null, updated);
    return {
      ok: true,
      alreadyRegistered: true,
      entry: formatWaitlistRow(updated, rank.position),
      position: rank.position,
      totalApplicants: rank.totalApplicants,
      referralCode: updated.referral_code
    };
  }

  const refEmail = referredByCode ? memoryStore.waitlistByRefCode.get(referredByCode) : null;
  const refRow = refEmail ? memoryStore.waitlistEntries.get(refEmail) : null;
  let referralCode = generateWaitlistReferralCode();
  while (memoryStore.waitlistByRefCode.has(referralCode)) {
    referralCode = generateWaitlistReferralCode();
  }

  const row = {
    id: makeUuid(),
    email,
    wallet: rawWallet,
    twitter_handle: twitterHandle,
    role,
    monthly_volume_band: volSpec.band,
    monthly_volume_usd: volSpec.usd,
    primary_venue: primaryVenue,
    referral_code: referralCode,
    referred_by_code: refRow ? refRow.referral_code : '',
    referrals_count: 0,
    priority_score: computePriorityScore({
      volumeBand: volSpec.band,
      referralsCount: 0,
      wallet: rawWallet,
      role
    }),
    status: 'queued',
    assigned_invite_code: '',
    created_at: now,
    updated_at: now
  };
  memoryStore.waitlistEntries.set(email, row);
  memoryStore.waitlistByRefCode.set(referralCode, email);

  if (refRow) {
    memoryStore.waitlistEntries.set(refRow.email, {
      ...refRow,
      referrals_count: Number(refRow.referrals_count || 0) + 1,
      priority_score: Number(refRow.priority_score || 0) + 50,
      updated_at: now
    });
  }

  const rank = await computeWaitlistRank(null, row);
  return {
    ok: true,
    alreadyRegistered: false,
    entry: formatWaitlistRow(row, rank.position),
    position: rank.position,
    totalApplicants: rank.totalApplicants,
    referralCode: row.referral_code
  };
}

async function ensureBootstrapCodeIfEligible(db, code, env, now) {
  const bootstrapSet = parseBootstrapInviteCodes(env);
  if (!bootstrapSet.has(code)) return null;
  const seed = {
    code,
    tier_label: 'BOOTSTRAP',
    note: 'Environment bootstrap access code',
    max_uses: 25,
    used_count: 0,
    issued_to_email: '',
    created_by: 'env:bootstrap',
    active: 1,
    expires_at: 0,
    created_at: now
  };
  if (db) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO invite_codes (
          code, tier_label, note, max_uses, used_count, issued_to_email, created_by, active, expires_at, created_at
        ) VALUES (?, ?, ?, ?, 0, '', ?, 1, 0, ?)`
      )
      .bind(seed.code, seed.tier_label, seed.note, seed.max_uses, seed.created_by, seed.created_at)
      .run();
    return db.prepare('SELECT * FROM invite_codes WHERE code = ?').bind(code).first();
  }
  if (!memoryStore.inviteCodes.has(code)) {
    memoryStore.inviteCodes.set(code, seed);
  }
  return memoryStore.inviteCodes.get(code);
}

export async function verifyInviteCode(env = {}, { code = '', wallet = '', email = '' } = {}) {
  const normalizedCode = normalizeInviteCodeInput(code);
  if (!normalizedCode || !/^[A-Z0-9-]{4,32}$/.test(normalizedCode)) {
    throw makeHttpError('Enter a valid invite code (letters, numbers, hyphens).', 400);
  }
  const cleanWallet = String(wallet || '').trim();
  if (cleanWallet && !isValidSolanaPubkey(cleanWallet)) {
    throw makeHttpError('Connected Solana wallet is invalid.', 400);
  }
  const cleanEmail = email ? normalizeWaitlistEmail(email) : '';
  const now = Date.now();
  const db = getDb(env);

  const passToken = generateSessionSecretHex();
  const passTokenHash = await sha256Hex(passToken);
  const redemptionId = makeUuid();

  if (db) {
    await ensureD1Schema(db);
    let codeRow = await db.prepare('SELECT * FROM invite_codes WHERE code = ?').bind(normalizedCode).first();
    if (!codeRow) {
      codeRow = await ensureBootstrapCodeIfEligible(db, normalizedCode, env, now);
    }
    if (!codeRow) {
      throw makeHttpError('Invite code not found. Request access on the waitlist.', 404);
    }
    if (Number(codeRow.active ?? 1) !== 1) {
      throw makeHttpError('This invite code has been revoked.', 403);
    }
    if (Number(codeRow.expires_at || 0) > 0 && Number(codeRow.expires_at) <= now) {
      throw makeHttpError('This invite code has expired.', 403);
    }
    if (Number(codeRow.used_count || 0) >= Number(codeRow.max_uses || 1)) {
      throw makeHttpError('This invite code has reached its redemption limit.', 403);
    }

    const upd = await db
      .prepare(
        `UPDATE invite_codes
         SET used_count = used_count + 1
         WHERE code = ? AND active = 1 AND used_count < max_uses AND (expires_at = 0 OR expires_at > ?)`
      )
      .bind(normalizedCode, now)
      .run();
    if (!upd?.meta?.changes) {
      throw makeHttpError('This invite code is no longer available for redemption.', 403);
    }

    const linkedEmail = cleanEmail || String(codeRow.issued_to_email || '').trim().toLowerCase();
    await db
      .prepare(
        `INSERT INTO invite_redemptions (id, code, pass_token_hash, wallet, email, redeemed_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(redemptionId, normalizedCode, passTokenHash, cleanWallet, linkedEmail, now)
      .run();

    if (linkedEmail) {
      await db
        .prepare(
          `UPDATE waitlist_entries
           SET status = 'admitted', assigned_invite_code = ?, updated_at = ?
           WHERE email = ?`
        )
        .bind(normalizedCode, now, linkedEmail)
        .run();
    }

    return {
      ok: true,
      granted: true,
      reason: 'invite_code',
      code: normalizedCode,
      tierLabel: codeRow.tier_label || 'GENESIS',
      passToken,
      wallet: cleanWallet,
      redeemedAt: now
    };
  }

  // Memory fallback
  let codeRow = memoryStore.inviteCodes.get(normalizedCode);
  if (!codeRow) {
    codeRow = await ensureBootstrapCodeIfEligible(null, normalizedCode, env, now);
  }
  if (!codeRow) {
    throw makeHttpError('Invite code not found. Request access on the waitlist.', 404);
  }
  if (Number(codeRow.active ?? 1) !== 1) {
    throw makeHttpError('This invite code has been revoked.', 403);
  }
  if (Number(codeRow.expires_at || 0) > 0 && Number(codeRow.expires_at) <= now) {
    throw makeHttpError('This invite code has expired.', 403);
  }
  if (Number(codeRow.used_count || 0) >= Number(codeRow.max_uses || 1)) {
    throw makeHttpError('This invite code has reached its redemption limit.', 403);
  }

  const nextUsed = Number(codeRow.used_count || 0) + 1;
  memoryStore.inviteCodes.set(normalizedCode, { ...codeRow, used_count: nextUsed });

  const linkedEmail = cleanEmail || String(codeRow.issued_to_email || '').trim().toLowerCase();
  memoryStore.inviteRedemptions.set(passTokenHash, {
    id: redemptionId,
    code: normalizedCode,
    pass_token_hash: passTokenHash,
    wallet: cleanWallet,
    email: linkedEmail,
    redeemed_at: now
  });

  if (linkedEmail && memoryStore.waitlistEntries.has(linkedEmail)) {
    const entry = memoryStore.waitlistEntries.get(linkedEmail);
    memoryStore.waitlistEntries.set(linkedEmail, {
      ...entry,
      status: 'admitted',
      assigned_invite_code: normalizedCode,
      updated_at: now
    });
  }

  return {
    ok: true,
    granted: true,
    reason: 'invite_code',
    code: normalizedCode,
    tierLabel: codeRow.tier_label || 'GENESIS',
    passToken,
    wallet: cleanWallet,
    redeemedAt: now
  };
}

export async function checkWaitlistAccess(env = {}, { passToken = '', wallet = '' } = {}) {
  const gate = await getAccessGateConfig(env);
  const cleanWallet = String(wallet || '').trim();
  const isAdmin = isAdminWallet(cleanWallet, env);

  if (isAdmin) {
    return {
      ok: true,
      gateEnabled: gate.enabled,
      granted: true,
      isAdmin: true,
      reason: 'admin_wallet',
      code: '',
      tierLabel: 'ADMIN',
      storageMode: gate.storageMode
    };
  }

  if (!gate.enabled) {
    return {
      ok: true,
      gateEnabled: false,
      granted: true,
      isAdmin: false,
      reason: 'gate_open',
      code: '',
      tierLabel: 'OPEN',
      storageMode: gate.storageMode
    };
  }

  const cleanToken = String(passToken || '').trim();
  if (cleanToken) {
    const tokenHash = await sha256Hex(cleanToken);
    const db = getDb(env);
    if (db) {
      await ensureD1Schema(db);
      const row = await db
        .prepare(
          `SELECT r.code, c.tier_label, c.active
           FROM invite_redemptions r
           LEFT JOIN invite_codes c ON c.code = r.code
           WHERE r.pass_token_hash = ?`
        )
        .bind(tokenHash)
        .first();
      if (row && Number(row.active ?? 1) === 1) {
        return {
          ok: true,
          gateEnabled: true,
          granted: true,
          isAdmin: false,
          reason: 'invite_pass',
          code: row.code || '',
          tierLabel: row.tier_label || 'GENESIS',
          storageMode: gate.storageMode
        };
      }
    } else {
      const redemption = memoryStore.inviteRedemptions.get(tokenHash);
      const codeRow = redemption ? memoryStore.inviteCodes.get(redemption.code) : null;
      if (redemption && Number(codeRow?.active ?? 1) === 1) {
        return {
          ok: true,
          gateEnabled: true,
          granted: true,
          isAdmin: false,
          reason: 'invite_pass',
          code: redemption.code || '',
          tierLabel: codeRow?.tier_label || 'GENESIS',
          storageMode: gate.storageMode
        };
      }
    }
  }

  return {
    ok: true,
    gateEnabled: true,
    granted: false,
    isAdmin: false,
    reason: 'invite_required',
    code: '',
    tierLabel: '',
    storageMode: gate.storageMode
  };
}

export async function getAdminWaitlistOverview(env = {}) {
  const [gate, stats] = await Promise.all([getAccessGateConfig(env), getWaitlistStats(env)]);
  const db = getDb(env);

  if (db) {
    await ensureD1Schema(db);
    const [appRes, codeRes, redRes] = await Promise.all([
      db.prepare('SELECT * FROM waitlist_entries ORDER BY priority_score DESC, created_at ASC LIMIT 500').all(),
      db.prepare('SELECT * FROM invite_codes ORDER BY created_at DESC LIMIT 300').all(),
      db.prepare('SELECT id, code, wallet, email, redeemed_at FROM invite_redemptions ORDER BY redeemed_at DESC LIMIT 100').all()
    ]);
    return {
      ok: true,
      gate,
      stats,
      applicants: (appRes?.results || []).map((r, i) => formatWaitlistRow(r, i + 1)),
      codes: (codeRes?.results || []).map(formatInviteCodeRow),
      recentRedemptions: (redRes?.results || []).map((r) => ({
        id: r.id,
        code: r.code,
        wallet: r.wallet || '',
        email: r.email || '',
        redeemedAt: Number(r.redeemed_at || 0)
      }))
    };
  }

  const sortedApplicants = Array.from(memoryStore.waitlistEntries.values()).sort(
    (a, b) => b.priority_score - a.priority_score || a.created_at - b.created_at
  );
  const sortedCodes = Array.from(memoryStore.inviteCodes.values()).sort((a, b) => b.created_at - a.created_at);
  const sortedRedemptions = Array.from(memoryStore.inviteRedemptions.values()).sort((a, b) => b.redeemed_at - a.redeemed_at);

  return {
    ok: true,
    gate,
    stats,
    applicants: sortedApplicants.slice(0, 500).map((r, i) => formatWaitlistRow(r, i + 1)),
    codes: sortedCodes.slice(0, 300).map(formatInviteCodeRow),
    recentRedemptions: sortedRedemptions.slice(0, 100).map((r) => ({
      id: r.id,
      code: r.code,
      wallet: r.wallet || '',
      email: r.email || '',
      redeemedAt: Number(r.redeemed_at || 0)
    }))
  };
}

export async function adminManageInviteAccess(env = {}, { actor = '', action = '', payload = {} } = {}) {
  const cleanAction = String(action || '').trim();
  const now = Date.now();
  const db = getDb(env);
  if (db) await ensureD1Schema(db);

  if (cleanAction === 'toggle_gate') {
    const enabled = Boolean(payload?.enabled ?? true);
    const headline = String(payload?.headline || 'Private Mainnet Access').trim().slice(0, 80) || 'Private Mainnet Access';
    if (db) {
      await db
        .prepare(
          `INSERT INTO access_gate_config (id, enabled, headline, updated_by, updated_at)
           VALUES (1, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, headline = excluded.headline, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
        )
        .bind(enabled ? 1 : 0, headline, String(actor || ''), now)
        .run();
    } else {
      memoryStore.accessGateConfig = { id: 1, enabled: enabled ? 1 : 0, headline, updated_by: String(actor || ''), updated_at: now };
    }
    return { ok: true, gate: await getAccessGateConfig(env) };
  }

  if (cleanAction === 'create_code') {
    const rawCode = normalizeInviteCodeInput(payload?.code || '');
    const code = rawCode || generateInviteCodeString();
    if (!/^[A-Z0-9-]{4,32}$/.test(code)) {
      throw makeHttpError('Code must be 4-32 characters (letters, numbers, hyphens).', 400);
    }
    const maxUses = Math.round(clampNum(payload?.maxUses ?? 1, 1, 10_000, 1));
    const tierLabel = String(payload?.tierLabel || 'GENESIS').trim().toUpperCase().slice(0, 24) || 'GENESIS';
    const note = String(payload?.note || '').trim().slice(0, 120);
    const issuedToEmail = payload?.issuedToEmail ? normalizeWaitlistEmail(payload.issuedToEmail) : '';
    const expiresHours = Number(payload?.expiresInHours || 0);
    const expiresAt = Number.isFinite(expiresHours) && expiresHours > 0 ? now + Math.round(expiresHours * 3_600_000) : 0;

    const record = {
      code,
      tier_label: tierLabel,
      note,
      max_uses: maxUses,
      used_count: 0,
      issued_to_email: issuedToEmail,
      created_by: String(actor || ''),
      active: 1,
      expires_at: expiresAt,
      created_at: now
    };

    if (db) {
      const existing = await db.prepare('SELECT 1 FROM invite_codes WHERE code = ?').bind(code).first();
      if (existing) throw makeHttpError(`Invite code ${code} already exists.`, 409);
      await db
        .prepare(
          `INSERT INTO invite_codes (
            code, tier_label, note, max_uses, used_count, issued_to_email, created_by, active, expires_at, created_at
          ) VALUES (?, ?, ?, ?, 0, ?, ?, 1, ?, ?)`
        )
        .bind(record.code, record.tier_label, record.note, record.max_uses, record.issued_to_email, record.created_by, record.expires_at, record.created_at)
        .run();
    } else {
      if (memoryStore.inviteCodes.has(code)) throw makeHttpError(`Invite code ${code} already exists.`, 409);
      memoryStore.inviteCodes.set(code, record);
    }
    return { ok: true, inviteCode: formatInviteCodeRow(record) };
  }

  if (cleanAction === 'revoke_code' || cleanAction === 'restore_code') {
    const code = normalizeInviteCodeInput(payload?.code || '');
    if (!code) throw makeHttpError('Missing invite code.', 400);
    const nextActive = cleanAction === 'restore_code' ? 1 : 0;
    if (db) {
      const res = await db.prepare('UPDATE invite_codes SET active = ? WHERE code = ?').bind(nextActive, code).run();
      if (!res?.meta?.changes) throw makeHttpError('Invite code not found.', 404);
      const updated = await db.prepare('SELECT * FROM invite_codes WHERE code = ?').bind(code).first();
      return { ok: true, inviteCode: formatInviteCodeRow(updated) };
    }
    const existing = memoryStore.inviteCodes.get(code);
    if (!existing) throw makeHttpError('Invite code not found.', 404);
    const updated = { ...existing, active: nextActive };
    memoryStore.inviteCodes.set(code, updated);
    return { ok: true, inviteCode: formatInviteCodeRow(updated) };
  }

  if (cleanAction === 'approve_applicant' || cleanAction === 'reject_applicant') {
    const targetEmail = payload?.email ? String(payload.email).trim().toLowerCase() : '';
    const targetId = String(payload?.id || '').trim();
    if (!targetEmail && !targetId) {
      throw makeHttpError('Applicant email or id is required.', 400);
    }

    let applicant = null;
    if (db) {
      applicant = targetId
        ? await db.prepare('SELECT * FROM waitlist_entries WHERE id = ?').bind(targetId).first()
        : await db.prepare('SELECT * FROM waitlist_entries WHERE email = ?').bind(targetEmail).first();
    } else {
      if (targetEmail && memoryStore.waitlistEntries.has(targetEmail)) {
        applicant = memoryStore.waitlistEntries.get(targetEmail);
      } else {
        for (const item of memoryStore.waitlistEntries.values()) {
          if (item.id === targetId || (targetEmail && item.email === targetEmail)) {
            applicant = item;
            break;
          }
        }
      }
    }
    if (!applicant) throw makeHttpError('Waitlist applicant not found.', 404);

    if (cleanAction === 'reject_applicant') {
      if (db) {
        await db
          .prepare("UPDATE waitlist_entries SET status = 'rejected', updated_at = ? WHERE id = ?")
          .bind(now, applicant.id)
          .run();
        applicant = await db.prepare('SELECT * FROM waitlist_entries WHERE id = ?').bind(applicant.id).first();
      } else {
        applicant = { ...applicant, status: 'rejected', updated_at: now };
        memoryStore.waitlistEntries.set(applicant.email, applicant);
      }
      return { ok: true, applicant: formatWaitlistRow(applicant), inviteCode: null };
    }

    const tierLabel = String(payload?.tierLabel || 'PRIME').trim().toUpperCase().slice(0, 24) || 'PRIME';
    let inviteCodeRow = null;
    let codeToAssign = String(applicant.assigned_invite_code || '').trim();

    if (codeToAssign) {
      inviteCodeRow = db
        ? await db.prepare('SELECT * FROM invite_codes WHERE code = ?').bind(codeToAssign).first()
        : memoryStore.inviteCodes.get(codeToAssign);
    }

    if (!inviteCodeRow) {
      codeToAssign = generateInviteCodeString();
      inviteCodeRow = {
        code: codeToAssign,
        tier_label: tierLabel,
        note: `Issued to ${applicant.email}`,
        max_uses: 1,
        used_count: 0,
        issued_to_email: applicant.email,
        created_by: String(actor || ''),
        active: 1,
        expires_at: 0,
        created_at: now
      };
      if (db) {
        await db
          .prepare(
            `INSERT INTO invite_codes (
              code, tier_label, note, max_uses, used_count, issued_to_email, created_by, active, expires_at, created_at
            ) VALUES (?, ?, ?, 1, 0, ?, ?, 1, 0, ?)`
          )
          .bind(
            inviteCodeRow.code,
            inviteCodeRow.tier_label,
            inviteCodeRow.note,
            inviteCodeRow.issued_to_email,
            inviteCodeRow.created_by,
            inviteCodeRow.created_at
          )
          .run();
      } else {
        memoryStore.inviteCodes.set(codeToAssign, inviteCodeRow);
      }
    }

    if (db) {
      await db
        .prepare("UPDATE waitlist_entries SET status = 'approved', assigned_invite_code = ?, updated_at = ? WHERE id = ?")
        .bind(codeToAssign, now, applicant.id)
        .run();
      applicant = await db.prepare('SELECT * FROM waitlist_entries WHERE id = ?').bind(applicant.id).first();
    } else {
      applicant = { ...applicant, status: 'approved', assigned_invite_code: codeToAssign, updated_at: now };
      memoryStore.waitlistEntries.set(applicant.email, applicant);
    }

    return {
      ok: true,
      applicant: formatWaitlistRow(applicant),
      inviteCode: formatInviteCodeRow(inviteCodeRow)
    };
  }

  if (cleanAction === 'resend_invite_email') {
    const targetEmail = payload?.email ? String(payload.email).trim().toLowerCase() : '';
    const targetId = String(payload?.id || '').trim();
    if (!targetEmail && !targetId) {
      throw makeHttpError('Applicant email or id is required.', 400);
    }

    let applicant = null;
    if (db) {
      applicant = targetId
        ? await db.prepare('SELECT * FROM waitlist_entries WHERE id = ?').bind(targetId).first()
        : await db.prepare('SELECT * FROM waitlist_entries WHERE email = ?').bind(targetEmail).first();
    } else if (targetEmail && memoryStore.waitlistEntries.has(targetEmail)) {
      applicant = memoryStore.waitlistEntries.get(targetEmail);
    } else {
      for (const item of memoryStore.waitlistEntries.values()) {
        if (item.id === targetId || (targetEmail && item.email === targetEmail)) {
          applicant = item;
          break;
        }
      }
    }
    if (!applicant) throw makeHttpError('Waitlist applicant not found.', 404);

    const assignedCode = normalizeInviteCodeInput(applicant.assigned_invite_code || '');
    if (!assignedCode) {
      throw makeHttpError('Applicant has no assigned invite code yet. Approve the applicant first.', 400);
    }

    const inviteCodeRow = db
      ? await db.prepare('SELECT * FROM invite_codes WHERE code = ?').bind(assignedCode).first()
      : memoryStore.inviteCodes.get(assignedCode);

    return {
      ok: true,
      applicant: formatWaitlistRow(applicant),
      inviteCode: inviteCodeRow
        ? formatInviteCodeRow(inviteCodeRow)
        : { code: assignedCode, tierLabel: 'PRIME' }
    };
  }

  throw makeHttpError(`Unsupported invite access action: ${cleanAction || 'unknown'}`, 400);
}

/**
 * Periodically syncs stale leaderboard traders and active builder-attributed wallets into D1.
 */
export async function runScheduledLeaderboardSync(
  env = {},
  { maxWallets = 12, staleMs = 900_000 } = {}
) {
  const safeMax = Math.max(1, Math.min(30, Number(maxWallets || 12)));
  const safeStaleMs = Math.max(0, Number(staleMs ?? 900_000));
  const cutoff = Date.now() - safeStaleMs;
  const candidates = [];
  const seen = new Set();

  const addCandidate = (w) => {
    const clean = String(w || '').trim();
    if (!clean || seen.has(clean) || !isValidSolanaPubkey(clean)) return;
    seen.add(clean);
    candidates.push(clean);
  };

  try {
    const cfg = await getPlatformConfig(env);
    if (cfg?.builderCode) {
      const builderHist = await fetchPacificaBuilderHistory(cfg.builderCode, {
        limit: 100,
        apiUrl: env?.PACIFICA_API_URL,
        apiKey: env?.PACIFICA_API_KEY,
        timeoutMs: 4000
      }).catch(() => null);
      for (const tr of builderHist?.recentTrades || []) {
        addCandidate(tr?.account);
        if (candidates.length >= safeMax) break;
      }
    }

    if (candidates.length < safeMax) {
      const db = getDb(env);
      if (db) {
        await ensureD1Schema(db);
        const traderRes = await db
          .prepare('SELECT wallet FROM trader_stats WHERE last_synced_at <= ? ORDER BY last_synced_at ASC LIMIT ?')
          .bind(cutoff, safeMax)
          .all();
        for (const r of traderRes?.results || []) {
          addCandidate(r?.wallet);
          if (candidates.length >= safeMax) break;
        }
        if (candidates.length < safeMax) {
          const refRes = await db.prepare('SELECT referee_wallet FROM referrals LIMIT ?').bind(safeMax).all();
          for (const r of refRes?.results || []) {
            addCandidate(r?.referee_wallet);
            if (candidates.length >= safeMax) break;
          }
        }
      } else {
        const staleMem = Array.from(memoryStore.traders.values())
          .filter((r) => Number(r?.last_synced_at || 0) <= cutoff)
          .sort((a, b) => Number(a?.last_synced_at || 0) - Number(b?.last_synced_at || 0));
        for (const r of staleMem) {
          addCandidate(r?.wallet);
          if (candidates.length >= safeMax) break;
        }
        if (candidates.length < safeMax) {
          for (const r of memoryStore.referrals.values()) {
            addCandidate(r?.referee_wallet);
            if (candidates.length >= safeMax) break;
          }
        }
      }
    }

    let syncedCount = 0;
    for (const w of candidates.slice(0, safeMax)) {
      try {
        await syncTraderStats(env, { wallet: w });
        syncedCount++;
      } catch {
        // Isolate per-wallet failures so one upstream glitch doesn't abort the cron run
      }
    }

    return {
      ok: true,
      syncedCount,
      checkedWallets: candidates.length,
      skipped: candidates.length === 0
    };
  } catch (err) {
    return {
      ok: false,
      syncedCount: 0,
      checkedWallets: candidates.length,
      skipped: true,
      error: String(err?.message || err)
    };
  }
}

/* ============================================================================
   AUTO MARKET LISTING / DELISTING TRACKER, NOTIFICATIONS & ADMIN WEBHOOKS
   ============================================================================ */

export const NEW_LISTING_WINDOW_MS = 7 * 86_400_000;
const VALID_NOTIF_SEVERITIES = new Set(['info', 'success', 'warning', 'critical']);

function escapeTelegramHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function discordEmbedColor(event) {
  switch (String(event || '').toLowerCase()) {
    case 'listing':
    case 'success':
      return 0x10b981;
    case 'delisting':
    case 'warning':
      return 0xf59e0b;
    case 'critical':
    case 'error':
      return 0xf43f5e;
    default:
      return 0xa1a1aa;
  }
}

export async function notifyAdminWebhook(
  env = {},
  { event = 'info', title = '', body = '', fields = [], fetchImpl = fetch } = {}
) {
  const tgToken = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChatId = String(env?.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  const discordUrl = String(env?.DISCORD_WEBHOOK_URL || '').trim();

  const telegram = { configured: Boolean(tgToken && tgChatId), sent: false, status: 0, error: '' };
  const discord = { configured: Boolean(discordUrl), sent: false, status: 0, error: '' };

  if (!telegram.configured && !discord.configured) {
    return { ok: true, configured: false, telegram, discord };
  }

  const safeFields = (Array.isArray(fields) ? fields : [])
    .filter((f) => f && f.name)
    .slice(0, 10)
    .map((f) => ({ name: String(f.name).slice(0, 80), value: String(f.value ?? '—').slice(0, 500), inline: Boolean(f.inline) }));

  const tasks = [];

  if (telegram.configured) {
    const lines = [`<b>${escapeTelegramHtml(title || 'Bitmae Alert')}</b>`];
    if (body) lines.push(escapeTelegramHtml(body));
    for (const f of safeFields) {
      lines.push(`<b>${escapeTelegramHtml(f.name)}:</b> ${escapeTelegramHtml(f.value)}`);
    }
    const text = lines.join('\n');
    tasks.push((async () => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
      try {
        const res = await fetchImpl(`https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgChatId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true
          }),
          ...(controller ? { signal: controller.signal } : {})
        });
        telegram.status = res?.status || 0;
        telegram.sent = Boolean(res?.ok);
        if (!res?.ok) telegram.error = `HTTP ${res?.status || 0}`;
      } catch (err) {
        telegram.error = String(err?.message || err);
      } finally {
        if (timer) clearTimeout(timer);
      }
    })());
  }

  if (discord.configured) {
    tasks.push((async () => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
      try {
        const res = await fetchImpl(discordUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            embeds: [
              {
                title: String(title || 'Bitmae Alert').slice(0, 240),
                description: String(body || '').slice(0, 2000),
                color: discordEmbedColor(event),
                fields: safeFields,
                timestamp: new Date().toISOString()
              }
            ]
          }),
          ...(controller ? { signal: controller.signal } : {})
        });
        discord.status = res?.status || 0;
        discord.sent = Boolean(res?.ok);
        if (!res?.ok) discord.error = `HTTP ${res?.status || 0}`;
      } catch (err) {
        discord.error = String(err?.message || err);
      } finally {
        if (timer) clearTimeout(timer);
      }
    })());
  }

  await Promise.allSettled(tasks);
  return {
    ok: telegram.sent || discord.sent,
    configured: true,
    telegram,
    discord
  };
}

function normalizePacificaCatalogSymbol(rawSym) {
  const raw = String(rawSym || '').trim();
  if (!raw || raw.includes('-')) return null;
  const upperSym = raw.toUpperCase();
  const baseSym = (/^k[A-Z0-9]+$/.test(raw) ? raw.slice(1) : raw).toUpperCase();
  return {
    symbol: upperSym,
    baseSymbol: baseSym,
    marketId: `${baseSym}-PERP`
  };
}

function formatCatalogStateRow(row, now = Date.now()) {
  const firstSeenAt = Number(row.first_seen_at || 0);
  const isSeed = Boolean(Number(row.is_seed || 0));
  const status = row.status === 'delisted' ? 'delisted' : 'active';
  const isNew = status === 'active' && !isSeed && firstSeenAt > 0 && now - firstSeenAt <= NEW_LISTING_WINDOW_MS;
  return {
    symbol: String(row.symbol || '').toUpperCase(),
    marketId: String(row.market_id || ''),
    status,
    maxLeverage: Number(row.max_leverage || 0),
    tickSize: Number(row.tick_size || 0),
    lotSize: Number(row.lot_size || 0),
    minOrderSize: Number(row.min_order_size || 0),
    missedPolls: Number(row.missed_polls || 0),
    isSeed,
    isNew,
    firstSeenAt,
    listedAt: firstSeenAt,
    lastSeenAt: Number(row.last_seen_at || 0),
    delistedAt: row.delisted_at ? Number(row.delisted_at) : null,
    updatedAt: Number(row.updated_at || 0)
  };
}

function formatNotificationRow(row) {
  return {
    id: String(row.id || ''),
    kind: String(row.kind || 'announcement'),
    severity: VALID_NOTIF_SEVERITIES.has(String(row.severity || '').toLowerCase())
      ? String(row.severity).toLowerCase()
      : 'info',
    title: String(row.title || ''),
    body: String(row.body || ''),
    marketId: String(row.market_id || ''),
    symbol: String(row.symbol || ''),
    actionUrl: String(row.action_url || ''),
    showBanner: Boolean(Number(row.show_banner || 0)),
    active: Boolean(Number(row.active ?? 1)),
    createdBy: String(row.created_by || 'system'),
    createdAt: Number(row.created_at || 0),
    expiresAt: row.expires_at ? Number(row.expires_at) : null
  };
}

async function insertPlatformNotification(db, row) {
  if (db) {
    await db
      .prepare(
        `INSERT INTO platform_notifications
          (id, kind, severity, title, body, market_id, symbol, action_url, show_banner, active, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        row.id,
        row.kind,
        row.severity,
        row.title,
        row.body,
        row.market_id,
        row.symbol,
        row.action_url,
        row.show_banner ? 1 : 0,
        row.active ? 1 : 0,
        row.created_by,
        row.created_at,
        row.expires_at ?? null
      )
      .run();
  } else {
    memoryStore.platformNotifications.set(row.id, { ...row });
  }
  return formatNotificationRow(row);
}

export async function getMarketCatalogState(env = {}, { now = Date.now() } = {}) {
  const db = getDb(env);
  let rawRows = [];
  if (db) {
    await ensureD1Schema(db);
    const res = await db.prepare('SELECT * FROM market_catalog_state ORDER BY symbol ASC').all();
    rawRows = Array.isArray(res?.results) ? res.results : [];
  } else {
    rawRows = Array.from(memoryStore.marketCatalogState.values()).sort((a, b) =>
      String(a.symbol || '').localeCompare(String(b.symbol || ''))
    );
  }

  const bySymbol = {};
  const newSymbols = [];
  const delistedSymbols = [];
  let activeCount = 0;
  let delistedCount = 0;

  const rows = rawRows.map((r) => {
    const formatted = formatCatalogStateRow(r, now);
    bySymbol[formatted.symbol] = {
      status: formatted.status,
      isNew: formatted.isNew,
      listedAt: formatted.listedAt,
      delistedAt: formatted.delistedAt,
      maxLeverage: formatted.maxLeverage
    };
    if (formatted.status === 'delisted') {
      delistedCount++;
      delistedSymbols.push(formatted.symbol);
    } else {
      activeCount++;
      if (formatted.isNew) newSymbols.push(formatted.symbol);
    }
    return formatted;
  });

  return {
    ok: true,
    activeCount,
    delistedCount,
    newSymbols,
    delistedSymbols,
    bySymbol,
    rows
  };
}

export async function syncPacificaCatalogDiff(
  env = {},
  { specs = null, now = Date.now(), minCatalogSize = 10, delistConfirmPolls = 2, fetchImpl = fetch } = {}
) {
  let rawSpecs = specs;
  if (!Array.isArray(rawSpecs)) {
    try {
      rawSpecs = await fetchPacificaInfo({ apiUrl: env?.PACIFICA_API_URL, timeoutMs: 4500 });
    } catch (err) {
      return {
        ok: false,
        skipped: true,
        reason: 'fetch_failed',
        error: String(err?.message || err),
        liveCount: 0
      };
    }
  }

  const liveMap = new Map();
  for (const s of rawSpecs) {
    if (s?.instrument_type && String(s.instrument_type).toLowerCase() !== 'perpetual') continue;
    const norm = normalizePacificaCatalogSymbol(s?.symbol);
    if (!norm) continue;
    liveMap.set(norm.symbol, {
      ...norm,
      maxLeverage: Number(s?.max_leverage || 0),
      tickSize: Number(s?.tick_size || 0),
      lotSize: Number(s?.lot_size || 0),
      minOrderSize: Number(s?.min_order_size || 0)
    });
  }

  if (liveMap.size < Math.max(1, Number(minCatalogSize || 10))) {
    return {
      ok: false,
      skipped: true,
      reason: 'insufficient_catalog_size',
      liveCount: liveMap.size
    };
  }

  const db = getDb(env);
  if (db) await ensureD1Schema(db);

  const existingMap = new Map();
  if (db) {
    const res = await db.prepare('SELECT * FROM market_catalog_state').all();
    for (const r of res?.results || []) {
      existingMap.set(String(r.symbol || '').toUpperCase(), r);
    }
  } else {
    for (const [k, v] of memoryStore.marketCatalogState.entries()) {
      existingMap.set(String(k).toUpperCase(), v);
    }
  }

  const upsertRow = async (row) => {
    if (db) {
      await db
        .prepare(
          `INSERT INTO market_catalog_state
            (symbol, market_id, status, max_leverage, tick_size, lot_size, min_order_size, missed_polls, is_seed, first_seen_at, last_seen_at, delisted_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(symbol) DO UPDATE SET
            market_id = excluded.market_id,
            status = excluded.status,
            max_leverage = excluded.max_leverage,
            tick_size = excluded.tick_size,
            lot_size = excluded.lot_size,
            min_order_size = excluded.min_order_size,
            missed_polls = excluded.missed_polls,
            is_seed = excluded.is_seed,
            first_seen_at = excluded.first_seen_at,
            last_seen_at = excluded.last_seen_at,
            delisted_at = excluded.delisted_at,
            updated_at = excluded.updated_at`
        )
        .bind(
          row.symbol,
          row.market_id,
          row.status,
          row.max_leverage,
          row.tick_size,
          row.lot_size,
          row.min_order_size,
          row.missed_polls,
          row.is_seed,
          row.first_seen_at,
          row.last_seen_at,
          row.delisted_at ?? null,
          row.updated_at
        )
        .run();
    } else {
      memoryStore.marketCatalogState.set(row.symbol, { ...row });
    }
  };

  // Initial seed: record baseline without spamming notifications
  if (existingMap.size === 0) {
    for (const item of liveMap.values()) {
      await upsertRow({
        symbol: item.symbol,
        market_id: item.marketId,
        status: 'active',
        max_leverage: item.maxLeverage,
        tick_size: item.tickSize,
        lot_size: item.lotSize,
        min_order_size: item.minOrderSize,
        missed_polls: 0,
        is_seed: 1,
        first_seen_at: now,
        last_seen_at: now,
        delisted_at: null,
        updated_at: now
      });
    }
    const catalogState = await getMarketCatalogState(env, { now });
    return {
      ok: true,
      seeded: true,
      activeCount: catalogState.activeCount,
      listed: [],
      delisted: [],
      specChanges: [],
      catalogState
    };
  }

  const listed = [];
  const delisted = [];
  const specChanges = [];
  const confirmThreshold = Math.max(1, Number(delistConfirmPolls || 2));

  // Check active live specs for new listings, relistings, and leverage updates
  for (const item of liveMap.values()) {
    const prev = existingMap.get(item.symbol);
    if (!prev || prev.status === 'delisted') {
      await upsertRow({
        symbol: item.symbol,
        market_id: item.marketId,
        status: 'active',
        max_leverage: item.maxLeverage,
        tick_size: item.tickSize,
        lot_size: item.lotSize,
        min_order_size: item.minOrderSize,
        missed_polls: 0,
        is_seed: 0,
        first_seen_at: now,
        last_seen_at: now,
        delisted_at: null,
        updated_at: now
      });
      const levText = item.maxLeverage > 0 ? `${item.maxLeverage}x` : '20x';
      const notif = await insertPlatformNotification(db, {
        id: `notif_list_${item.symbol}_${now}`,
        kind: 'listing',
        severity: 'success',
        title: `New Market Listed: ${item.baseSymbol}/USDC`,
        body: `${item.baseSymbol}/USDC perpetual is now live up to ${levText} leverage.`,
        market_id: item.marketId,
        symbol: item.symbol,
        action_url: `/trade/${item.marketId}`,
        show_banner: 0,
        active: 1,
        created_by: 'system',
        created_at: now,
        expires_at: null
      });
      listed.push({ symbol: item.symbol, marketId: item.marketId, maxLeverage: item.maxLeverage, notification: notif });
      continue;
    }

    const prevLev = Number(prev.max_leverage || 0);
    const levChanged = prevLev > 0 && item.maxLeverage > 0 && prevLev !== item.maxLeverage;
    await upsertRow({
      symbol: item.symbol,
      market_id: item.marketId,
      status: 'active',
      max_leverage: item.maxLeverage > 0 ? item.maxLeverage : prevLev,
      tick_size: item.tickSize > 0 ? item.tickSize : Number(prev.tick_size || 0),
      lot_size: item.lotSize > 0 ? item.lotSize : Number(prev.lot_size || 0),
      min_order_size: item.minOrderSize > 0 ? item.minOrderSize : Number(prev.min_order_size || 0),
      missed_polls: 0,
      is_seed: Number(prev.is_seed || 0),
      first_seen_at: Number(prev.first_seen_at || now),
      last_seen_at: now,
      delisted_at: null,
      updated_at: now
    });
    if (levChanged) {
      const notif = await insertPlatformNotification(db, {
        id: `notif_spec_${item.symbol}_${now}`,
        kind: 'spec_change',
        severity: 'info',
        title: `${item.baseSymbol}/USDC Leverage Updated`,
        body: `Max leverage updated from ${prevLev}x to ${item.maxLeverage}x.`,
        market_id: item.marketId,
        symbol: item.symbol,
        action_url: `/trade/${item.marketId}`,
        show_banner: 0,
        active: 1,
        created_by: 'system',
        created_at: now,
        expires_at: null
      });
      specChanges.push({
        symbol: item.symbol,
        marketId: item.marketId,
        fromLeverage: prevLev,
        toLeverage: item.maxLeverage,
        notification: notif
      });
    }
  }

  // Check active rows missing from live specs (2-strike confirmation to avoid false delists)
  for (const prev of existingMap.values()) {
    const sym = String(prev.symbol || '').toUpperCase();
    if (!sym || prev.status !== 'active' || liveMap.has(sym)) continue;
    const nextMissed = Number(prev.missed_polls || 0) + 1;
    const norm = normalizePacificaCatalogSymbol(sym) || { symbol: sym, baseSymbol: sym, marketId: prev.market_id || `${sym}-PERP` };
    if (nextMissed >= confirmThreshold) {
      await upsertRow({
        symbol: sym,
        market_id: norm.marketId,
        status: 'delisted',
        max_leverage: Number(prev.max_leverage || 0),
        tick_size: Number(prev.tick_size || 0),
        lot_size: Number(prev.lot_size || 0),
        min_order_size: Number(prev.min_order_size || 0),
        missed_polls: nextMissed,
        is_seed: Number(prev.is_seed || 0),
        first_seen_at: Number(prev.first_seen_at || now),
        last_seen_at: Number(prev.last_seen_at || now),
        delisted_at: now,
        updated_at: now
      });
      const notif = await insertPlatformNotification(db, {
        id: `notif_delist_${sym}_${now}`,
        kind: 'delisting',
        severity: 'warning',
        title: `Market Delisted: ${norm.baseSymbol}/USDC`,
        body: `${norm.baseSymbol}/USDC perpetual has been delisted from active order routing. Please close any remaining open positions.`,
        market_id: norm.marketId,
        symbol: sym,
        action_url: `/trade/${norm.marketId}`,
        show_banner: 0,
        active: 1,
        created_by: 'system',
        created_at: now,
        expires_at: null
      });
      delisted.push({ symbol: sym, marketId: norm.marketId, notification: notif });
    } else {
      await upsertRow({
        symbol: sym,
        market_id: norm.marketId,
        status: 'active',
        max_leverage: Number(prev.max_leverage || 0),
        tick_size: Number(prev.tick_size || 0),
        lot_size: Number(prev.lot_size || 0),
        min_order_size: Number(prev.min_order_size || 0),
        missed_polls: nextMissed,
        is_seed: Number(prev.is_seed || 0),
        first_seen_at: Number(prev.first_seen_at || now),
        last_seen_at: Number(prev.last_seen_at || now),
        delisted_at: null,
        updated_at: now
      });
    }
  }

  if (listed.length > 0 || delisted.length > 0) {
    const parts = [];
    if (listed.length > 0) parts.push(`Listed (${listed.length}): ${listed.map((x) => x.symbol).join(', ')}`);
    if (delisted.length > 0) parts.push(`Delisted (${delisted.length}): ${delisted.map((x) => x.symbol).join(', ')}`);
    await notifyAdminWebhook(env, {
      event: delisted.length > 0 ? 'delisting' : 'listing',
      title: `Bitmae Market Catalog Update`,
      body: parts.join('\n'),
      fields: [
        { name: 'Active Markets', value: String(liveMap.size), inline: true },
        { name: 'New', value: String(listed.length), inline: true },
        { name: 'Delisted', value: String(delisted.length), inline: true }
      ],
      fetchImpl
    }).catch(() => {});
  }

  const catalogState = await getMarketCatalogState(env, { now });
  return {
    ok: true,
    seeded: false,
    activeCount: catalogState.activeCount,
    listed,
    delisted,
    specChanges,
    catalogState
  };
}

export async function listPlatformNotifications(
  env = {},
  { limit = 40, includeInactive = false, now = Date.now() } = {}
) {
  const safeLimit = Math.max(1, Math.min(200, Number(limit || 40)));
  const db = getDb(env);
  let rawRows = [];
  if (db) {
    await ensureD1Schema(db);
    const sql = includeInactive
      ? 'SELECT * FROM platform_notifications ORDER BY created_at DESC LIMIT ?'
      : 'SELECT * FROM platform_notifications WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC LIMIT ?';
    const res = includeInactive
      ? await db.prepare(sql).bind(safeLimit).all()
      : await db.prepare(sql).bind(now, safeLimit).all();
    rawRows = Array.isArray(res?.results) ? res.results : [];
  } else {
    rawRows = Array.from(memoryStore.platformNotifications.values())
      .filter((r) => {
        if (includeInactive) return true;
        if (!Number(r.active ?? 1)) return false;
        if (r.expires_at && Number(r.expires_at) <= now) return false;
        return true;
      })
      .sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0))
      .slice(0, safeLimit);
  }

  const notifications = rawRows.map(formatNotificationRow);
  const activeBanner =
    notifications.find((n) => n.active && n.showBanner && (!n.expiresAt || n.expiresAt > now)) || null;
  const catalogState = await getMarketCatalogState(env, { now });

  return {
    ok: true,
    notifications,
    activeBanner,
    newSymbols: catalogState.newSymbols,
    delistedSymbols: catalogState.delistedSymbols,
    catalogSummary: {
      activeCount: catalogState.activeCount,
      delistedCount: catalogState.delistedCount
    }
  };
}

export async function adminManageNotifications(
  env = {},
  { actor = '', action = '', payload = {}, now = Date.now(), fetchImpl = fetch } = {}
) {
  const db = getDb(env);
  if (db) await ensureD1Schema(db);

  if (action === 'create_announcement') {
    const title = String(payload?.title || '').trim().slice(0, 140);
    const body = String(payload?.body || '').trim().slice(0, 600);
    if (!title || !body) throw makeHttpError('Announcement title and message are required.', 400);
    const rawSev = String(payload?.severity || 'info').toLowerCase();
    const severity = VALID_NOTIF_SEVERITIES.has(rawSev) ? rawSev : 'info';
    const marketId = String(payload?.marketId || '').trim().toUpperCase().slice(0, 32);
    const symbol = marketId ? marketId.replace(/-PERP$/i, '') : String(payload?.symbol || '').trim().toUpperCase().slice(0, 24);
    const actionUrl = String(payload?.actionUrl || (marketId ? `/trade/${marketId}` : '')).trim().slice(0, 160);
    const showBanner = Boolean(payload?.showBanner);
    const expHours = Number(payload?.expiresInHours || 0);
    const expiresAt = Number.isFinite(expHours) && expHours > 0 ? now + Math.round(expHours * 3_600_000) : null;

    const notif = await insertPlatformNotification(db, {
      id: `notif_ann_${makeUuid().slice(0, 12)}`,
      kind: 'announcement',
      severity,
      title,
      body,
      market_id: marketId,
      symbol,
      action_url: actionUrl,
      show_banner: showBanner ? 1 : 0,
      active: 1,
      created_by: String(actor || 'admin'),
      created_at: now,
      expires_at: expiresAt
    });

    let webhook = null;
    if (payload?.sendWebhook) {
      webhook = await notifyAdminWebhook(env, {
        event: severity,
        title,
        body,
        fields: [
          ...(marketId ? [{ name: 'Market', value: marketId, inline: true }] : []),
          { name: 'Banner', value: showBanner ? 'Pinned' : 'Inbox Only', inline: true }
        ],
        fetchImpl
      }).catch(() => null);
    }

    return { ok: true, notification: notif, webhook };
  }

  if (action === 'toggle_notification') {
    const id = String(payload?.id || '').trim();
    if (!id) throw makeHttpError('Notification ID is required.', 400);
    const activeVal = payload?.active ? 1 : 0;
    if (db) {
      const existing = await db.prepare('SELECT * FROM platform_notifications WHERE id = ?').bind(id).first();
      if (!existing) throw makeHttpError('Notification not found.', 404);
      await db.prepare('UPDATE platform_notifications SET active = ? WHERE id = ?').bind(activeVal, id).run();
      const updated = await db.prepare('SELECT * FROM platform_notifications WHERE id = ?').bind(id).first();
      return { ok: true, notification: formatNotificationRow(updated) };
    }
    const existing = memoryStore.platformNotifications.get(id);
    if (!existing) throw makeHttpError('Notification not found.', 404);
    const updated = { ...existing, active: activeVal };
    memoryStore.platformNotifications.set(id, updated);
    return { ok: true, notification: formatNotificationRow(updated) };
  }

  if (action === 'sync_catalog') {
    const out = await syncPacificaCatalogDiff(env, {
      specs: Array.isArray(payload?.specs) ? payload.specs : null,
      now,
      delistConfirmPolls: Number(payload?.delistConfirmPolls || 2),
      fetchImpl
    });
    return out;
  }

  if (action === 'test_webhook') {
    const webhook = await notifyAdminWebhook(env, {
      event: 'info',
      title: 'Bitmae Alert Webhook Connected',
      body: 'Test notification triggered from Bitmae Admin console.',
      fields: [{ name: 'Admin', value: String(actor || 'admin'), inline: true }],
      fetchImpl
    });
    return { ok: true, webhook };
  }

  throw makeHttpError(`Unsupported notification admin action: ${action}`, 400);
}
