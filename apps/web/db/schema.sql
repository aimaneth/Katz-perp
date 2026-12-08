-- Katz Perps Cloudflare D1 Schema
-- Apply locally or to production via:
--   npx wrangler d1 execute katz-db --remote --file=./db/schema.sql

CREATE TABLE IF NOT EXISTS platform_config (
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
);

CREATE TABLE IF NOT EXISTS trader_stats (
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
);

CREATE INDEX IF NOT EXISTS idx_trader_stats_points ON trader_stats (points DESC);
CREATE INDEX IF NOT EXISTS idx_trader_stats_vol30d ON trader_stats (volume_30d DESC);

CREATE TABLE IF NOT EXISTS referrals (
  referee_wallet TEXT PRIMARY KEY,
  referrer_wallet TEXT NOT NULL,
  referred_volume_usd REAL NOT NULL DEFAULT 0,
  kickback_earned_usd REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals (referrer_wallet);

CREATE TABLE IF NOT EXISTS feed_posts (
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
);

CREATE INDEX IF NOT EXISTS idx_feed_posts_created ON feed_posts (parent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feed_posts_market ON feed_posts (market_id, created_at DESC);

CREATE TABLE IF NOT EXISTS feed_likes (
  post_id TEXT NOT NULL,
  wallet TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, wallet)
);
