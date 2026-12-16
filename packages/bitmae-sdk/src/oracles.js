/**
 * Live Oracle & Global Market Data Feed Client for Bitmae
 *
 * 1. Solana On-Chain Pyth `PriceUpdateV2` Pull/Push PDAs (via `getMultipleAccounts` — zero API key required)
 *    + optional authenticated Pyth Pro Hermes v2 (`PYTH_API_KEY`).
 * 2. Globally accessible OHLCV & ticker feeds: OKX SWAP + Hyperliquid L1 ->
 *    Pyth Benchmarks -> Binance Futures -> deterministic live-anchored fallback.
 */

import { address, getProgramDerivedAddress } from '@solana/addresses';
import { PYTH_PUSH_ORACLE_PROGRAM_ID } from './clusters.js';
import { hexToBytes } from './codec.js';
import {
  fetchPacificaBook,
  fetchPacificaKlines,
  fetchPacificaPrices,
  fetchPacificaTrades
} from './engines/pacifica.js';
import { BITMAE_MARKETS } from './markets.js';
import { quotePropAmm } from './math.js';

export const DEFAULT_PYTH_HERMES_URL = 'https://hermes.pyth.network';
export const DEFAULT_PYTH_BENCHMARKS_URL = 'https://benchmarks.pyth.network/v1/shims/tradingview/history';
export const DEFAULT_OKX_API_URL = 'https://www.okx.com';
export const DEFAULT_HYPERLIQUID_API_URL = 'https://api.hyperliquid.xyz/info';

const PYTH_PRICE_UPDATE_V2_DISC = [34, 241, 35, 99, 157, 126, 244, 205];

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 3000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      headers: { accept: 'application/json', ...(options.headers || {}) },
      signal: ctrl?.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function raceFirstValid(tasks) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error('No live feed tasks available');
  }
  return Promise.any(tasks.map((fn) => fn()));
}

/**
 * Decodes a Solana Pyth `PriceUpdateV2` account byte buffer (matching `crates/bitmae-program/src/oracle.rs`).
 */
export function decodePythPriceUpdateV2(bytes) {
  if (!bytes || bytes.length < 101) return null;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PYTH_PRICE_UPDATE_V2_DISC[i]) return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const verificationLevel = bytes[40];
  const rawPrice = Number(view.getBigInt64(73, true));
  const rawConf = Number(view.getBigUint64(81, true));
  const expo = view.getInt32(89, true);
  const publishTime = Number(view.getBigInt64(93, true)) * 1000;
  if (!Number.isFinite(rawPrice) || !Number.isFinite(expo) || rawPrice <= 0) return null;
  const scale = Math.pow(10, expo);
  const price = rawPrice * scale;
  const conf = rawConf * scale;
  if (!Number.isFinite(price) || price <= 0) return null;
  return {
    price,
    conf,
    confBps: (conf / price) * 10_000,
    expo,
    publishTime,
    verificationLevel
  };
}

/**
 * Reads live on-chain Pyth `PriceUpdateV2` accounts directly from Solana JSON-RPC (`getMultipleAccounts`).
 */
export async function fetchPythOnChainPrices(markets = BITMAE_MARKETS, rpcUrl = '') {
  if (!rpcUrl) return {};
  const feeds = markets.filter((m) => Boolean(m.pythFeedId));
  if (feeds.length === 0) return {};

  const shardBuf = new Uint8Array([0, 0]);
  const derived = await Promise.all(
    feeds.map(async (m) => {
      const [pda] = await getProgramDerivedAddress({
        programAddress: address(PYTH_PUSH_ORACLE_PROGRAM_ID),
        seeds: [shardBuf, hexToBytes(m.pythFeedId, 32)]
      });
      return { market: m, pda };
    })
  );

  const res = await fetchJsonWithTimeout(
    rpcUrl,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'bitmae-pyth-onchain',
        method: 'getMultipleAccounts',
        params: [derived.map((d) => d.pda), { encoding: 'base64', commitment: 'confirmed' }]
      })
    },
    4000
  );

  const values = Array.isArray(res?.result?.value) ? res.result.value : [];
  const out = {};
  const now = Date.now();
  for (let i = 0; i < derived.length; i++) {
    const acc = values[i];
    const b64 = acc?.data?.[0];
    if (!b64) continue;
    try {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const parsed = decodePythPriceUpdateV2(raw);
      if (!parsed) continue;
      out[derived[i].market.id] = {
        oraclePrice: parsed.price,
        oracleConf: parsed.conf,
        confBps: parsed.confBps,
        publishTime: parsed.publishTime,
        ageMs: Math.max(0, now - parsed.publishTime),
        verificationLevel: parsed.verificationLevel,
        account: derived[i].pda,
        owner: acc.owner
      };
    } catch {
      // skip invalid account bytes
    }
  }
  return out;
}

function parsePythPriceEntry(entry) {
  if (!entry?.price) return null;
  const raw = Number(entry.price.price);
  const expo = Number(entry.price.expo);
  const confRaw = Number(entry.price.conf || 0);
  if (!Number.isFinite(raw) || !Number.isFinite(expo)) return null;
  const scale = Math.pow(10, expo);
  const price = raw * scale;
  const conf = confRaw * scale;
  const publishTime = Number(entry.price.publish_time || 0) * 1000;
  return {
    id: String(entry.id || '').replace(/^0x/i, '').toLowerCase(),
    price,
    conf,
    confBps: price > 0 ? (conf / price) * 10_000 : 0,
    publishTime
  };
}

