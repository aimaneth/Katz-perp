/**
 * Drop-in Embeddable Bitmae Trade Widget Helper (5-line integration for wallets & trading portals).
 *
 * Example:
 * ```js
 * import { createBitmaeWidget } from '@bitmae/sdk/widget';
 * const widget = createBitmaeWidget({ cluster: 'devnet', market: 'SOL-PERP' });
 * ```
 */

import { BitmaeTransport } from './transport.js';
import { findMarket, BITMAE_MARKETS } from './markets.js';
import { fetchPythLatestPrices } from './oracles.js';
import { estimateComputeUnits, quotePropAmm } from './math.js';

export function createBitmaeWidget({ cluster = 'devnet', market = 'SOL-PERP', overrides = {} } = {}) {
  const transport = new BitmaeTransport(cluster, overrides);
  const selectedMarket = findMarket(market) || BITMAE_MARKETS[0];

  return {
    cluster: transport.config.id,
    market: selectedMarket,
    transport,
    async getLiveQuote({ side = 'LONG', sizeBase = 1 } = {}) {
      const prices = await fetchPythLatestPrices([selectedMarket], transport.config.pythHermesUrl).catch(() => ({}));
      const feed = prices[selectedMarket.id];
      const oraclePrice = feed?.oraclePrice || selectedMarket.initialPrice;
      const oracleConf = feed?.oracleConf || oraclePrice * 0.0002;
      const quote = quotePropAmm({
        oraclePrice,
        oracleConf,
        netInventoryBase: 0,
        maxInventoryBase: selectedMarket.maxInventoryBase,
        baseSpreadBps: selectedMarket.baseSpreadBps,
        skewKBps: selectedMarket.skewKBps,
        confMultBps: selectedMarket.confMultBps,
        isBuy: String(side).toUpperCase() !== 'SHORT',
        sizeBase
      });
      return {
        market: selectedMarket.id,
        oraclePrice,
        oracleConf,
        ...quote,
        estimatedCu: estimateComputeUnits({ orderType: 'Market', usesSessionKey: true })
      };
    },
    async prepareOrderInstruction({ owner, signerPubkey, sessionKeyAddress, side = 'LONG', sizeBase = 1, leverage = 10, oraclePrice }) {
      const cleanOracle = Number(oraclePrice || selectedMarket.initialPrice);
      return transport.buildPlaceOrderIx({
        owner,
        signerPubkey: signerPubkey || owner,
        sessionKeyAddress,
        marketId: selectedMarket.marketId,
        side: String(side).toUpperCase() === 'SHORT' ? 1 : 0,
        orderType: 0,
        tif: 0,
        reduceOnly: false,
        leverage,
        isCross: true,
        limitPrice: 0,
        sizeBase,
        oraclePrice: cleanOracle,
        oracleConf: cleanOracle * 0.0002
      });
    }
  };
}
