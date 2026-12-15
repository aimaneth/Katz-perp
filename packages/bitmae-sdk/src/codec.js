/**
 * Byte-exact Zero-Copy Binary Codecs for Bitmae Solana Programs v2 (`bitmae-program` & `bitmae-matcher`).
 *
 * Every byte offset, field size, and struct length matches `crates/bitmae-program/src/state.rs`,
 * `crates/bitmae-program/src/instruction.rs`, and `crates/bitmae-program/src/security.rs`
 * with exact 8-byte alignment on both host and Solana BPF.
 */

export const SLAB_MAGIC = 'BITMSLAB';
export const MARGIN_MAGIC = 'BITMMARG';
export const SESSION_MAGIC = 'BITMSESS';
export const MATCHER_MAGIC = 'BITMMTCH';
export const SESSION_AUTH_DOMAIN = 'BITM_SESSION_V1';

export const ACCOUNT_VERSION = 2;
export const BOOK_ORDER_SIZE = 64;
export const MAKER_FILL_EVENT_SIZE = 64;
export const MARKET_SLAB_SIZE = 6736;
export const POSITION_SLOT_SIZE = 64;
export const MARGIN_ACCOUNT_SIZE = 664;
export const SESSION_KEY_SIZE = 136;
export const MATCHER_STATE_SIZE = 128;
export const SESSION_AUTH_MSG_LEN = 153;
export const MAX_BOOK_LEVELS = 32;
export const MAX_PENDING_FILLS = 32;
export const MAX_POSITIONS = 8;

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map([...BASE58_ALPHABET].map((c, i) => [c, i]));