export async function fetchPythLatestPrices(
  markets = BITMAE_MARKETS,
  hermesUrl = DEFAULT_PYTH_HERMES_URL,
  { pythApiKey = '' } = {}
) {
  const feeds = markets.filter((m) => Boolean(m.pythFeedId));
  if (feeds.length === 0) return {};

  const qs = feeds.map((m) => `ids[]=${encodeURIComponent(m.pythFeedId)}`).join('&');
  const url = `${hermesUrl.replace(/\/$/, '')}/v2/updates/price/latest?${qs}&ignore_invalid_price_ids=true`;
  const headers = pythApiKey ? { Authorization: `Bearer ${pythApiKey}` } : {};

  const json = await fetchJsonWithTimeout(url, { headers }, 3500);
  const parsed = Array.isArray(json?.parsed) ? json.parsed : [];
  const byFeed = new Map();
  for (const item of parsed) {
    const p = parsePythPriceEntry(item);
    if (p) byFeed.set(p.id, p);
  }

  const out = {};
  const now = Date.now();
  for (const m of feeds) {
    const cleanId = m.pythFeedId.replace(/^0x/i, '').toLowerCase();
    const hit = byFeed.get(cleanId);
    if (hit) {
      out[m.id] = {
        oraclePrice: hit.price,
        oracleConf: hit.conf,
        confBps: hit.confBps,
        publishTime: hit.publishTime,
        ageMs: Math.max(0, now - hit.publishTime)
      };
    }
  }
  return out;
}

export function subscribePythPrices(
  markets = BITMAE_MARKETS,
  onPrices,
  { hermesUrl = DEFAULT_PYTH_HERMES_URL, pythApiKey = '' } = {}
) {
  // Public Hermes v2 enforces Pyth Pro Bearer keys (401 without key); avoid browser 401 console spam
  // because `/api/prices` already polls on-chain Solana Pyth + OKX + Hyperliquid cleanly.
  if (!pythApiKey) return () => {};

  const feeds = markets.filter((m) => Boolean(m.pythFeedId));
  if (feeds.length === 0) return () => {};

  let closed = false;
  let pollTimer = null;

  const pullSnapshot = async () => {
    try {
      const snap = await fetchPythLatestPrices(feeds, hermesUrl, { pythApiKey });
      if (!closed && Object.keys(snap).length > 0) onPrices(snap);
    } catch {
      // keep existing live stream
    }
  };

  pullSnapshot();
  pollTimer = setInterval(pullSnapshot, 2500);

  return () => {
    closed = true;
    if (pollTimer) clearInterval(pollTimer);
  };
}

/**
 * Fetches live global market data by fusing:
 * 1. Solana On-Chain Pyth `PriceUpdateV2` PDAs (`getMultipleAccounts`)
 * 2. Optional authenticated Pyth Hermes (`PYTH_API_KEY`)
 * 3. OKX SWAP 24h tickers (mark price, 24h change, 24h volume)
 * 4. Hyperliquid L1 `metaAndAssetCtxs` (real-time 1h funding, OI, mark & oracle price)
 */
