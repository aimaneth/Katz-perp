import test from 'node:test';
import assert from 'node:assert/strict';
import { BITMAE_MCP_TOOLS, handleMcpRequest } from '../src/handler.js';

test('MCP exposes 10 tools and strictly zero withdrawal/transfer paths', async () => {
  const res = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(res.result.tools.length, 10);
  for (const tool of BITMAE_MCP_TOOLS) {
    assert.ok(!tool.name.includes('withdraw'), `Unexpected withdraw tool: ${tool.name}`);
    assert.ok(!tool.name.includes('transfer'), `Unexpected transfer tool: ${tool.name}`);
  }
});

test('MCP guardrails reject over-notional, over-leverage, and unauthorized markets', async () => {
  const headers = {
    'x-bitmae-max-notional': '250',
    'x-bitmae-max-leverage': '10',
    'x-bitmae-allowed-markets': 'SOL-PERP,BTC-PERP'
  };

  const overNotional = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'bitmae_place_order', arguments: { market: 'SOL-PERP', side: 'LONG', sizeUsd: 500 } }
    },
    { headers }
  );
  assert.equal(overNotional.result.isError, true);
  assert.ok(overNotional.result.content[0].text.includes('maxNotionalUsd'));

  const overLev = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'bitmae_place_order',
        arguments: { market: 'SOL-PERP', side: 'LONG', sizeUsd: 100, leverage: 25 }
      }
    },
    { headers }
  );
  assert.equal(overLev.result.isError, true);
  assert.ok(overLev.result.content[0].text.includes('maxLeverage'));

  const disallowedMkt = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'bitmae_place_order', arguments: { market: 'WIF-PERP', side: 'LONG', sizeUsd: 50 } }
    },
    { headers }
  );
  assert.equal(disallowedMkt.result.isError, true);
});

test('MCP dry-run place_order, slab health, and Blink generator succeed', async () => {
  const ordRes = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'bitmae_place_order',
      arguments: { market: 'SOL-PERP', side: 'LONG', sizeUsd: 150, leverage: 5, dryRun: true }
    }
  });
  assert.ok(!ordRes.result.isError);
  const parsed = JSON.parse(ordRes.result.content[0].text);
  assert.equal(parsed.status, 'DRY_RUN_VALIDATED');
  assert.equal(parsed.instructionBytes, 40);
  assert.ok(parsed.estimatedCu < 35_000);

  const slabRes = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'bitmae_get_slab_health', arguments: { market: 'SOL-300-DEC' } }
  });
  const slabParsed = JSON.parse(slabRes.result.content[0].text);
  assert.equal(slabParsed.kind, 'BoundedOutcomePerp');
  assert.equal(slabParsed.haircutRatio, 1);

  const blinkRes = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'bitmae_prepare_blink',
        arguments: { market: 'SOL-PERP', side: 'LONG', sizeUsd: 100, leverage: 10 }
      }
    },
    { origin: 'https://bitmae.trade' }
  );
  const blinkParsed = JSON.parse(blinkRes.result.content[0].text);
  assert.ok(blinkParsed.actionUrl.startsWith('https://bitmae.trade/api/actions/trade'));

  const cmpRes = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 8,
    method: 'tools/call',
    params: {
      name: 'bitmae_compare_venues',
      arguments: { market: 'SOL-PERP', side: 'LONG', sizeUsd: 5000 }
    }
  });
  const cmpParsed = JSON.parse(cmpRes.result.content[0].text);
  assert.equal(cmpParsed.market, 'SOL-PERP');
  assert.equal(cmpParsed.venues.length, 3);
  assert.ok(['Bitmae Slab', 'Drift Mainnet', 'Jupiter Perps'].includes(cmpParsed.bestVenue));
});

test('MCP applies Worker env guardrails when process.env and custom headers are absent', async () => {
  const env = {
    BITMAE_CLUSTER: 'mainnet-beta',
    BITMAE_MAX_NOTIONAL_USD: '120',
    BITMAE_MAX_LEVERAGE: '5',
    BITMAE_ALLOWED_MARKETS: 'SOL-PERP'
  };

  const mktsRes = await handleMcpRequest(
    { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'bitmae_get_markets', arguments: {} } },
    { headers: {}, origin: 'https://bitmae.example', env }
  );
  const mkts = JSON.parse(mktsRes.result.content[0].text);
  assert.equal(mkts.cluster, 'mainnet-beta');

  const blockedNotional = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'bitmae_place_order', arguments: { market: 'SOL-PERP', side: 'LONG', sizeUsd: 200, leverage: 2 } }
    },
    { headers: {}, origin: 'https://bitmae.example', env }
  );
  assert.equal(blockedNotional.result.isError, true);
  assert.ok(blockedNotional.result.content[0].text.includes('maxNotionalUsd'));

  const blockedMkt = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'bitmae_place_order', arguments: { market: 'BTC-PERP', side: 'LONG', sizeUsd: 50, leverage: 2 } }
    },
    { headers: {}, origin: 'https://bitmae.example', env }
  );
  assert.equal(blockedMkt.result.isError, true);
  assert.ok(blockedMkt.result.content[0].text.includes('allowedMarkets'));
});