export function bytesToBase58(bytes) {
  if (!bytes || bytes.length === 0) return '';
  let digits = [0];
  for (let i = 0; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (let k = 0; k < bytes.length && bytes[k] === 0; k++) out += '1';
  for (let q = digits.length - 1; q >= 0; q--) out += BASE58_ALPHABET[digits[q]];
  return out;
}

export function base58ToBytes(str, expectedLen = 32) {
  const s = String(str || '').trim();
  if (!s) return new Uint8Array(expectedLen);
  const bytes = [0];
  for (let i = 0; i < s.length; i++) {
    const val = BASE58_MAP.get(s[i]);
    if (val === undefined) throw new Error(`Invalid base58 character: ${s[i]}`);
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (let k = 0; k < s.length && s[k] === '1'; k++) bytes.push(0);
  const raw = new Uint8Array(bytes.reverse());
  if (expectedLen && raw.length !== expectedLen) {
    if (raw.length < expectedLen) {
      const padded = new Uint8Array(expectedLen);
      padded.set(raw, expectedLen - raw.length);
      return padded;
    }
    throw new Error(`Decoded base58 length ${raw.length} != ${expectedLen}`);
  }
  return raw;
}

export function hexToBytes(hex, expectedLen = 32) {
  const clean = String(hex || '').replace(/^0x/i, '').trim();
  const out = new Uint8Array(expectedLen);
  for (let i = 0; i < Math.min(expectedLen, Math.floor(clean.length / 2)); i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function readAscii(bytes, offset, len) {
  const slice = bytes.subarray(offset, offset + len);
  const end = slice.indexOf(0);
  const clean = end >= 0 ? slice.subarray(0, end) : slice;
  return new TextDecoder().decode(clean);
}

function writeAscii(str, len) {
  const out = new Uint8Array(len);
  const enc = new TextEncoder().encode(String(str || ''));
  out.set(enc.subarray(0, len));
  return out;
}

function readI128Le(view, offset) {
  const lo = view.getBigUint64(offset, true);
  const hi = view.getBigInt64(offset + 8, true);
  return (hi << 64n) | lo;
}

function decodeBookOrder(bytes, view, base) {
  return {
    orderId: view.getBigUint64(base, true),
    price: Number(view.getBigUint64(base + 8, true)) / 1_000_000,
    sizeBase: Number(view.getBigUint64(base + 16, true)) / 1_000_000,
    owner: bytesToBase58(bytes.subarray(base + 24, base + 56)),
    side: bytes[base + 56],
    tif: bytes[base + 57],
    reduceOnly: bytes[base + 58] !== 0,
    active: bytes[base + 59] !== 0
  };
}

function decodeMakerFillEvent(bytes, view, base) {
  return {
    orderId: view.getBigUint64(base, true),
    maker: bytesToBase58(bytes.subarray(base + 8, base + 40)),
    fillPrice: Number(view.getBigUint64(base + 40, true)) / 1_000_000,
    fillSizeBase: Number(view.getBigUint64(base + 48, true)) / 1_000_000,
    side: bytes[base + 56],
    settled: bytes[base + 57] !== 0
  };
}

export function decodeMarketSlab(bytes) {
  if (!bytes || bytes.length < MARKET_SLAB_SIZE) {
    throw new Error(`MarketSlab buffer too short (${bytes?.length || 0} < ${MARKET_SLAB_SIZE})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const discriminator = readAscii(bytes, 0, 8);
  if (discriminator !== SLAB_MAGIC) {
    throw new Error(`Invalid MarketSlab magic: ${discriminator}`);
  }

  const bids = [];
  for (let i = 0; i < MAX_BOOK_LEVELS; i++) {
    const o = decodeBookOrder(bytes, view, 592 + i * BOOK_ORDER_SIZE);
    if (o.active) bids.push(o);
  }
  const asks = [];
  for (let i = 0; i < MAX_BOOK_LEVELS; i++) {
    const o = decodeBookOrder(bytes, view, 2640 + i * BOOK_ORDER_SIZE);
    if (o.active) asks.push(o);
  }
  const pendingFills = [];
  for (let i = 0; i < MAX_PENDING_FILLS; i++) {
    const f = decodeMakerFillEvent(bytes, view, 4688 + i * MAKER_FILL_EVENT_SIZE);
    if (f.orderId > 0n && !f.settled) pendingFills.push(f);
  }

  return {
    discriminator,
    version: bytes[8],
    marketKind: bytes[9],
    isSettled: bytes[10] !== 0,
    delegatedEr: bytes[11] !== 0,
    bump: bytes[12],
    marketId: view.getUint16(14, true),
    maxLeverage: view.getUint16(16, true),
    imrBps: view.getUint16(18, true),
    mmrBps: view.getUint16(20, true),
    takerFeeBps: view.getUint16(22, true),
    makerRebateBps: view.getUint16(24, true),
    bidCount: view.getUint16(26, true),
    askCount: view.getUint16(28, true),
    pendingFillCount: view.getUint16(30, true),
    symbol: readAscii(bytes, 32, 16),
    authority: bytesToBase58(bytes.subarray(48, 80)),
    matcherProgram: bytesToBase58(bytes.subarray(80, 112)),
    matcherState: bytesToBase58(bytes.subarray(112, 144)),
    vaultUsdc: bytesToBase58(bytes.subarray(240, 272)),
    vaultSol: bytesToBase58(bytes.subarray(272, 304)),
    vaultJitosol: bytesToBase58(bytes.subarray(304, 336)),
    usdcMint: bytesToBase58(bytes.subarray(336, 368)),
    solMint: bytesToBase58(bytes.subarray(368, 400)),
    jitosolMint: bytesToBase58(bytes.subarray(400, 432)),
    markPrice: Number(view.getBigUint64(432, true)) / 1_000_000,
    oraclePrice: Number(view.getBigUint64(440, true)) / 1_000_000,
    oracleConf: Number(view.getBigUint64(448, true)) / 1_000_000,
    lastOracleTs: Number(view.getBigInt64(456, true)),
    lastFundingTs: Number(view.getBigInt64(464, true)),
    expiryTs: Number(view.getBigInt64(472, true)),
    settlementPrice: Number(view.getBigUint64(480, true)) / 1_000_000,
    cumFundingLong: readI128Le(view, 488),
    cumFundingShort: readI128Le(view, 504),
    oiLongBase: Number(view.getBigUint64(520, true)) / 1_000_000,
    oiShortBase: Number(view.getBigUint64(528, true)) / 1_000_000,
    vaultBalanceUsd: Number(view.getBigUint64(536, true)) / 1_000_000,
    protectedPrincipalUsd: Number(view.getBigUint64(544, true)) / 1_000_000,
    totalPositivePnlUsd: Number(view.getBigUint64(552, true)) / 1_000_000,
    insuranceFundUsd: Number(view.getBigUint64(560, true)) / 1_000_000,
    haircutRatio: Number(view.getBigUint64(568, true)) / 1_000_000,
    nextOrderId: view.getBigUint64(576, true),
    totalTrades: Number(view.getBigUint64(584, true)),
    bids,
    asks,
    pendingFills
  };
}

export function decodeMarginAccount(bytes) {
  if (!bytes || bytes.length < MARGIN_ACCOUNT_SIZE) {
    throw new Error(`MarginAccount buffer too short (${bytes?.length || 0} < ${MARGIN_ACCOUNT_SIZE})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const discriminator = readAscii(bytes, 0, 8);
  if (discriminator !== MARGIN_MAGIC) {
    throw new Error(`Invalid MarginAccount magic: ${discriminator}`);
  }

  const positions = [];
  for (let i = 0; i < MAX_POSITIONS; i++) {
    const base = 152 + i * POSITION_SLOT_SIZE;
    const active = bytes[base + 2] !== 0;
    if (!active) continue;
    positions.push({
      marketId: view.getUint16(base, true),
      isCross: bytes[base + 3] !== 0,
      leverage: view.getUint16(base + 4, true),
      sizeSigned: Number(view.getBigInt64(base + 8, true)) / 1_000_000,
      entryPrice: Number(view.getBigUint64(base + 16, true)) / 1_000_000,
      isolatedMarginUsd: Number(view.getBigUint64(base + 24, true)) / 1_000_000,
      entryCumFunding: readI128Le(view, base + 32),
      tpPrice: Number(view.getBigUint64(base + 48, true)) / 1_000_000,
      slPrice: Number(view.getBigUint64(base + 56, true)) / 1_000_000
    });
  }

  return {
    discriminator,
    version: bytes[8],
    hasPasskey: bytes[9] !== 0,
    delegatedEr: bytes[10] !== 0,
    isCross: bytes[11] !== 0,
    activePositions: bytes[12],
    passkeyParity: bytes[13],
    bump: bytes[14],
    owner: bytesToBase58(bytes.subarray(48, 80)),
    usdcBalance: Number(view.getBigUint64(80, true)) / 1_000_000,
    solBalance: Number(view.getBigUint64(88, true)) / 1_000_000,
    jitosolBalance: Number(view.getBigUint64(96, true)) / 1_000_000,
    realizedPnlUsd: Number(view.getBigInt64(104, true)) / 1_000_000,
    warmingPnlUsd: Number(view.getBigUint64(112, true)) / 1_000_000,
    warmupStartSlot: Number(view.getBigUint64(120, true)),
    totalVolumeUsd: Number(view.getBigUint64(128, true)) / 1_000_000,
    passkeyNonce: Number(view.getBigUint64(136, true)),
    openOrderNotionalUsd: Number(view.getBigUint64(144, true)) / 1_000_000,
    positions
  };
}

export function decodeSessionKey(bytes) {
  if (!bytes || bytes.length < SESSION_KEY_SIZE) {
    throw new Error(`SessionKey buffer too short (${bytes?.length || 0} < ${SESSION_KEY_SIZE})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const discriminator = readAscii(bytes, 0, 8);
  if (discriminator !== SESSION_MAGIC) {
    throw new Error(`Invalid SessionKey magic: ${discriminator}`);
  }
  return {
    discriminator,
    version: bytes[8],
    canWithdraw: bytes[9] !== 0,
    revoked: bytes[10] !== 0,
    authMode: bytes[11],
    maxLeverage: view.getUint16(12, true),
    bump: bytes[14],
    owner: bytesToBase58(bytes.subarray(16, 48)),
    delegate: bytesToBase58(bytes.subarray(48, 80)),
    maxNotionalUsd: Number(view.getBigUint64(80, true)) / 1_000_000,
    maxCumulativeNotionalUsd: Number(view.getBigUint64(88, true)) / 1_000_000,
    allowedMarketsBitmap: view.getBigUint64(96, true),
    expirySlot: Number(view.getBigUint64(104, true)),
    createdSlot: Number(view.getBigUint64(112, true)),
    ordersPlaced: Number(view.getBigUint64(120, true)),
    notionalSpentUsd: Number(view.getBigUint64(128, true)) / 1_000_000
  };
}

/**
 * Canonical 153-byte `BITM_SESSION_V1` authorization payload for Secp256r1 passkey signing.
 * Matches `crates/bitmae-program/src/security.rs::build_session_auth_message`.
 */
export function buildSessionAuthMessage({
  programId,
  owner,
  delegate,
  maxNotionalUsd,
  maxCumulativeNotionalUsd,
  maxLeverage,
  allowedMarketsBitmap = 0xffffn,
  expirySlot,
  passkeyNonce = 0
}) {
  const buf = new Uint8Array(SESSION_AUTH_MSG_LEN);
  const view = new DataView(buf.buffer);
  buf.set(new TextEncoder().encode(SESSION_AUTH_DOMAIN), 0);
  buf.set(base58ToBytes(programId, 32), 15);
  buf.set(base58ToBytes(owner, 32), 47);
  buf.set(base58ToBytes(delegate, 32), 79);
  view.setBigUint64(111, toMicro(maxNotionalUsd), true);
  view.setBigUint64(119, toMicro(maxCumulativeNotionalUsd ?? Number(maxNotionalUsd) * 10), true);
  view.setUint16(127, maxLeverage, true);
  view.setBigUint64(129, BigInt(allowedMarketsBitmap), true);
  view.setBigUint64(137, BigInt(expirySlot), true);
  view.setBigUint64(145, BigInt(passkeyNonce), true);
  return buf;
}

// -----------------------------------------------------------------------------
// Instruction Binary Encoders (matching crates/bitmae-program/src/instruction.rs v2)
// -----------------------------------------------------------------------------

const toMicro = (v) => BigInt(Math.max(0, Math.round(Number(v || 0) * 1_000_000)));

export function encodeInitializeMarket(params) {
  const buf = new Uint8Array(399);
  const view = new DataView(buf.buffer);
  buf[0] = 0;
  view.setUint16(1, params.marketId ?? 0, true);
  buf[3] = params.marketKind ?? 0;
  buf[4] = params.slabBump ?? 255;
  view.setUint16(5, params.maxLeverage ?? 20, true);
  view.setUint16(7, params.imrBps ?? 500, true);
  view.setUint16(9, params.mmrBps ?? 250, true);
  view.setUint16(11, Math.round(params.takerFeeBps ?? 5), true);
  view.setUint16(13, Math.round(params.makerRebateBps ?? 1), true);
  view.setBigUint64(15, toMicro(params.initialPrice), true);
  view.setBigInt64(23, BigInt(params.expiryTs ?? 0), true);
  buf.set(writeAscii(params.symbol, 16), 31);
  buf.set(hexToBytes(params.oracleFeedId, 32), 47);
  buf.set(hexToBytes(params.solOracleFeedId, 32), 79);
  buf.set(hexToBytes(params.jitosolOracleFeedId, 32), 111);
  buf.set(base58ToBytes(params.vaultUsdc, 32), 143);
  buf.set(base58ToBytes(params.vaultSol, 32), 175);
  buf.set(base58ToBytes(params.vaultJitosol, 32), 207);
  buf.set(base58ToBytes(params.usdcMint, 32), 239);
  buf.set(base58ToBytes(params.solMint, 32), 271);
  buf.set(base58ToBytes(params.jitosolMint, 32), 303);
  buf.set(base58ToBytes(params.matcherProgram, 32), 335);
  buf.set(base58ToBytes(params.matcherState, 32), 367);
  return buf;
}

export function encodeDepositCollateral({ assetKind = 0, amount, marginBump = 255 }) {
  const buf = new Uint8Array(11);
  const view = new DataView(buf.buffer);
  buf[0] = 1;
  buf[1] = assetKind;
  view.setBigUint64(2, toMicro(amount), true);
  buf[10] = marginBump & 0xff;
  return buf;
}

export function encodeWithdrawCollateral({ assetKind = 0, amount }) {
  const buf = new Uint8Array(10);
  const view = new DataView(buf.buffer);
  buf[0] = 2;
  buf[1] = assetKind;
  view.setBigUint64(2, toMicro(amount), true);
  return buf;
}

export function encodeRegisterSessionKey({
  delegate,
  maxNotionalUsd = 500,
  maxCumulativeNotionalUsd = Number(maxNotionalUsd) * 10,
  maxLeverage = 10,
  allowedMarketsBitmap = 0xffffn,
  ttlSlots = 216_000,
  authMode = 0,
  passkeyPubkey = new Uint8Array(33),
  sessionBump = 255,
  marginBump = 255
}) {
  const buf = new Uint8Array(103);
  const view = new DataView(buf.buffer);
  buf[0] = 3;
  buf.set(base58ToBytes(delegate, 32), 1);
  view.setBigUint64(33, toMicro(maxNotionalUsd), true);
  view.setBigUint64(41, toMicro(Math.max(Number(maxNotionalUsd), Number(maxCumulativeNotionalUsd))), true);
  view.setUint16(49, maxLeverage, true);
  view.setBigUint64(51, BigInt(allowedMarketsBitmap), true);
  view.setBigUint64(59, BigInt(ttlSlots), true);
  buf[67] = authMode;
  buf.set(passkeyPubkey.subarray(0, 33), 68);
  buf[101] = sessionBump & 0xff;
  buf[102] = marginBump & 0xff;
  return buf;
}

export function encodeRevokeSessionKey() {
  return new Uint8Array([4]);
}

export function encodePlaceOrder({
  side = 0,
  orderType = 0,
  tif = 0,
  reduceOnly = false,
  leverage = 10,
  isCross = true,
  limitPrice = 0,
  sizeBase = 0,
  tpPrice = 0,
  slPrice = 0
}) {
  const buf = new Uint8Array(40);
  const view = new DataView(buf.buffer);
  buf[0] = 5;
  buf[1] = side;
  buf[2] = orderType;
  buf[3] = tif;
  buf[4] = reduceOnly ? 1 : 0;
  view.setUint16(5, leverage, true);
  buf[7] = isCross ? 1 : 0;
  view.setBigUint64(8, toMicro(limitPrice), true);
  view.setBigUint64(16, toMicro(sizeBase), true);
  view.setBigUint64(24, toMicro(tpPrice), true);
  view.setBigUint64(32, toMicro(slPrice), true);
  return buf;
}

export function encodeCancelOrder(orderId) {
  const buf = new Uint8Array(9);
  const view = new DataView(buf.buffer);
  buf[0] = 6;
  view.setBigUint64(1, BigInt(orderId), true);
  return buf;
}

export function encodeCancelAllOrders() {
  return new Uint8Array([7]);
}

export function encodeLiquidate() {
  return new Uint8Array([8]);
}

export function encodeSettleBoundedMarket(outcomeYes = true) {
  return new Uint8Array([9, outcomeYes ? 1 : 0]);
}

export function encodeDelegateToEphemeral({ validUntilMs = Date.now() + 3600_000, commitFrequencyMs = 1000 } = {}) {
  const buf = new Uint8Array(13);
  const view = new DataView(buf.buffer);
  buf[0] = 10;
  view.setBigUint64(1, BigInt(validUntilMs), true);
  view.setUint32(9, commitFrequencyMs, true);
  return buf;
}

export function encodeSettleMakerFills() {
  return new Uint8Array([13]);
}

export function encodeUpdateBoundedOracle(newPrice) {
  const buf = new Uint8Array(9);
  const view = new DataView(buf.buffer);
  buf[0] = 14;
  view.setBigUint64(1, toMicro(newPrice), true);
  return buf;
}

export function encodeInitializeMatcher({
  marketSlab,
  baseSpreadBps = 4,
  skewKBps = 40,
  confMultBps = 10_000,
  maxInventoryBase = 50_000,
  bump = 255
}) {
  const buf = new Uint8Array(48);
  const view = new DataView(buf.buffer);
  buf[0] = 0;
  buf.set(base58ToBytes(marketSlab, 32), 1);
  view.setUint16(33, baseSpreadBps, true);
  view.setUint16(35, skewKBps, true);
  view.setUint16(37, confMultBps, true);
  view.setBigUint64(39, toMicro(maxInventoryBase), true);
  buf[47] = bump & 0xff;
  return buf;
}