export async function fetchGlobalTickerStats(
  markets = BITMAE_MARKETS,
  {
    hermesUrl = DEFAULT_PYTH_HERMES_URL,
    pythApiKey = '',
    solanaRpcUrl = '',
    okxBaseUrl = DEFAULT_OKX_API_URL,
    hlApiUrl = DEFAULT_HYPERLIQUID_API_URL
  } = {}
) {
  const [onChainRes, hermesRes, okxRes, hlRes, pacRes] = await Promise.allSettled([
    solanaRpcUrl ? fetchPythOnChainPrices(markets, solanaRpcUrl) : Promise.resolve({}),
    pythApiKey ? fetchPythLatestPrices(markets, hermesUrl, { pythApiKey }) : Promise.resolve({}),
    fetchJsonWithTimeout(`${okxBaseUrl.replace(/\/$/, '')}/api/v5/market/tickers?instType=SWAP`, {}, 3000),
    fetchJsonWithTimeout(
      hlApiUrl,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'metaAndAssetCtxs' })
      },
      3000
    ),
    fetchPacificaPrices({ timeoutMs: 3000 })
  ]);

  const onChainMap = onChainRes.status === 'fulfilled' ? onChainRes.value : {};
  const hermesMap = hermesRes.status === 'fulfilled' ? hermesRes.value : {};

  const okxMap = new Map();
  if (okxRes.status === 'fulfilled' && Array.isArray(okxRes.value?.data)) {
    for (const row of okxRes.value.data) {
      if (row?.instId) okxMap.set(row.instId, row);
    }
  }

  const hlMap = new Map();
  if (
    hlRes.status === 'fulfilled' &&
    Array.isArray(hlRes.value) &&
    Array.isArray(hlRes.value[0]?.universe) &&
    Array.isArray(hlRes.value[1])
  ) {
    const univ = hlRes.value[0].universe;
    const ctxs = hlRes.value[1];
    for (let i = 0; i < univ.length && i < ctxs.length; i++) {
      if (univ[i]?.name) hlMap.set(univ[i].name, ctxs[i]);
    }
  }

  const pacMap = new Map();
  if (pacRes.status === 'fulfilled' && Array.isArray(pacRes.value)) {
    for (const row of pacRes.value) {
      if (row?.symbol) pacMap.set(row.symbol, row);
    }
  }

  const out = {};
  const now = Date.now();
  for (const m of markets) {
    if (m.marketKind === 1) continue;
    const pyth = onChainMap[m.id] || hermesMap[m.id] || null;
    const o = m.okxInstId ? okxMap.get(m.okxInstId) : null;
    const h = m.hlCoin ? hlMap.get(m.hlCoin) : null;
    const p = m.pacificaSymbol ? pacMap.get(m.pacificaSymbol) : null;

    const pacDiv = Number(m.pacificaPriceDivisor || 1);
    const pacMark = p ? Number(p.mark || p.mid || 0) / pacDiv : 0;
    const pacOracle = p ? Number(p.oracle || 0) / pacDiv : 0;
    const pacPrev = p ? Number(p.yesterday_price || 0) / pacDiv : 0;
    const pacChg = pacMark > 0 && pacPrev > 0 ? ((pacMark - pacPrev) / pacPrev) * 100 : null;
    const pacFunding = p && Number.isFinite(Number(p.funding)) ? Number(p.funding) : null;
    const pacOiUsd = p && pacMark > 0 ? Number(p.open_interest || 0) * pacMark * pacDiv : null;
    const pacVolUsd = p && Number.isFinite(Number(p.volume_24h)) ? Number(p.volume_24h) : null;

    const hlDiv = Number(m.hlDivisor || 1);
    const hlMark = h ? Number(h.markPx || 0) / hlDiv : 0;
    const hlOracle = h ? Number(h.oraclePx || 0) / hlDiv : 0;
    const hlPrev = h ? Number(h.prevDayPx || 0) / hlDiv : 0;
    const hlChg = hlMark > 0 && hlPrev > 0 ? ((hlMark - hlPrev) / hlPrev) * 100 : null;
    const hlOiUsd = h ? Number(h.openInterest || 0) * Number(h.markPx || 0) : null;
    const hlVolUsd = h ? Number(h.dayNtlVlm || 0) : null;
    const hlFunding = h && Number.isFinite(Number(h.funding)) ? Number(h.funding) : null;

    const okxLast = o ? Number(o.last || 0) : 0;
    const okxOpen = o ? Number(o.open24h || o.sodUtc0 || 0) : 0;
    const okxChg = okxLast > 0 && okxOpen > 0 ? ((okxLast - okxOpen) / okxOpen) * 100 : null;
    const okxVolCcy = o ? Number(o.volCcy24h || 0) : 0;
    const okxVolUsd = okxVolCcy > 0 ? okxVolCcy * (okxLast || pacMark || hlMark || pyth?.oraclePrice || m.initialPrice) : null;

    if (!pyth && !o && !h && !p) continue;

    // Mainnet shard-0 Push Oracles only push on-chain intermittently on price-delta heartbeats;
    // prefer live Cross-Margin Book mark price when available, falling back to OKX / HL / Pyth.
    const freshPyth = pyth && Number(pyth.ageMs ?? 0) <= 120_000 ? pyth : null;
    const markPx = pacMark || okxLast || hlMark || freshPyth?.oraclePrice || pyth?.oraclePrice || m.initialPrice;
    const oraclePx = freshPyth?.oraclePrice || pacOracle || hlOracle || markPx;
    const conf = freshPyth?.oracleConf ?? oraclePx * 0.00025;
    const confBps = freshPyth?.confBps ?? (oraclePx > 0 ? (conf / oraclePx) * 10_000 : 2.5);
    const chg24h = okxChg ?? hlChg ?? pacChg;
    const vol24h = okxVolUsd || hlVolUsd || pacVolUsd;
    const fundingRate1h = pacFunding ?? hlFunding;
    const openInterestUsd = pacOiUsd || hlOiUsd;

    const srcParts = [];
    if (freshPyth && onChainMap[m.id]) srcParts.push('Pyth L1');
    else if (freshPyth && hermesMap[m.id]) srcParts.push('Pyth Hermes');
    if (pacMark > 0) srcParts.push('Mainnet Book');
    if (okxLast > 0) srcParts.push('OKX');
    if (hlMark > 0) srcParts.push('HL');

    out[m.id] = {
      price: markPx,
      oraclePrice: oraclePx,
      oracleConf: conf,
      confBps,
      publishTime: freshPyth?.publishTime || now,
      ageMs: freshPyth?.ageMs ?? 250,
      ...(chg24h !== null ? { change24h: Number(chg24h.toFixed(2)) } : {}),
      ...(vol24h !== null && vol24h > 0 ? { volume24h: Math.round(vol24h) } : {}),
      ...(fundingRate1h !== null ? { fundingRate1h } : {}),
      ...(openInterestUsd !== null && openInterestUsd > 0 ? { openInterestUsd: Math.round(openInterestUsd) } : {}),
      priceSource: srcParts.join(' + ') || 'Live Feed'
    };
  }
  return out;
}

const BINANCE_INTERVAL_MAP = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1D': '1d'
};

const PYTH_RES_MAP = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1D': 'D'
};

const OKX_BAR_MAP = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
  '1D': '1D'
};

const HL_INTERVAL_MAP = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1D': '1d'
};

const INTERVAL_SECONDS = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400
};

const YAHOO_INTERVAL_MAP = {
  '1m': { yInt: '1m', range: '5d', aggSec: 0 },
  '5m': { yInt: '5m', range: '5d', aggSec: 0 },
  '15m': { yInt: '15m', range: '1mo', aggSec: 0 },
  '1h': { yInt: '1h', range: '3mo', aggSec: 0 },
  '4h': { yInt: '1h', range: '6mo', aggSec: 14_400 },
  '1D': { yInt: '1d', range: '5y', aggSec: 0 }
};

