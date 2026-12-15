#!/usr/bin/env node
/**
 * Live Verification Probe for Bitmae Infrastructure (zero secret leakage):
 * - Helius Devnet & Mainnet RPCs (+ getPriorityFeeEstimate)
 * - OrbitFlare RPC + WebSocket (API key verification, genesis hash cluster + RTT)
 * - MagicBlock Ephemeral Rollups (Devnet slot & latency)
 * - Solana On-Chain Pyth `PriceUpdateV2` PDAs + Global Ticker Stats (Pyth L1 / OKX / Hyperliquid)
 * - Global OHLCV Candles + Mainnet Venue Comparator
 */

import './load-env.mjs';
import {
  BITMAE_MARKETS,
  BitmaeTransport,
  PYTH_RECEIVER_PROGRAM_ID,
  fetchGlobalTickerStats,
  fetchMainnetVenueSnapshots,
  fetchMarketCandlesWithSource,
  fetchPythOnChainPrices,
  isLiveDeployedProgram
} from '../packages/bitmae-sdk/src/index.js';

const GENESIS_TO_CLUSTER = {
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: 'devnet',
  '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d': 'mainnet-beta',
  '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY': 'testnet'
};

function redactUrl(raw) {
  if (!raw) return 'not configured';
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.search ? '?<key>' : ''}`;
  } catch {
    return 'invalid URL';
  }
}

function appendOrbitKey(raw, key) {
  if (!raw || !key || /api[_-]key=/i.test(raw)) return raw;
  return `${raw}${raw.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`;
}

async function rpcCall(url, method, params = [], timeoutMs = 4000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal
    });
    const rttMs = Math.round(performance.now() - t0);
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        if (j?.error?.message) detail = `${detail} (${j.error.message})`;
      } catch {}
      return { ok: false, error: detail, status: res.status, rttMs };
    }
    const json = await res.json();
    if (json?.error) return { ok: false, error: json.error.message || 'RPC error', rttMs };
    return { ok: true, result: json.result, rttMs };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Network error',
      rttMs: Math.round(performance.now() - t0)
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeRpcEndpoint(label, url) {
  if (!url) {
    console.log(`  [SKIP] ${label}: not configured`);
    return null;
  }
  const [slotRes, genRes] = await Promise.all([
    rpcCall(url, 'getSlot', [{ commitment: 'confirmed' }]),
    rpcCall(url, 'getGenesisHash', [])
  ]);
  if (!slotRes.ok) {
    console.log(`  [FAIL] ${label} (${redactUrl(url)}) -> ${slotRes.error}`);
    return { ok: false, error: slotRes.error, status: slotRes.status };
  }
  const genHash = genRes.ok ? genRes.result : 'unknown';
  const detectedCluster = GENESIS_TO_CLUSTER[genHash] || `unknown(${String(genHash).slice(0, 8)}...)`;
  console.log(
    `  [OK]   ${label} (${redactUrl(url)}) | cluster=${detectedCluster} | slot=${slotRes.result} | rtt=${slotRes.rttMs}ms`
  );
  return { ok: true, slot: slotRes.result, rttMs: slotRes.rttMs, cluster: detectedCluster };
}

async function probeWsEndpoint(label, wsUrl) {
  if (!wsUrl || typeof WebSocket === 'undefined') {
    console.log(`  [SKIP] ${label}: not available`);
    return;
  }
  await new Promise((resolve) => {
    const t0 = performance.now();
    let done = false;
    let ws;
    const finish = (msg) => {
      if (done) return;
      done = true;
      console.log(`  ${msg}`);
      try { ws?.close(); } catch {}
      resolve();
    };
    const timer = setTimeout(() => finish(`[FAIL] ${label} (${redactUrl(wsUrl)}) -> Timeout`), 4000);
    try {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'slotSubscribe' }));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.id === 1 && typeof msg.result === 'number') {
            clearTimeout(timer);
            finish(`[OK]   ${label} (${redactUrl(wsUrl)}) | slotSubscribe OK (subId=${msg.result}) | connect=${Math.round(performance.now() - t0)}ms`);
          }
        } catch {}
      };
      ws.onerror = () => {
        clearTimeout(timer);
        finish(`[FAIL] ${label} (${redactUrl(wsUrl)}) -> WebSocket rejected (check API key / cluster)`);
      };
    } catch (err) {
      clearTimeout(timer);
      finish(`[FAIL] ${label} (${redactUrl(wsUrl)}) -> ${err?.message || 'Error'}`);
    }
  });
}

const activeCluster = process.env.BITMAE_CLUSTER || process.env.VITE_SOLANA_CLUSTER || 'devnet';
const heliusKey = (process.env.VITE_HELIUS_API_KEY || '').trim();
const heliusDevUrl = heliusKey ? `https://devnet.helius-rpc.com/?api-key=${heliusKey}` : '';
const heliusMainUrl = heliusKey
  ? `https://mainnet.helius-rpc.com/?api-key=${heliusKey}`
  : (process.env.VITE_HELIUS_RPC_URL || '').trim();
const orbitApiKey = (process.env.VITE_ORBITFLARE_API_KEY || process.env.ORBITFLARE_API_KEY || '').trim();
const rawOrbitRpc = (process.env.VITE_ORBITFLARE_RPC_URL || '').trim();
const rawOrbitWs = (process.env.VITE_ORBITFLARE_WS_URL || '').trim();
const orbitRpc = appendOrbitKey(rawOrbitRpc, orbitApiKey);
const orbitWs = appendOrbitKey(rawOrbitWs, orbitApiKey);
const erRpc = (process.env.VITE_MAGICBLOCK_ER_RPC_URL || 'https://devnet-as.magicblock.app').trim();

console.log('=== Bitmae Live RPC & Market Telemetry Check ===');
console.log(`Active BITMAE_CLUSTER : ${activeCluster}`);
console.log(`Core Program ID     : ${process.env.VITE_BITMAE_PROGRAM_ID || 'placeholder'} (${isLiveDeployedProgram(process.env.VITE_BITMAE_PROGRAM_ID) ? 'LIVE' : 'PLACEHOLDER'})`);
console.log(`Matcher Program ID  : ${process.env.VITE_BITMAE_MATCHER_PROGRAM_ID || 'placeholder'}\n`);

console.log('1. Solana RPC & Stream Lanes:');
const devHelius = await probeRpcEndpoint('Helius Devnet  ', heliusDevUrl);
if (devHelius?.ok && heliusDevUrl) {
  const feeRes = await rpcCall(heliusDevUrl, 'getPriorityFeeEstimate', [{ options: { priorityLevel: 'Medium', recommended: true } }]);
  if (feeRes.ok && feeRes.result?.priorityFeeEstimate !== undefined) {
    console.log(`  [OK]   Helius PriorityFee API (Devnet) -> ${feeRes.result.priorityFeeEstimate} microLamports`);
  }
}
await probeRpcEndpoint('Helius Mainnet ', heliusMainUrl);
const orbitInfo = await probeRpcEndpoint('OrbitFlare RPC ', orbitRpc);
await probeWsEndpoint('OrbitFlare WS  ', orbitWs);
if (orbitInfo && !orbitInfo.ok && String(orbitInfo.error || '').includes('missing API key')) {
  console.log('  [HINT] OrbitFlare needs your license key: add VITE_ORBITFLARE_API_KEY=<key> (or append ?api_key=<key> to VITE_ORBITFLARE_RPC_URL/WS_URL).');
  console.log('         Until added, Bitmae automatically routes Devnet reads to Helius Devnet safely (zero 401 failures).');
} else if (orbitInfo?.ok && orbitInfo.cluster !== activeCluster) {
  console.log(`  [HINT] OrbitFlare RPC is on '${orbitInfo.cluster}' while BITMAE_CLUSTER='${activeCluster}'.`);
}
await probeRpcEndpoint('MagicBlock ER  ', erRpc);

console.log('\n2. Solana On-Chain Pyth PriceUpdateV2 Accounts (Mainnet Push Oracles):');
if (heliusMainUrl) {
  try {
    const onChain = await fetchPythOnChainPrices(BITMAE_MARKETS, heliusMainUrl);
    for (const m of BITMAE_MARKETS.filter((x) => x.marketKind === 0)) {
      const p = onChain[m.id];
      if (p) {
        const ownerOk = p.owner === PYTH_RECEIVER_PROGRAM_ID ? 'rec5..ok' : p.owner;
        console.log(
          `  [OK]   ${m.pair.padEnd(11)} $${p.oraclePrice.toPrecision(6)} (±${p.confBps.toFixed(2)} bps, verif=${p.verificationLevel}, owner=${ownerOk})`
        );
      } else {
        console.log(`  [NOTE] ${m.pair.padEnd(11)} no shard-0 push PDA on L1 (uses OKX + HL live feed)`);
      }
    }
  } catch (err) {
    console.log(`  [FAIL] On-chain Pyth check error: ${err?.message || err}`);
  }
} else {
  console.log('  [SKIP] Configure VITE_HELIUS_API_KEY to verify on-chain Pyth L1 accounts.');
}

console.log('\n3. Fused Global Ticker Feed (Pyth L1 + OKX SWAP + Hyperliquid L1):');
try {
  const fused = await fetchGlobalTickerStats(BITMAE_MARKETS, {
    solanaRpcUrl: heliusMainUrl,
    pythApiKey: process.env.PYTH_API_KEY || ''
  });
  for (const m of BITMAE_MARKETS.filter((x) => x.marketKind === 0)) {
    const u = fused[m.id];
    if (u) {
      const chg = Number.isFinite(u.change24h) ? `${u.change24h >= 0 ? '+' : ''}${u.change24h}%` : 'n/a';
      const fnd = Number.isFinite(u.fundingRate1h) ? `${(u.fundingRate1h * 100).toFixed(4)}%/h` : 'n/a';
      console.log(
        `  [OK]   ${m.pair.padEnd(11)} mark=$${u.price.toPrecision(6)} | chg=${chg.padEnd(7)} | fund=${fnd.padEnd(10)} | src=${u.priceSource}`
      );
    } else {
      console.log(`  [MISS] ${m.pair.padEnd(11)} no live quote`);
    }
  }
} catch (err) {
  console.log(`  [FAIL] Global ticker fetch error: ${err?.message || err}`);
}

console.log('\n4. Live OHLCV Candles (Global Cascade):');
for (const sym of ['SOL-PERP', 'BTC-PERP', 'HYPE-PERP']) {
  const m = BITMAE_MARKETS.find((x) => x.id === sym);
  const { source, candles } = await fetchMarketCandlesWithSource(m, '1h', 60);
  const last = candles[candles.length - 1];
  console.log(`  [OK]   ${sym.padEnd(10)} | source=${source.padEnd(16)} | bars=${candles.length} | latestClose=$${last?.close}`);
}

console.log('\n5. Mainnet Venue Comparator:');
const venues = await fetchMainnetVenueSnapshots();
console.log(
  `  [OK]   source=${venues.source} | SOL last=$${venues.drift['SOL-PERP']?.lastPrice ?? 'n/a'} | spread=${venues.drift['SOL-PERP']?.spreadBps}bps | 1hFunding=${venues.drift['SOL-PERP']?.funding1hPct}%`
);

const transport = new BitmaeTransport(activeCluster, {
  bitmaeCoreProgramId: process.env.BITMAE_PROGRAM_ID || process.env.VITE_BITMAE_PROGRAM_ID || '',
  bitmaeMatcherProgramId: process.env.BITMAE_MATCHER_PROGRAM_ID || process.env.VITE_BITMAE_MATCHER_PROGRAM_ID || '',
  heliusApiKey: heliusKey,
  heliusRpcUrl: process.env.VITE_HELIUS_RPC_URL || '',
  orbitflareRpcUrl: rawOrbitRpc,
  orbitflareWsUrl: rawOrbitWs,
  orbitflareApiKey: orbitApiKey,
  orbitflareCluster: orbitInfo?.cluster || process.env.VITE_ORBITFLARE_CLUSTER || ''
});
console.log(
  `\nEffective Transport Providers (${transport.config.id}): Write=${transport.config.writeProvider} | Read=${transport.config.readProvider}`
);