function aggregateCandles(candles, bucketSec) {
  if (!Array.isArray(candles) || candles.length === 0 || !Number.isFinite(bucketSec) || bucketSec <= 0) {
    return Array.isArray(candles) ? candles : [];
  }
  const sorted = candles.slice().sort((a, b) => a.time - b.time);
  const buckets = new Map();
  for (const c of sorted) {
    const t = Math.floor(c.time / bucketSec) * bucketSec;
    const prev = buckets.get(t);
    if (!prev) {
      buckets.set(t, {
        time: t,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: Number(c.volume || 0)
      });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += Number(c.volume || 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

export async function fetchYahooFinanceCandles(market, interval = '1h', limit = 300, opts = {}) {
  const ticker = String(market?.yahooSymbol || '').trim();
  if (!ticker) return [];
  const spec = YAHOO_INTERVAL_MAP[interval] || YAHOO_INTERVAL_MAP['1h'];
  const beforeSec = Number(opts?.before || 0) > 0 ? Math.floor(Number(opts.before)) : 0;
  const stepSec = INTERVAL_SECONDS[interval] || 3600;
  const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

  for (const host of hosts) {
    try {
      const windowQuery =
        beforeSec > 0
          ? `period1=${Math.max(0, beforeSec - stepSec * Math.min(500, Math.max(60, limit + 10)))}&period2=${beforeSec - 1}`
          : `range=${encodeURIComponent(spec.range)}`;
      const url = `${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${encodeURIComponent(
        spec.yInt
      )}&${windowQuery}&includePrePost=true`;
      const json = await fetchJsonWithTimeout(url, { headers: { 'user-agent': 'Mozilla/5.0' } }, 4500);
      const q = json?.chart?.result?.[0];
      const ts = Array.isArray(q?.timestamp) ? q.timestamp : [];
      const quote = q?.indicators?.quote?.[0] || {};
      const opens = Array.isArray(quote.open) ? quote.open : [];
      const highs = Array.isArray(quote.high) ? quote.high : [];
      const lows = Array.isArray(quote.low) ? quote.low : [];
      const closes = Array.isArray(quote.close) ? quote.close : [];
      const vols = Array.isArray(quote.volume) ? quote.volume : [];
      const rows = [];
      for (let i = 0; i < ts.length; i++) {
        rows.push({
          time: Number(ts[i]),
          open: Number(opens[i]),
          high: Number(highs[i]),
          low: Number(lows[i]),
          close: Number(closes[i]),
          volume: Number(vols[i] || 0)
        });
      }
      let candles = normalizeCandles(rows);
      if (spec.aggSec > 0 && candles.length > 0) {
        candles = aggregateCandles(candles, spec.aggSec);
      }
      if (beforeSec > 0) {
        candles = candles.filter((c) => c.time < beforeSec);
      }
      if (candles.length > 0) {
        return candles.slice(-limit);
      }
    } catch {
      // Try secondary host cleanly
    }
  }
  return [];
}

function normalizeCandles(rows) {
  if (!Array.isArray(rows)) return [];
  const dedup = new Map();
  for (const r of rows) {
    const time = Math.floor(Number(r?.time));
    const open = Number(r?.open);
    const high = Number(r?.high);
    const low = Number(r?.low);
    const close = Number(r?.close);
    const volume = Number(r?.volume || 0);
    if (
      !Number.isFinite(time) ||
      time <= 0 ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      close <= 0
    ) {
      continue;
    }
    dedup.set(time, {
      time,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0
    });
  }
  return Array.from(dedup.values()).sort((a, b) => a.time - b.time);
}

export async function fetchPythBenchmarkCandles(market, interval = '1h', limit = 300, opts = {}) {
  if (!market?.pythBenchmarkSymbol) return [];
  const step = INTERVAL_SECONDS[interval] || 3600;
  const resCode = PYTH_RES_MAP[interval] || '60';
  const beforeSec = Number(opts?.before || 0) > 0 ? Math.floor(Number(opts.before)) : 0;
  const toSec = beforeSec > 0 ? beforeSec - 1 : Math.floor(Date.now() / 1000);
  const fromSec = Math.max(0, toSec - step * Math.min(500, Math.max(60, limit + 10)));
  const url = `${DEFAULT_PYTH_BENCHMARKS_URL}?symbol=${encodeURIComponent(market.pythBenchmarkSymbol)}&resolution=${encodeURIComponent(resCode)}&from=${fromSec}&to=${toSec}`;
  const json = await fetchJsonWithTimeout(url, {}, 3000);
  if (json?.s !== 'ok' || !Array.isArray(json.t) || json.t.length === 0) return [];

  const rows = [];
  for (let i = 0; i < json.t.length; i++) {
    rows.push({
      time: Number(json.t[i]),
      open: Number(json.o?.[i]),
      high: Number(json.h?.[i]),
      low: Number(json.l?.[i]),
      close: Number(json.c?.[i]),
      volume: Number(json.v?.[i] || 0)
    });
  }
  let out = normalizeCandles(rows);
  if (beforeSec > 0) out = out.filter((c) => c.time < beforeSec);
  return out.slice(-limit);
}

export async function fetchOkxCandles(market, interval = '1h', limit = 300, opts = {}) {
  if (!market?.okxInstId) return [];
  const bar = OKX_BAR_MAP[interval] || '1H';
  const beforeSec = Number(opts?.before || 0) > 0 ? Math.floor(Number(opts.before)) : 0;
  const mapRows = (rows) =>
    normalizeCandles(
      rows.map((r) => {
        const close = Number(r[4]);
        const baseVol = Number(r[6] || r[5] || 0);
        return {
          time: Math.floor(Number(r[0]) / 1000),
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close,
          volume: Number(r[7]) || baseVol * close
        };
      })
    );

  if (beforeSec > 0) {
    const afterMs = beforeSec * 1000;
    try {
      const histUrl = `${DEFAULT_OKX_API_URL}/api/v5/market/history-candles?instId=${encodeURIComponent(market.okxInstId)}&bar=${encodeURIComponent(bar)}&after=${afterMs}&limit=${Math.min(300, limit)}`;
      const histJson = await fetchJsonWithTimeout(histUrl, {}, 3000);
      const histRows = Array.isArray(histJson?.data) ? histJson.data : [];
      const histOut = mapRows(histRows).filter((c) => c.time < beforeSec);
      if (histOut.length > 0) return histOut.slice(-limit);
    } catch {
      // fall through to standard candles endpoint
    }
  }

  const afterParam = beforeSec > 0 ? `&after=${beforeSec * 1000}` : '';
  const url = `${DEFAULT_OKX_API_URL}/api/v5/market/candles?instId=${encodeURIComponent(market.okxInstId)}&bar=${encodeURIComponent(bar)}&limit=${Math.min(300, limit)}${afterParam}`;
  const json = await fetchJsonWithTimeout(url, {}, 3000);
  const rows = Array.isArray(json?.data) ? json.data : [];
  if (rows.length === 0) return [];
  let out = mapRows(rows);
  if (beforeSec > 0) out = out.filter((c) => c.time < beforeSec);
  return out.slice(-limit);
}

export async function fetchHyperliquidCandles(market, interval = '1h', limit = 300, opts = {}) {
  if (!market?.hlCoin) return [];
  const stepMs = (INTERVAL_SECONDS[interval] || 3600) * 1000;
  const beforeSec = Number(opts?.before || 0) > 0 ? Math.floor(Number(opts.before)) : 0;
  const endTime = beforeSec > 0 ? beforeSec * 1000 - 1 : Date.now();
  const startTime = Math.max(0, endTime - stepMs * Math.min(500, limit + 10));
  const hlInterval = HL_INTERVAL_MAP[interval] || '1h';
  const div = Number(market.hlDivisor || 1);
  const rows = await fetchJsonWithTimeout(
    DEFAULT_HYPERLIQUID_API_URL,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'candleSnapshot',
        req: { coin: market.hlCoin, interval: hlInterval, startTime, endTime }
      })
    },
    3000
  );
  if (!Array.isArray(rows) || rows.length === 0) return [];
  let out = normalizeCandles(
    rows.map((r) => ({
      time: Math.floor(Number(r.t) / 1000),
      open: Number(r.o) / div,
      high: Number(r.h) / div,
      low: Number(r.l) / div,
      close: Number(r.c) / div,
      volume: Number(r.v || 0) * div
    }))
  );
  if (beforeSec > 0) out = out.filter((c) => c.time < beforeSec);
  return out.slice(-limit);
}

export function generateSyntheticCandles(market, interval = '1h', count = 200) {
  const step = INTERVAL_SECONDS[interval] || 3600;
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedEnd = nowSec - (nowSec % step);
  const base = Number(market?.initialPrice || 100);
  const isBounded = market?.marketKind === 1;
  let prev = base * (isBounded ? 0.94 : 0.96);

  // Deterministic pseudo-random walk seeded by marketId
  let seed = ((market?.marketId || 1) + 17) * 2654435761;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const t = alignedEnd - i * step;
    const drift = i < 40 ? (base - prev) * 0.06 : 0;
    const vol = base * (isBounded ? 0.015 : 0.008);
    const delta = drift + (nextRand() - 0.49) * vol;
    let open = prev;
    let close = Math.max(isBounded ? 0.005 : base * 0.1, open + delta);
    if (isBounded) close = Math.min(0.995, close);
    const high = Math.max(open, close) + nextRand() * vol * 0.6;
    const low = Math.max(0.001, Math.min(open, close) - nextRand() * vol * 0.6);
    const volume = Math.round((50_000 + nextRand() * 280_000) / Math.max(0.01, close));
    out.push({ time: t, open, high, low, close, volume });
    prev = close;
  }
  return out;
}

export async function fetchMarketCandlesWithSource(market, interval = '1h', limit = 300, opts = {}) {
  const safeLimit = Math.min(500, Math.max(20, Math.round(Number(limit || 300))));
  const beforeSec = Number(opts?.before || 0) > 0 ? Math.floor(Number(opts.before)) : 0;
  const liveSeedPx = Number(opts?.livePrice || market?.initialPrice || 100);
  if (market?.marketKind === 1) {
    if (beforeSec > 0) return { source: 'Bounded Outcome Curve', candles: [] };
    return {
      source: 'Bounded Outcome Curve',
      candles: generateSyntheticCandles({ ...market, initialPrice: liveSeedPx }, interval, safeLimit)
    };
  }

  if (opts?.apiBase !== undefined) {
    try {
      const beforeQs = beforeSec > 0 ? `&before=${beforeSec}` : '';
      const apiUrl = `${String(opts.apiBase).replace(/\/$/, '')}/api/candles?market=${encodeURIComponent(market.id)}&interval=${encodeURIComponent(interval)}&limit=${safeLimit}${beforeQs}`;
      const json = await fetchJsonWithTimeout(apiUrl, {}, 4500);
      let cleaned = normalizeCandles(json?.candles);
      if (beforeSec > 0) cleaned = cleaned.filter((c) => c.time < beforeSec);
      if (cleaned.length > 0) {
        return { source: json.source || 'Bitmae Candle Feed', candles: cleaned };
      }
    } catch {
      // fall through to direct browser sources
    }
  }

  // Race global perp OHLCV sources first to eliminate sequential geo-stall timeouts
  const fastCandleTasks = [];
  if (market?.pacificaSymbol) {
    fastCandleTasks.push(async () => {
      const raw = await fetchPacificaKlines(market.pacificaSymbol, interval, safeLimit, { timeoutMs: 3000, before: beforeSec });
      const div = Number(market.pacificaPriceDivisor || 1);
      let candles = normalizeCandles(
        raw.map((r) => ({
          time: Math.floor(Number(r.t) / 1000),
          open: Number(r.o) / div,
          high: Number(r.h) / div,
          low: Number(r.l) / div,
          close: Number(r.c) / div,
          volume: Number(r.v || 0) * div
        }))
      );
      if (beforeSec > 0) candles = candles.filter((c) => c.time < beforeSec);
      candles = candles.slice(-safeLimit);
      if (candles.length === 0) throw new Error('Mainnet empty candles');
      return { source: 'Mainnet Perp Feed', candles };
    });
  }
  if (market?.okxInstId) {
    fastCandleTasks.push(async () => {
      const candles = await fetchOkxCandles(market, interval, safeLimit, { before: beforeSec });
      if (candles.length === 0) throw new Error('OKX empty candles');
      return { source: 'OKX SWAP', candles };
    });
  }
  if (market?.hlCoin) {
    fastCandleTasks.push(async () => {
      const candles = await fetchHyperliquidCandles(market, interval, safeLimit, { before: beforeSec });
      if (candles.length === 0) throw new Error('Hyperliquid empty candles');
      return { source: 'Hyperliquid L1', candles };
    });
  }
  if (fastCandleTasks.length > 0) {
    try {
      return await raceFirstValid(fastCandleTasks);
    } catch {
      // fall through to secondary sources
    }
  }

  // Cascade secondary live OHLCV sources before giving up (never synthesize Mainnet perp charts)
  const attempts = [
    ['Pyth Benchmarks', () => fetchPythBenchmarkCandles(market, interval, safeLimit, { before: beforeSec })],
    ['Global Market Feed', () => fetchYahooFinanceCandles(market, interval, safeLimit, { before: beforeSec })],
    [
      'Binance Futures',
      async () => {
        if (!market?.binanceSymbol) return [];
        const bnInterval = BINANCE_INTERVAL_MAP[interval] || '1h';
        const div = Number(market.priceDivisor || 1);
        const endParam = beforeSec > 0 ? `&endTime=${beforeSec * 1000 - 1}` : '';
        const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${market.binanceSymbol}&interval=${bnInterval}&limit=${Math.min(500, safeLimit)}${endParam}`;
        const rows = await fetchJsonWithTimeout(url, {}, 2000);
        if (!Array.isArray(rows) || rows.length === 0) return [];
        let out = normalizeCandles(
          rows.map((r) => ({
            time: Math.floor(Number(r[0]) / 1000),
            open: Number(r[1]) / div,
            high: Number(r[2]) / div,
            low: Number(r[3]) / div,
            close: Number(r[4]) / div,
            volume: Number(r[5]) * div
          }))
        );
        if (beforeSec > 0) out = out.filter((c) => c.time < beforeSec);
        return out.slice(-safeLimit);
      }
    ]
  ];

  for (const [source, fn] of attempts) {
    try {
      const candles = await fn();
      if (candles.length > 0) {
        return { source, candles };
      }
    } catch {
      // try next feed cleanly
    }
  }

  return {
    source: 'Unavailable',
    candles: []
  };
}

export async function fetchMarketCandles(market, interval = '1h', limit = 300, opts = {}) {
  const { candles } = await fetchMarketCandlesWithSource(market, interval, limit, opts);
  return candles;
}

export function buildHybridOrderBook(market, midPrice, oracleConf = 0, netInventoryBase = 0, groupingMultiplier = 1, depthLevels = 16) {
  const mid = Number(midPrice || market?.initialPrice || 100);
  const tick = Number(market?.tickSize || 0.01) * Math.max(1, Number(groupingMultiplier || 1));
  const conf = Number(oracleConf || mid * 0.0002);
  const isBounded = market?.marketKind === 1;

  // Center quote via Prop-AMM math
  const askQuote = quotePropAmm({
    oraclePrice: mid,
    oracleConf: conf,
    netInventoryBase,
    maxInventoryBase: market?.maxInventoryBase || 10_000,
    baseSpreadBps: market?.baseSpreadBps || 4,
    skewKBps: market?.skewKBps || 40,
    confMultBps: market?.confMultBps || 10_000,
    isBuy: true,
    sizeBase: 1
  });
  const bidQuote = quotePropAmm({
    oraclePrice: mid,
    oracleConf: conf,
    netInventoryBase,
    maxInventoryBase: market?.maxInventoryBase || 10_000,
    baseSpreadBps: market?.baseSpreadBps || 4,
    skewKBps: market?.skewKBps || 40,
    confMultBps: market?.confMultBps || 10_000,
    isBuy: false,
    sizeBase: 1
  });

  const bestAsk = Math.ceil(askQuote.execPrice / tick) * tick;
  const bestBid = Math.min(bestAsk - tick, Math.floor(bidQuote.execPrice / tick) * tick);

  const asks = [];
  const bids = [];
  let askCum = 0;
  let bidCum = 0;
  const baseQtyUnit = Math.max(0.5, 2500 / Math.max(0.05, mid));

  for (let i = 0; i < depthLevels; i++) {
    const aPx = Number((bestAsk + i * tick).toFixed(8));
    if (!isBounded || aPx <= 0.999) {
      const wave = 0.7 + ((i * 7 + (market?.marketId || 1)) % 11) * 0.22;
      const sz = Number((baseQtyUnit * wave * (1 + i * 0.14)).toFixed(market?.szDecimals ?? 2));
      askCum += sz;
      asks.push({
        price: aPx,
        size: sz,
        sizeUsd: sz * aPx,
        total: askCum,
        totalUsd: askCum * aPx,
        isPropAmm: i < 2
      });
    }

    const bPx = Number(Math.max(tick, bestBid - i * tick).toFixed(8));
    if (!isBounded || bPx >= 0.001) {
      const wave = 0.7 + ((i * 5 + (market?.marketId || 1) + 3) % 11) * 0.22;
      const sz = Number((baseQtyUnit * wave * (1 + i * 0.14)).toFixed(market?.szDecimals ?? 2));
      bidCum += sz;
      bids.push({
        price: bPx,
        size: sz,
        sizeUsd: sz * bPx,
        total: bidCum,
        totalUsd: bidCum * bPx,
        isPropAmm: i < 2
      });
    }
  }

  // Asks sorted descending visually (lowest ask closest to spread at bottom of ask list)
  asks.reverse();
  const spread = bestAsk - bestBid;
  const spreadPct = mid > 0 ? (spread / mid) * 100 : 0;
  const totalBook = bidCum + askCum;
  const bidRatioPct = totalBook > 0 ? Math.round((bidCum / totalBook) * 100) : 50;

  return {
    asks,
    bids,
    spread,
    spreadPct,
    bidRatioPct,
    askRatioPct: 100 - bidRatioPct,
    source: 'Bitmae Prop-AMM',
    loading: false
  };
}

function finalizeLiveBook(rawAsks, rawBids, szDecimals, source, depthLevels = 16) {
  const safeDecimals = Math.max(0, Math.min(8, Number(szDecimals ?? 2)));
  const asksAsc = [];
  let askCum = 0;
  for (const lvl of rawAsks.slice(0, depthLevels)) {
    const price = Number(lvl.price);
    const sz = Number(Number(lvl.size).toFixed(safeDecimals));
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(sz) || sz <= 0) continue;
    askCum += sz;
    asksAsc.push({
      price,
      size: sz,
      sizeUsd: sz * price,
      total: askCum,
      totalUsd: askCum * price,
      count: lvl.count || 1,
      isPropAmm: false
    });
  }

  const bids = [];
  let bidCum = 0;
  for (const lvl of rawBids.slice(0, depthLevels)) {
    const price = Number(lvl.price);
    const sz = Number(Number(lvl.size).toFixed(safeDecimals));
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(sz) || sz <= 0) continue;
    bidCum += sz;
    bids.push({
      price,
      size: sz,
      sizeUsd: sz * price,
      total: bidCum,
      totalUsd: bidCum * price,
      count: lvl.count || 1,
      isPropAmm: false
    });
  }

  const bestAsk = asksAsc[0]?.price || 0;
  const bestBid = bids[0]?.price || 0;
  const mid = bestAsk > 0 && bestBid > 0 ? (bestAsk + bestBid) / 2 : bestAsk || bestBid || 0;
  const spread = bestAsk > 0 && bestBid > 0 ? Math.max(0, bestAsk - bestBid) : 0;
  const spreadPct = mid > 0 ? (spread / mid) * 100 : 0;
  const totalBook = bidCum + askCum;
  const bidRatioPct = totalBook > 0 ? Math.round((bidCum / totalBook) * 100) : 50;

  return {
    asks: asksAsc.slice().reverse(),
    bids,
    spread,
    spreadPct,
    bidRatioPct,
    askRatioPct: 100 - bidRatioPct,
    source,
    live: asksAsc.length > 0 && bids.length > 0,
    ts: Date.now(),
    loading: false
  };
}

/**
 * Fetch real live L2 order book depth from Mainnet Cross-Margin Book, OKX SWAP, and Hyperliquid L1.
 * Bounded outcome markets without external CLOB venues use Bitmae's deterministic Prop-AMM book.
 */
export async function fetchLiveOrderBook(market, depthLevels = 16, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs || 3500);
  const depth = Math.min(40, Math.max(8, Number(depthLevels || 16)));

  if (!market?.pacificaSymbol && !market?.okxInstId && !market?.hlCoin) {
    return buildHybridOrderBook(
      market,
      opts.midPrice ?? market?.initialPrice ?? 0.5,
      opts.oracleConf ?? 0,
      opts.netInventoryBase ?? 0,
      opts.groupingMultiplier ?? 1,
      depth
    );
  }

  if (market?.pacificaSymbol) {
    try {
      const book = await fetchPacificaBook(market.pacificaSymbol, {
        timeoutMs: Math.min(timeoutMs, 2400)
      });
      const rawBids = Array.isArray(book?.l?.[0]) ? book.l[0] : [];
      const rawAsks = Array.isArray(book?.l?.[1]) ? book.l[1] : [];
      const div = Number(market.pacificaPriceDivisor || 1);
      if (rawBids.length > 0 && rawAsks.length > 0) {
        return finalizeLiveBook(
          rawAsks.map((l) => ({ price: Number(l.p) / div, size: Number(l.a) * div, count: Number(l.n || 1) })),
          rawBids.map((l) => ({ price: Number(l.p) / div, size: Number(l.a) * div, count: Number(l.n || 1) })),
          market.szDecimals,
          'Mainnet Book',
          depth
        );
      }
    } catch {
      // fall through to concurrent OKX / Hyperliquid books
    }
  }

  const tasks = [];
  if (market?.okxInstId) {
    tasks.push(async () => {
      const okxDepth = Math.max(depth, 20);
      const json = await fetchJsonWithTimeout(
        `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(market.okxInstId)}&sz=${okxDepth}`,
        {},
        timeoutMs
      );
      const book = json?.data?.[0];
      if (!book || !Array.isArray(book.asks) || !Array.isArray(book.bids) || !book.asks.length || !book.bids.length) {
        throw new Error('OKX empty order book');
      }
      return finalizeLiveBook(
        book.asks.map(([px, sz, , cnt]) => ({ price: Number(px), size: Number(sz), count: Number(cnt || 1) })),
        book.bids.map(([px, sz, , cnt]) => ({ price: Number(px), size: Number(sz), count: Number(cnt || 1) })),
        market.szDecimals,
        'OKX SWAP',
        depth
      );
    });
  }

  if (market?.hlCoin) {
    tasks.push(async () => {
      const json = await fetchJsonWithTimeout(
        'https://api.hyperliquid.xyz/info',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'l2Book', coin: market.hlCoin })
        },
        timeoutMs
      );
      const rawBids = json?.levels?.[0] || [];
      const rawAsks = json?.levels?.[1] || [];
      const div = Number(market.hlDivisor || 1);
      if (!rawAsks.length || !rawBids.length) {
        throw new Error('Hyperliquid empty order book');
      }
      return finalizeLiveBook(
        rawAsks.map((l) => ({ price: Number(l.px) / div, size: Number(l.sz) * div, count: Number(l.n || 1) })),
        rawBids.map((l) => ({ price: Number(l.px) / div, size: Number(l.sz) * div, count: Number(l.n || 1) })),
        market.szDecimals,
        'Hyperliquid',
        depth
      );
    });
  }

  try {
    return await raceFirstValid(tasks);
  } catch {
    return {
      asks: [],
      bids: [],
      spread: 0,
      spreadPct: 0,
      bidRatioPct: 50,
      askRatioPct: 50,
      source: 'Unavailable',
      live: false,
      ts: Date.now(),
      loading: false
    };
  }
}

/**
 * Fetch real live recent trades from Mainnet Cross-Margin Book, OKX SWAP, and Hyperliquid L1.
 */
export async function fetchLiveRecentTrades(market, limit = 24, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs || 3500);
  const count = Math.min(100, Math.max(5, Number(limit || 24)));

  if (!market?.pacificaSymbol && !market?.okxInstId && !market?.hlCoin) {
    return { trades: [], source: 'Bitmae Slab', live: true };
  }

  if (market?.pacificaSymbol) {
    try {
      const rows = await fetchPacificaTrades(market.pacificaSymbol, {
        timeoutMs: Math.min(timeoutMs, 2400)
      });
      const takers = rows.filter((r) => r?.event_type !== 'fulfill_maker');
      const sourceRows = takers.length > 0 ? takers : rows;
      const div = Number(market.pacificaPriceDivisor || 1);
      if (sourceRows.length > 0) {
        return {
          source: 'Mainnet Book',
          live: true,
          trades: sourceRows.slice(0, count).map((t, idx) => ({
            id: `pac-${t.created_at || idx}-${idx}`,
            price: Number(t.price) / div,
            size: Number(t.amount) * div,
            isBuy: t.side === 'open_long' || t.side === 'close_short',
            time: Number(t.created_at || Date.now()),
            source: 'Mainnet Book'
          }))
        };
      }
    } catch {
      // fall through to concurrent OKX / Hyperliquid feeds
    }
  }

  const tasks = [];
  if (market?.okxInstId) {
    tasks.push(async () => {
      const json = await fetchJsonWithTimeout(
        `https://www.okx.com/api/v5/market/trades?instId=${encodeURIComponent(market.okxInstId)}&limit=${count}`,
        {},
        timeoutMs
      );
      const rows = Array.isArray(json?.data) ? json.data : [];
      if (rows.length === 0) throw new Error('OKX empty trades');
      return {
        source: 'OKX SWAP',
        live: true,
        trades: rows.slice(0, count).map((t, idx) => ({
          id: t.tradeId || `okx-${t.ts || idx}-${idx}`,
          price: Number(t.px),
          size: Number(t.sz),
          isBuy: String(t.side).toLowerCase() === 'buy',
          time: Number(t.ts || Date.now()),
          source: 'OKX SWAP'
        }))
      };
    });
  }

  if (market?.hlCoin) {
    tasks.push(async () => {
      const rows = await fetchJsonWithTimeout(
        'https://api.hyperliquid.xyz/info',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'recentTrades', coin: market.hlCoin })
        },
        timeoutMs
      );
      const div = Number(market.hlDivisor || 1);
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error('Hyperliquid empty trades');
      }
      return {
        source: 'Hyperliquid',
        live: true,
        trades: rows.slice(0, count).map((t, idx) => ({
          id: t.hash || t.tid || `hl-${t.time || idx}-${idx}`,
          price: Number(t.px) / div,
          size: Number(t.sz) * div,
          isBuy: String(t.side).toUpperCase() === 'B',
          time: Number(t.time || Date.now()),
          source: 'Hyperliquid'
        }))
      };
    });
  }

  try {
    return await raceFirstValid(tasks);
  } catch {
    return { trades: [], source: 'Unavailable', live: false };
  }
}
