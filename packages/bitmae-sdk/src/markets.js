/**
 * Bitmae Isolated Slab & Cross-Margin Market Catalog
 *
 * Combines 61 live Solana Mainnet perpetual markets (Crypto, US Stocks, Indices, Commodities & FX + 3 on Jupiter 100x Pool)
 * with 2 Devnet bounded `[0, $1.00]` outcome perpetuals.
 */

const LOGO_EXT_OVERRIDES = {
  ARB: 'jpg',
  TAO: 'jpg',
  PEPE: 'jpg',
  NEAR: 'jpg',
  WLD: 'jpg',
  PUMP: 'jpg',
  ZRO: 'jpg',
  FARTCOIN: 'jpg',
  SPCX: 'webp',
  XAG: 'webp',
  COPPER: 'webp',
  KAITO: 'webp'
};

const PERP_LOGO_ALIASES = {
  NVDA: '/tokens/nvdax.png',
  TSLA: '/tokens/tslax.png',
  GOOGL: '/tokens/googlx.png',
  META: '/tokens/metax.png',
  PLTR: '/tokens/pltrx.png',
  HOOD: '/tokens/hoodx.png',
  MSTR: '/tokens/mstrx.png',
  CRCL: '/tokens/crclx.png',
  SP500: '/tokens/spyx.png',
  QQQ: '/tokens/qqqx.png'
};

function defaultComplianceCategory(category) {
  if (category === 'STOCKS' || category === 'INDICES') return 'equity_perps';
  if (category === 'COMMODITIES' || category === 'FOREX') return 'commodity_fx_perps';
  return 'crypto_perps';
}

function perpMarket({
  id,
  marketId,
  symbol,
  category,
  name,
  pythFeedId = null,
  pythBenchmarkSymbol = undefined,
  complianceCategory = undefined,
  logo = undefined,
  pacificaSymbol = symbol,
  pacificaMaxLeverage = 10,
  pacificaPriceDivisor = 1,
  pacificaTickSize,
  pacificaLotSize,
  driftMarketIndex,
  jupiterSupported = false,
  jupiterMint = null,
  jupiterDecimals = null,
  jupiterMaxLeverage = null,
  okxInstId = null,
  hlCoin = null,
  hlDivisor = 1,
  yahooSymbol = null,
  binanceSymbol = null,
  priceDivisor = 1,
  szDecimals = 1,
  tickSize = 0.001,
  initialPrice = 1.0,
  oiUsdSeed = 15_000_000,
  vol24hSeed = 45_000_000,
  funding1hSeed = 0.0001
}) {
  const maxLev = Math.min(50, Math.max(5, pacificaMaxLeverage));
  const imrBps = Math.round(10_000 / maxLev);
  const mmrBps = Math.round(imrBps / 2);
  const logoExt = LOGO_EXT_OVERRIDES[symbol] || 'png';
  const effTick = pacificaTickSize ?? tickSize;
  const effLot = pacificaLotSize ?? Math.pow(10, -szDecimals);
  const resolvedLogo = logo || PERP_LOGO_ALIASES[symbol] || `/tokens/${symbol.toLowerCase()}.${logoExt}`;
  const resolvedBenchmark =
    pythBenchmarkSymbol !== undefined ? pythBenchmarkSymbol : pythFeedId ? `Crypto.${symbol}/USD` : null;

  return {
    id,
    marketId,
    marketKind: 0,
    symbol,
    pair: id,
    category,
    complianceCategory: complianceCategory || defaultComplianceCategory(category),
    name,
    pythFeedId,
    pythBenchmarkSymbol: resolvedBenchmark,
    okxInstId,
    hlCoin,
    ...(hlDivisor !== 1 ? { hlDivisor } : {}),
    yahooSymbol,
    binanceSymbol,
    ...(priceDivisor !== 1 ? { priceDivisor } : {}),
    pacificaSupported: true,
    pacificaSymbol,
    pacificaMaxLeverage: maxLev,
    ...(pacificaPriceDivisor !== 1 ? { pacificaPriceDivisor } : {}),
    pacificaTickSize: effTick,
    pacificaLotSize: effLot,
    pacificaMinOrderUsd: 10,
    driftMarketIndex: driftMarketIndex ?? marketId,
    driftMaxLeverage: maxLev,
    ...(pacificaPriceDivisor !== 1 ? { driftBaseScale: 1_000_000 } : {}),
    ...(jupiterSupported ? { jupiterSupported, jupiterMint, jupiterDecimals, jupiterMaxLeverage } : {}),
    logo: resolvedLogo,
    maxLeverage: maxLev,
    imrBps,
    mmrBps,
    takerFeeBps: 4.5,
    makerRebateBps: 1.5,
    szDecimals,
    tickSize,
    initialPrice,
    baseSpreadBps: maxLev >= 20 ? 2 : 5,
    skewKBps: maxLev >= 20 ? 30 : 55,
    confMultBps: 12_000,
    maxInventoryBase: Math.max(100, Math.round(5_000_000 / Math.max(initialPrice, 0.0001))),
    oiUsdSeed,
    vol24hSeed,
    funding1hSeed
  };
}

export const BITMAE_MARKETS = [
  perpMarket({
    id: 'SOL-PERP',
    marketId: 0,
    symbol: 'SOL',
    category: 'SOLANA',
    name: 'Solana Perpetual',
    pythFeedId: 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d',
    pacificaSymbol: 'SOL',
    pacificaMaxLeverage: 20,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    driftMarketIndex: 0,
    jupiterSupported: true,
    jupiterMint: 'So11111111111111111111111111111111111111112',
    jupiterDecimals: 9,
    jupiterMaxLeverage: 100,
    okxInstId: 'SOL-USDT-SWAP',
    hlCoin: 'SOL',
    binanceSymbol: 'SOLUSDT',
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 58.75,
    oiUsdSeed: 482_500_000,
    vol24hSeed: 1_240_000_000,
    funding1hSeed: 0.00012
  }),
  perpMarket({
    id: 'BTC-PERP',
    marketId: 1,
    symbol: 'BTC',
    category: 'MAJORS',
    name: 'Bitcoin Perpetual',
    pythFeedId: 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43',
    pacificaSymbol: 'BTC',
    pacificaMaxLeverage: 50,
    pacificaTickSize: 1.0,
    pacificaLotSize: 0.00001,
    driftMarketIndex: 1,
    jupiterSupported: true,
    jupiterMint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
    jupiterDecimals: 8,
    jupiterMaxLeverage: 100,
    okxInstId: 'BTC-USDT-SWAP',
    hlCoin: 'BTC',
    binanceSymbol: 'BTCUSDT',
    szDecimals: 5,
    tickSize: 1.0,
    initialPrice: 46_400.0,
    oiUsdSeed: 1_890_000_000,
    vol24hSeed: 3_420_000_000,
    funding1hSeed: 0.00010
  }),
  perpMarket({
    id: 'ETH-PERP',
    marketId: 2,
    symbol: 'ETH',
    category: 'MAJORS',
    name: 'Ethereum Perpetual',
    pythFeedId: 'ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace',
    pacificaSymbol: 'ETH',
    pacificaMaxLeverage: 50,
    pacificaTickSize: 0.1,
    pacificaLotSize: 0.0001,
    driftMarketIndex: 2,
    jupiterSupported: true,
    jupiterMint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
    jupiterDecimals: 8,
    jupiterMaxLeverage: 100,
    okxInstId: 'ETH-USDT-SWAP',
    hlCoin: 'ETH',
    binanceSymbol: 'ETHUSDT',
    szDecimals: 4,
    tickSize: 0.1,
    initialPrice: 1_412.6,
    oiUsdSeed: 910_000_000,
    vol24hSeed: 1_780_000_000,
    funding1hSeed: 0.00008
  }),
  perpMarket({
    id: 'JUP-PERP',
    marketId: 3,
    symbol: 'JUP',
    category: 'SOLANA',
    name: 'JUP Perpetual',
    pythFeedId: '0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996',
    pacificaSymbol: 'JUP',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 1,
    driftMarketIndex: 24,
    okxInstId: 'JUP-USDT-SWAP',
    hlCoin: 'JUP',
    binanceSymbol: 'JUPUSDT',
    szDecimals: 0,
    tickSize: 0.0001,
    initialPrice: 0.1971,
    oiUsdSeed: 64_000_000,
    vol24hSeed: 158_000_000
  }),
  perpMarket({
    id: 'PUMP-PERP',
    marketId: 4,
    symbol: 'PUMP',
    category: 'SOLANA',
    name: 'Pump Perpetual',
    pythFeedId: '7a01fca212788bba7c5bf8c9efd576a8a722f070d2c17596ff7bb609b8d5c3b9',
    pacificaSymbol: 'PUMP',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.000001,
    pacificaLotSize: 1,
    driftMarketIndex: 65,
    okxInstId: 'PUMP-USDT-SWAP',
    hlCoin: 'PUMP',
    binanceSymbol: 'PUMPUSDT',
    szDecimals: 0,
    tickSize: 0.000001,
    initialPrice: 0.002356,
    oiUsdSeed: 48_000_000,
    vol24hSeed: 120_000_000
  }),
  perpMarket({
    id: 'WIF-PERP',
    marketId: 5,
    symbol: 'WIF',
    category: 'SOLANA',
    name: 'dogwifhat Perpetual',
    pythFeedId: '4ca4beeca86f0d164160323817a4e42b10010a724c2217c6ee41b54cd4cc61fc',
    pacificaSymbol: 'WIF',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.00001,
    pacificaLotSize: 1,
    driftMarketIndex: 23,
    okxInstId: 'WIF-USDT-SWAP',
    hlCoin: 'WIF',
    binanceSymbol: 'WIFUSDT',
    szDecimals: 0,
    tickSize: 0.00001,
    initialPrice: 0.1213,
    oiUsdSeed: 88_400_000,
    vol24hSeed: 295_000_000
  }),
  perpMarket({
    id: 'BONK-PERP',
    marketId: 6,
    symbol: 'BONK',
    category: 'SOLANA',
    name: 'Bonk Perpetual (1000x)',
    pythFeedId: '72b021217ca3fe68922a19aaf990109cb9d84e9ad004b4d2025ad6f529314419',
    pacificaSymbol: 'kBONK',
    pacificaMaxLeverage: 10,
    pacificaPriceDivisor: 1000,
    pacificaTickSize: 0.000001,
    pacificaLotSize: 1,
    driftMarketIndex: 4,
    okxInstId: 'BONK-USDT-SWAP',
    hlCoin: 'kBONK',
    hlDivisor: 1000,
    binanceSymbol: '1000BONKUSDT',
    priceDivisor: 1000,
    szDecimals: 0,
    tickSize: 0.000001,
    initialPrice: 0.0000019,
    oiUsdSeed: 52_000_000,
    vol24hSeed: 210_000_000
  }),
  perpMarket({
    id: 'HYPE-PERP',
    marketId: 7,
    symbol: 'HYPE',
    category: 'MAJORS',
    name: 'HYPE Perpetual',
    pythFeedId: '4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b',
    pacificaSymbol: 'HYPE',
    pacificaMaxLeverage: 20,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.01,
    driftMarketIndex: 59,
    okxInstId: 'HYPE-USDT-SWAP',
    hlCoin: 'HYPE',
    szDecimals: 2,
    tickSize: 0.001,
    initialPrice: 58.08,
    oiUsdSeed: 194_000_000,
    vol24hSeed: 485_000_000
  }),
  {
    id: 'SOL-300-DEC',
    marketId: 8,
    marketKind: 1, // BoundedOutcomePerp [0, $1.00]
    symbol: 'SOL300',
    pair: 'SOL-300-DEC',
    category: 'OUTCOME',
    name: 'SOL >= $300 by Dec 31 [0-1]',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    okxInstId: null,
    hlCoin: null,
    binanceSymbol: null,
    pacificaSupported: false,
    pacificaSymbol: null,
    driftMarketIndex: null,
    logo: '/tokens/sol300.svg',
    maxLeverage: 10,
    imrBps: 1000,
    mmrBps: 500,
    takerFeeBps: 5.0,
    makerRebateBps: 1.0,
    szDecimals: 0,
    tickSize: 0.001,
    initialPrice: 0.425,
    baseSpreadBps: 8,
    skewKBps: 80,
    confMultBps: 10_000,
    maxInventoryBase: 1_500_000,
    expiryTs: 1798761599,
    oiUsdSeed: 12_800_000,
    vol24hSeed: 34_200_000,
    funding1hSeed: 0.00004
  },
  {
    id: 'FED-CUT-DEC',
    marketId: 9,
    marketKind: 1, // BoundedOutcomePerp [0, $1.00]
    symbol: 'FEDCUT',
    pair: 'FED-CUT-DEC',
    category: 'OUTCOME',
    name: 'Fed Rate Cut >= 25bps Dec [0-1]',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    okxInstId: null,
    hlCoin: null,
    binanceSymbol: null,
    pacificaSupported: false,
    pacificaSymbol: null,
    driftMarketIndex: null,
    logo: '/tokens/fedcut.svg',
    maxLeverage: 10,
    imrBps: 1000,
    mmrBps: 500,
    takerFeeBps: 5.0,
    makerRebateBps: 1.0,
    szDecimals: 0,
    tickSize: 0.001,
    initialPrice: 0.785,
    baseSpreadBps: 6,
    skewKBps: 75,
    confMultBps: 10_000,
    maxInventoryBase: 2_000_000,
    expiryTs: 1797619200,
    oiUsdSeed: 18_400_000,
    vol24hSeed: 41_900_000,
    funding1hSeed: 0.00002
  },
  perpMarket({
    id: 'SUI-PERP',
    marketId: 10,
    symbol: 'SUI',
    category: 'MAJORS',
    name: 'Sui Perpetual',
    pythFeedId: '23d7315113f5b1d3ba7a83604c44b94d79f4fd69af77f804fc7f920a6dc65744',
    pacificaSymbol: 'SUI',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 9,
    okxInstId: 'SUI-USDT-SWAP',
    hlCoin: 'SUI',
    binanceSymbol: 'SUIUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.584,
    oiUsdSeed: 165_000_000,
    vol24hSeed: 390_000_000
  }),
  perpMarket({
    id: 'XRP-PERP',
    marketId: 11,
    symbol: 'XRP',
    category: 'MAJORS',
    name: 'XRP Perpetual',
    pythFeedId: 'ec5d399846a9209f3fe5881d70aae9268c94339ff9817e8d18ff19fa05eea1c8',
    pacificaSymbol: 'XRP',
    pacificaMaxLeverage: 20,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.01,
    driftMarketIndex: 13,
    okxInstId: 'XRP-USDT-SWAP',
    hlCoin: 'XRP',
    binanceSymbol: 'XRPUSDT',
    szDecimals: 2,
    tickSize: 0.0001,
    initialPrice: 0.784,
    oiUsdSeed: 410_000_000,
    vol24hSeed: 880_000_000
  }),
  perpMarket({
    id: 'DOGE-PERP',
    marketId: 12,
    symbol: 'DOGE',
    category: 'MEMES',
    name: 'Dogecoin Perpetual',
    pythFeedId: 'dcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c',
    pacificaSymbol: 'DOGE',
    pacificaMaxLeverage: 20,
    pacificaTickSize: 0.00001,
    pacificaLotSize: 1,
    driftMarketIndex: 7,
    okxInstId: 'DOGE-USDT-SWAP',
    hlCoin: 'DOGE',
    binanceSymbol: 'DOGEUSDT',
    szDecimals: 0,
    tickSize: 0.00001,
    initialPrice: 0.048,
    oiUsdSeed: 320_000_000,
    vol24hSeed: 720_000_000
  }),
  perpMarket({
    id: 'BNB-PERP',
    marketId: 13,
    symbol: 'BNB',
    category: 'MAJORS',
    name: 'BNB Perpetual',
    pythFeedId: '2f95862b045670cd22bee3114c39763a4a08beeb663b145d283c31d7d1101c4f',
    pacificaSymbol: 'BNB',
    pacificaMaxLeverage: 20,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    driftMarketIndex: 8,
    okxInstId: 'BNB-USDT-SWAP',
    hlCoin: 'BNB',
    binanceSymbol: 'BNBUSDT',
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 438.44,
    oiUsdSeed: 280_000_000,
    vol24hSeed: 540_000_000
  }),
  perpMarket({
    id: 'AVAX-PERP',
    marketId: 14,
    symbol: 'AVAX',
    category: 'MAJORS',
    name: 'Avalanche Perpetual',
    pythFeedId: '93da3352f9f1d105fdfe4971cfa80e9dd777bfc5d0f683ebb6e1294b92137bb7',
    pacificaSymbol: 'AVAX',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.01,
    driftMarketIndex: 22,
    okxInstId: 'AVAX-USDT-SWAP',
    hlCoin: 'AVAX',
    binanceSymbol: 'AVAXUSDT',
    szDecimals: 2,
    tickSize: 0.001,
    initialPrice: 5.64,
    oiUsdSeed: 142_000_000,
    vol24hSeed: 310_000_000
  }),
  perpMarket({
    id: 'LINK-PERP',
    marketId: 15,
    symbol: 'LINK',
    category: 'MAJORS',
    name: 'Chainlink Perpetual',
    pythFeedId: '8ac0c70fff57e9aefdf5edf44b51d62c2d433653cbb2cf5cc06bb115af04d221',
    pacificaSymbol: 'LINK',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 16,
    okxInstId: 'LINK-USDT-SWAP',
    hlCoin: 'LINK',
    binanceSymbol: 'LINKUSDT',
    szDecimals: 1,
    tickSize: 0.001,
    initialPrice: 7.30,
    oiUsdSeed: 128_000_000,
    vol24hSeed: 260_000_000
  }),
  perpMarket({
    id: 'AAVE-PERP',
    marketId: 16,
    symbol: 'AAVE',
    category: 'MAJORS',
    name: 'Aave Perpetual',
    pythFeedId: '2b9ab1e972a281585084148ba1389800799bd4be63b957507db1349314e47445',
    pacificaSymbol: 'AAVE',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    driftMarketIndex: 30,
    okxInstId: 'AAVE-USDT-SWAP',
    hlCoin: 'AAVE',
    binanceSymbol: 'AAVEUSDT',
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 90.63,
    oiUsdSeed: 78_000_000,
    vol24hSeed: 164_000_000
  }),
  perpMarket({
    id: 'ARB-PERP',
    marketId: 17,
    symbol: 'ARB',
    category: 'ALTS',
    name: 'Arbitrum Perpetual',
    pythFeedId: '3fa4252848f9f0a1480be62745a4629d9eb1322aebab8a791e344b3b9c1adcf5',
    pacificaSymbol: 'ARB',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.00001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 6,
    okxInstId: 'ARB-USDT-SWAP',
    hlCoin: 'ARB',
    binanceSymbol: 'ARBUSDT',
    szDecimals: 1,
    tickSize: 0.00001,
    initialPrice: 0.1036,
    oiUsdSeed: 58_000_000,
    vol24hSeed: 125_000_000
  }),
  perpMarket({
    id: 'UNI-PERP',
    marketId: 18,
    symbol: 'UNI',
    category: 'ALTS',
    name: 'Uniswap Perpetual',
    pythFeedId: '78d185a741d07edb3412b09008b7c5cfb9bbbd7d568bf00ba737b456ba171501',
    pacificaSymbol: 'UNI',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 31,
    okxInstId: 'UNI-USDT-SWAP',
    hlCoin: 'UNI',
    binanceSymbol: 'UNIUSDT',
    szDecimals: 1,
    tickSize: 0.001,
    initialPrice: 3.88,
    oiUsdSeed: 52_000_000,
    vol24hSeed: 112_000_000
  }),
  perpMarket({
    id: 'NEAR-PERP',
    marketId: 19,
    symbol: 'NEAR',
    category: 'ALTS',
    name: 'NEAR Perpetual',
    pythFeedId: 'c415de8d2eba7db216527dff4b60e8f3a5311c740dadb233e13e12547e226750',
    pacificaSymbol: 'NEAR',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 32,
    okxInstId: 'NEAR-USDT-SWAP',
    hlCoin: 'NEAR',
    binanceSymbol: 'NEARUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 2.94,
    oiUsdSeed: 68_000_000,
    vol24hSeed: 148_000_000
  }),
  perpMarket({
    id: 'ADA-PERP',
    marketId: 20,
    symbol: 'ADA',
    category: 'MAJORS',
    name: 'Cardano Perpetual',
    pythFeedId: '2a01deaec9e51a579277b34b122399984d0bbf57e2458a7e42fecd2829867a0d',
    pacificaSymbol: 'ADA',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.00001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 33,
    okxInstId: 'ADA-USDT-SWAP',
    hlCoin: 'ADA',
    binanceSymbol: 'ADAUSDT',
    szDecimals: 1,
    tickSize: 0.00001,
    initialPrice: 0.1284,
    oiUsdSeed: 95_000_000,
    vol24hSeed: 210_000_000
  }),
  perpMarket({
    id: 'BCH-PERP',
    marketId: 21,
    symbol: 'BCH',
    category: 'MAJORS',
    name: 'Bitcoin Cash Perpetual',
    pythFeedId: '3dd2b63686a450ec7290df3a1e0b583c0481f651351edfa7636f39aed55cf8a3',
    pacificaSymbol: 'BCH',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    driftMarketIndex: 35,
    okxInstId: 'BCH-USDT-SWAP',
    hlCoin: 'BCH',
    binanceSymbol: 'BCHUSDT',
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 183.74,
    oiUsdSeed: 64_000_000,
    vol24hSeed: 138_000_000
  }),
  perpMarket({
    id: 'ICP-PERP',
    marketId: 22,
    symbol: 'ICP',
    category: 'ALTS',
    name: 'Internet Computer Perpetual',
    pythFeedId: 'c9907d786c5821547777780a1e4f89484f3417cb14dd244f2b0a34ea7a554d67',
    pacificaSymbol: 'ICP',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 36,
    okxInstId: 'ICP-USDT-SWAP',
    hlCoin: 'ICP',
    binanceSymbol: 'ICPUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 1.59,
    oiUsdSeed: 32_000_000,
    vol24hSeed: 74_000_000
  }),
  perpMarket({
    id: 'TAO-PERP',
    marketId: 23,
    symbol: 'TAO',
    category: 'ALTS',
    name: 'Bittensor Perpetual',
    pythFeedId: '410f41de235f2db824e562ea7ab2d3d3d4ff048316c61d629c0b93f58584e1af',
    pacificaSymbol: 'TAO',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    driftMarketIndex: 26,
    okxInstId: 'TAO-USDT-SWAP',
    hlCoin: 'TAO',
    binanceSymbol: 'TAOUSDT',
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 151.4,
    oiUsdSeed: 74_000_000,
    vol24hSeed: 162_000_000
  }),
  perpMarket({
    id: 'WLD-PERP',
    marketId: 24,
    symbol: 'WLD',
    category: 'ALTS',
    name: 'Worldcoin Perpetual',
    pythFeedId: 'd6835ad1f773de4a378115eb6824bd0c0e42d84d1c84d9750e853fb6b6c7794a',
    pacificaSymbol: 'WLD',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 37,
    okxInstId: 'WLD-USDT-SWAP',
    hlCoin: 'WLD',
    binanceSymbol: 'WLDUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.2026,
    oiUsdSeed: 46_000_000,
    vol24hSeed: 104_000_000
  }),
  perpMarket({
    id: 'LTC-PERP',
    marketId: 25,
    symbol: 'LTC',
    category: 'MAJORS',
    name: 'Litecoin Perpetual',
    pythFeedId: '6e3f3fa8253588df9326580180233eb791e03b443a3ba7a1d892e73874e19a54',
    pacificaSymbol: 'LTC',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    driftMarketIndex: 60,
    okxInstId: 'LTC-USDT-SWAP',
    hlCoin: 'LTC',
    binanceSymbol: 'LTCUSDT',
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 35.1,
    oiUsdSeed: 86_000_000,
    vol24hSeed: 190_000_000
  }),
  perpMarket({
    id: 'ZEC-PERP',
    marketId: 26,
    symbol: 'ZEC',
    category: 'MAJORS',
    name: 'Zcash Perpetual',
    pythFeedId: 'be9b59d178f0d6a97ab4c343bff2aa69caa1eaae3e9048a65788c529b125bb24',
    pacificaSymbol: 'ZEC',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    driftMarketIndex: 38,
    okxInstId: 'ZEC-USDT-SWAP',
    hlCoin: 'ZEC',
    binanceSymbol: 'ZECUSDT',
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 738.3,
    oiUsdSeed: 118_000_000,
    vol24hSeed: 340_000_000
  }),
  perpMarket({
    id: 'ENA-PERP',
    marketId: 27,
    symbol: 'ENA',
    category: 'ALTS',
    name: 'Ethena Perpetual',
    pythFeedId: 'b7910ba7322db020416fcac28b48c01212fd9cc8fbcbaf7d30477ed8605f6bd4',
    pacificaSymbol: 'ENA',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.00001,
    pacificaLotSize: 1,
    driftMarketIndex: 39,
    okxInstId: 'ENA-USDT-SWAP',
    hlCoin: 'ENA',
    binanceSymbol: 'ENAUSDT',
    szDecimals: 0,
    tickSize: 0.00001,
    initialPrice: 0.0903,
    oiUsdSeed: 84_000_000,
    vol24hSeed: 192_000_000
  }),
  perpMarket({
    id: 'LDO-PERP',
    marketId: 28,
    symbol: 'LDO',
    category: 'ALTS',
    name: 'Lido DAO Perpetual',
    pythFeedId: 'c63e2a7f37a04e5e614c07238bedb25dcc38927fba8fe890597a593c0b2fa4ad',
    pacificaSymbol: 'LDO',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 40,
    okxInstId: 'LDO-USDT-SWAP',
    hlCoin: 'LDO',
    binanceSymbol: 'LDOUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.1911,
    oiUsdSeed: 44_000_000,
    vol24hSeed: 98_000_000
  }),
  perpMarket({
    id: 'CRV-PERP',
    marketId: 29,
    symbol: 'CRV',
    category: 'ALTS',
    name: 'Curve Perpetual',
    pythFeedId: 'a19d04ac696c7a6616d291c7e5d1377cc8be437c327b75adb5dc1bad745fcae8',
    pacificaSymbol: 'CRV',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 41,
    okxInstId: 'CRV-USDT-SWAP',
    hlCoin: 'CRV',
    binanceSymbol: 'CRVUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.1292,
    oiUsdSeed: 38_000_000,
    vol24hSeed: 82_000_000
  }),
  perpMarket({
    id: 'STRK-PERP',
    marketId: 30,
    symbol: 'STRK',
    category: 'ALTS',
    name: 'Starknet Perpetual',
    pythFeedId: '6a182399ff70ccf3e06024898942028204125a819e519a335ffa4579e66cd870',
    pacificaSymbol: 'STRK',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.00001,
    pacificaLotSize: 1,
    driftMarketIndex: 43,
    okxInstId: 'STRK-USDT-SWAP',
    hlCoin: 'STRK',
    binanceSymbol: 'STRKUSDT',
    szDecimals: 0,
    tickSize: 0.00001,
    initialPrice: 0.0514,
    oiUsdSeed: 29_000_000,
    vol24hSeed: 64_000_000
  }),
  perpMarket({
    id: 'ZK-PERP',
    marketId: 31,
    symbol: 'ZK',
    category: 'ALTS',
    name: 'ZKsync Perpetual',
    pythFeedId: 'cc03dc09298fb447e0bf9afdb760d5b24340fd2167fd33d8967dd8f9a141a2e8',
    pacificaSymbol: 'ZK',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.000001,
    pacificaLotSize: 1,
    driftMarketIndex: 44,
    okxInstId: 'ZK-USDT-SWAP',
    hlCoin: 'ZK',
    binanceSymbol: 'ZKUSDT',
    szDecimals: 0,
    tickSize: 0.000001,
    initialPrice: 0.00653,
    oiUsdSeed: 24_000_000,
    vol24hSeed: 52_000_000
  }),
  perpMarket({
    id: 'ZRO-PERP',
    marketId: 32,
    symbol: 'ZRO',
    category: 'ALTS',
    name: 'LayerZero Perpetual',
    pythFeedId: '3bd860bea28bf982fa06bcf358118064bb114086cc03993bd76197eaab0b8018',
    pacificaSymbol: 'ZRO',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 46,
    okxInstId: 'ZRO-USDT-SWAP',
    hlCoin: 'ZRO',
    binanceSymbol: 'ZROUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.6396,
    oiUsdSeed: 42_000_000,
    vol24hSeed: 95_000_000
  }),
  perpMarket({
    id: 'PEPE-PERP',
    marketId: 33,
    symbol: 'PEPE',
    category: 'MEMES',
    name: 'Pepe Perpetual (1000x)',
    pythFeedId: 'd69731a2e74ac1ce884fc3890f7ee324b6deb66147055249568869ed700882e4',
    pacificaSymbol: 'kPEPE',
    pacificaMaxLeverage: 10,
    pacificaPriceDivisor: 1000,
    pacificaTickSize: 0.000001,
    pacificaLotSize: 1,
    driftMarketIndex: 10,
    okxInstId: 'PEPE-USDT-SWAP',
    hlCoin: 'kPEPE',
    hlDivisor: 1000,
    binanceSymbol: '1000PEPEUSDT',
    priceDivisor: 1000,
    szDecimals: 0,
    tickSize: 0.000001,
    initialPrice: 0.0000037,
    oiUsdSeed: 220_000_000,
    vol24hSeed: 610_000_000
  }),
  perpMarket({
    id: 'PAXG-PERP',
    marketId: 34,
    symbol: 'PAXG',
    category: 'MAJORS',
    name: 'PAX Gold Perpetual',
    pythFeedId: '273717b49430906f4b0c230e99aa1007f83758e3199edbc887c0d06c3e332494',
    pacificaSymbol: 'PAXG',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.1,
    pacificaLotSize: 0.001,
    driftMarketIndex: 47,
    okxInstId: 'PAXG-USDT-SWAP',
    hlCoin: 'PAXG',
    binanceSymbol: 'PAXGUSDT',
    szDecimals: 3,
    tickSize: 0.1,
    initialPrice: 3_754.5,
    oiUsdSeed: 92_000_000,
    vol24hSeed: 215_000_000
  }),
  perpMarket({
    id: 'PENGU-PERP',
    marketId: 35,
    symbol: 'PENGU',
    category: 'MEMES',
    name: 'Pudgy Penguins Perpetual',
    pythFeedId: 'bed3097008b9b5e3c93bec20be79cb43986b85a996475589351a21e67bae9b61',
    pacificaSymbol: 'PENGU',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.000001,
    pacificaLotSize: 1,
    driftMarketIndex: 62,
    okxInstId: 'PENGU-USDT-SWAP',
    hlCoin: 'PENGU',
    binanceSymbol: 'PENGUUSDT',
    szDecimals: 0,
    tickSize: 0.000001,
    initialPrice: 0.00333,
    oiUsdSeed: 48_000_000,
    vol24hSeed: 145_000_000
  }),
  perpMarket({
    id: 'TRUMP-PERP',
    marketId: 36,
    symbol: 'TRUMP',
    category: 'MEMES',
    name: 'TRUMP Perpetual',
    pythFeedId: '879551021853eec7a7dc827578e8e69da7e4fa8148339aa0d3d5296405be4b1a',
    pacificaSymbol: 'TRUMP',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 64,
    okxInstId: 'TRUMP-USDT-SWAP',
    hlCoin: 'TRUMP',
    binanceSymbol: 'TRUMPUSDT',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.754,
    oiUsdSeed: 96_000_000,
    vol24hSeed: 340_000_000
  }),
  perpMarket({
    id: 'XMR-PERP',
    marketId: 37,
    symbol: 'XMR',
    category: 'MAJORS',
    name: 'Monero Perpetual',
    pythFeedId: '46b8cc9347f04391764a0361e0b17c3ba394b001e7c304f7650f6376e37c321d',
    pacificaSymbol: 'XMR',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    driftMarketIndex: 48,
    okxInstId: 'XMR-USDT-SWAP',
    hlCoin: 'XMR',
    binanceSymbol: 'XMRUSDT',
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 339.76,
    oiUsdSeed: 76_000_000,
    vol24hSeed: 185_000_000
  }),
  perpMarket({
    id: 'FARTCOIN-PERP',
    marketId: 38,
    symbol: 'FARTCOIN',
    category: 'MEMES',
    name: 'Fartcoin Perpetual',
    pythFeedId: '58cd29ef0e714c5affc44f269b2c1899a52da4169d7acc147b9da692e6953608',
    pacificaSymbol: 'FARTCOIN',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.00001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 49,
    hlCoin: 'FARTCOIN',
    szDecimals: 1,
    tickSize: 0.00001,
    initialPrice: 0.0593,
    oiUsdSeed: 44_000_000,
    vol24hSeed: 112_000_000
  }),
  perpMarket({
    id: 'VIRTUAL-PERP',
    marketId: 39,
    symbol: 'VIRTUAL',
    category: 'SOLANA',
    name: 'Virtuals Protocol Perpetual',
    pythFeedId: '8132e3eb1dac3e56939a16ff83848d194345f6688bff97eb1c8bd462d558802b',
    pacificaSymbol: 'VIRTUAL',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    driftMarketIndex: 50,
    hlCoin: 'VIRTUAL',
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.2615,
    oiUsdSeed: 32_000_000,
    vol24hSeed: 78_000_000
  }),
  // US Stocks & Equities Perpetuals
  perpMarket({
    id: 'NVDA-PERP',
    marketId: 40,
    symbol: 'NVDA',
    category: 'STOCKS',
    name: 'NVIDIA Corporation Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.NVDA/USD',
    yahooSymbol: 'NVDA',
    pacificaSymbol: 'NVDA',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 130.0,
    oiUsdSeed: 12_000_000,
    vol24hSeed: 35_000_000
  }),
  perpMarket({
    id: 'TSLA-PERP',
    marketId: 41,
    symbol: 'TSLA',
    category: 'STOCKS',
    name: 'Tesla Inc. Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.TSLA/USD',
    yahooSymbol: 'TSLA',
    pacificaSymbol: 'TSLA',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 356.5,
    oiUsdSeed: 10_000_000,
    vol24hSeed: 28_000_000
  }),
  perpMarket({
    id: 'GOOGL-PERP',
    marketId: 42,
    symbol: 'GOOGL',
    category: 'STOCKS',
    name: 'Alphabet Inc. Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.GOOGL/USD',
    yahooSymbol: 'GOOGL',
    pacificaSymbol: 'GOOGL',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 286.5,
    oiUsdSeed: 8_000_000,
    vol24hSeed: 20_000_000
  }),
  perpMarket({
    id: 'META-PERP',
    marketId: 43,
    symbol: 'META',
    category: 'STOCKS',
    name: 'Meta Platforms Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.META/USD',
    yahooSymbol: 'META',
    pacificaSymbol: 'META',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 664.6,
    oiUsdSeed: 7_500_000,
    vol24hSeed: 18_000_000
  }),
  perpMarket({
    id: 'PLTR-PERP',
    marketId: 44,
    symbol: 'PLTR',
    category: 'STOCKS',
    name: 'Palantir Technologies Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.PLTR/USD',
    yahooSymbol: 'PLTR',
    pacificaSymbol: 'PLTR',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 184.2,
    oiUsdSeed: 6_500_000,
    vol24hSeed: 16_000_000
  }),
  perpMarket({
    id: 'HOOD-PERP',
    marketId: 45,
    symbol: 'HOOD',
    category: 'STOCKS',
    name: 'Robinhood Markets Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.HOOD/USD',
    yahooSymbol: 'HOOD',
    pacificaSymbol: 'HOOD',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.01,
    szDecimals: 2,
    tickSize: 0.001,
    initialPrice: 67.93,
    oiUsdSeed: 5_000_000,
    vol24hSeed: 12_000_000
  }),
  perpMarket({
    id: 'MSTR-PERP',
    marketId: 46,
    symbol: 'MSTR',
    category: 'STOCKS',
    name: 'Strategy (MicroStrategy) Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.MSTR/USD',
    yahooSymbol: 'MSTR',
    pacificaSymbol: 'MSTR',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.01,
    szDecimals: 2,
    tickSize: 0.001,
    initialPrice: 61.58,
    oiUsdSeed: 7_000_000,
    vol24hSeed: 19_000_000
  }),
  perpMarket({
    id: 'CRCL-PERP',
    marketId: 47,
    symbol: 'CRCL',
    category: 'STOCKS',
    name: 'Circle Internet Financial Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    yahooSymbol: 'CRCL',
    pacificaSymbol: 'CRCL',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 45.56,
    oiUsdSeed: 4_500_000,
    vol24hSeed: 11_000_000
  }),
  perpMarket({
    id: 'MU-PERP',
    marketId: 48,
    symbol: 'MU',
    category: 'STOCKS',
    name: 'Micron Technology Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.MU/USD',
    yahooSymbol: 'MU',
    pacificaSymbol: 'MU',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 661.2,
    oiUsdSeed: 4_500_000,
    vol24hSeed: 11_000_000
  }),
  perpMarket({
    id: 'SPCX-PERP',
    marketId: 49,
    symbol: 'SPCX',
    category: 'STOCKS',
    name: 'SpaceX Pre-IPO Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    pacificaSymbol: 'SPCX',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.01,
    szDecimals: 2,
    tickSize: 0.01,
    initialPrice: 131.2,
    oiUsdSeed: 6_000_000,
    vol24hSeed: 15_000_000
  }),
  // Indices & Thematic Basket Perpetuals
  perpMarket({
    id: 'SP500-PERP',
    marketId: 50,
    symbol: 'SP500',
    category: 'INDICES',
    name: 'S&P 500 Index Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    yahooSymbol: 'ES=F',
    pacificaSymbol: 'SP500',
    pacificaMaxLeverage: 20,
    pacificaTickSize: 0.1,
    pacificaLotSize: 0.0001,
    szDecimals: 4,
    tickSize: 0.1,
    initialPrice: 7232.5,
    oiUsdSeed: 18_000_000,
    vol24hSeed: 48_000_000
  }),
  perpMarket({
    id: 'QQQ-PERP',
    marketId: 51,
    symbol: 'QQQ',
    category: 'INDICES',
    name: 'Nasdaq-100 ETF Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Equity.US.QQQ/USD',
    yahooSymbol: 'QQQ',
    pacificaSymbol: 'QQQ',
    pacificaMaxLeverage: 20,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 647.56,
    oiUsdSeed: 12_000_000,
    vol24hSeed: 32_000_000
  }),
  perpMarket({
    id: 'URNM-PERP',
    marketId: 52,
    symbol: 'URNM',
    category: 'INDICES',
    name: 'Global Uranium Miners Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    yahooSymbol: 'URNM',
    pacificaSymbol: 'URNM',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.01,
    szDecimals: 2,
    tickSize: 0.001,
    initialPrice: 37.1,
    oiUsdSeed: 3_500_000,
    vol24hSeed: 8_000_000
  }),
  // Commodities & Precious Metals Perpetuals
  perpMarket({
    id: 'XAU-PERP',
    marketId: 53,
    symbol: 'XAU',
    category: 'COMMODITIES',
    name: 'Gold Spot Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Metal.XAU/USD',
    yahooSymbol: 'GC=F',
    pacificaSymbol: 'XAU',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.1,
    pacificaLotSize: 0.0001,
    szDecimals: 4,
    tickSize: 0.1,
    initialPrice: 3771.6,
    oiUsdSeed: 20_000_000,
    vol24hSeed: 55_000_000
  }),
  perpMarket({
    id: 'XAG-PERP',
    marketId: 54,
    symbol: 'XAG',
    category: 'COMMODITIES',
    name: 'Silver Spot Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'Metal.XAG/USD',
    yahooSymbol: 'SI=F',
    pacificaSymbol: 'XAG',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.01,
    szDecimals: 2,
    tickSize: 0.001,
    initialPrice: 45.07,
    oiUsdSeed: 8_000_000,
    vol24hSeed: 22_000_000
  }),
  perpMarket({
    id: 'CL-PERP',
    marketId: 55,
    symbol: 'CL',
    category: 'COMMODITIES',
    name: 'WTI Crude Oil Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    yahooSymbol: 'CL=F',
    pacificaSymbol: 'CL',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.001,
    pacificaLotSize: 0.01,
    szDecimals: 2,
    tickSize: 0.001,
    initialPrice: 81.26,
    oiUsdSeed: 12_000_000,
    vol24hSeed: 34_000_000
  }),
  perpMarket({
    id: 'NATGAS-PERP',
    marketId: 56,
    symbol: 'NATGAS',
    category: 'COMMODITIES',
    name: 'Henry Hub Natural Gas Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    yahooSymbol: 'NG=F',
    pacificaSymbol: 'NATGAS',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 3.49,
    oiUsdSeed: 6_000_000,
    vol24hSeed: 18_000_000
  }),
  perpMarket({
    id: 'COPPER-PERP',
    marketId: 57,
    symbol: 'COPPER',
    category: 'COMMODITIES',
    name: 'High-Grade Copper Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    yahooSymbol: 'HG=F',
    pacificaSymbol: 'COPPER',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.01,
    szDecimals: 2,
    tickSize: 0.0001,
    initialPrice: 5.58,
    oiUsdSeed: 5_000_000,
    vol24hSeed: 14_000_000
  }),
  perpMarket({
    id: 'PLATINUM-PERP',
    marketId: 58,
    symbol: 'PLATINUM',
    category: 'COMMODITIES',
    name: 'Platinum Spot Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    yahooSymbol: 'PL=F',
    pacificaSymbol: 'PLATINUM',
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.1,
    pacificaLotSize: 0.0001,
    szDecimals: 4,
    tickSize: 0.1,
    initialPrice: 1345.0,
    oiUsdSeed: 3_500_000,
    vol24hSeed: 9_000_000
  }),
  // G10 Forex Perpetuals
  perpMarket({
    id: 'EURUSD-PERP',
    marketId: 59,
    symbol: 'EURUSD',
    category: 'FOREX',
    name: 'Euro / US Dollar Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'FX.EUR/USD',
    yahooSymbol: 'EURUSD=X',
    pacificaSymbol: 'EURUSD',
    pacificaMaxLeverage: 50,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 1.0869,
    oiUsdSeed: 16_000_000,
    vol24hSeed: 45_000_000
  }),
  perpMarket({
    id: 'USDJPY-PERP',
    marketId: 60,
    symbol: 'USDJPY',
    category: 'FOREX',
    name: 'US Dollar / Japanese Yen Perpetual',
    pythFeedId: null,
    pythBenchmarkSymbol: 'FX.USD/JPY',
    yahooSymbol: 'JPY=X',
    pacificaSymbol: 'USDJPY',
    pacificaMaxLeverage: 50,
    pacificaTickSize: 0.01,
    pacificaLotSize: 0.001,
    szDecimals: 3,
    tickSize: 0.01,
    initialPrice: 160.72,
    oiUsdSeed: 14_000_000,
    vol24hSeed: 38_000_000
  }),
  // Additional Live Crypto Perpetuals
  perpMarket({
    id: 'KAITO-PERP',
    marketId: 61,
    symbol: 'KAITO',
    category: 'ALTS',
    name: 'Kaito AI Perpetual',
    pythFeedId: null,
    okxInstId: 'KAITO-USDT-SWAP',
    hlCoin: 'KAITO',
    pacificaSymbol: 'KAITO',
    pacificaMaxLeverage: 5,
    pacificaTickSize: 0.0001,
    pacificaLotSize: 0.1,
    szDecimals: 1,
    tickSize: 0.0001,
    initialPrice: 0.1207,
    oiUsdSeed: 4_000_000,
    vol24hSeed: 12_000_000
  }),
  perpMarket({
    id: 'SHIB-PERP',
    marketId: 62,
    symbol: 'SHIB',
    category: 'MEMES',
    name: 'Shiba Inu Perpetual (1000x)',
    pythFeedId: null,
    okxInstId: 'SHIB-USDT-SWAP',
    hlCoin: 'kSHIB',
    hlDivisor: 1000,
    pacificaSymbol: 'kSHIB',
    pacificaPriceDivisor: 1000,
    pacificaMaxLeverage: 10,
    pacificaTickSize: 0.000001,
    pacificaLotSize: 1,
    priceDivisor: 1000,
    szDecimals: 0,
    tickSize: 0.000001,
    initialPrice: 0.0000033,
    oiUsdSeed: 18_000_000,
    vol24hSeed: 45_000_000
  })
];

export const PACIFICA_SUPPORTED_MARKETS = BITMAE_MARKETS.filter(
  (m) => Boolean(m.pacificaSupported && m.pacificaSymbol)
);

const PACIFICA_SYMBOL_MAP = new Map(
  PACIFICA_SUPPORTED_MARKETS.map((m) => [String(m.pacificaSymbol).toUpperCase(), m])
);

export function isPacificaSupportedMarket(marketOrId) {
  const m = typeof marketOrId === 'object' ? marketOrId : findMarket(marketOrId);
  return Boolean(m && m.pacificaSupported && m.pacificaSymbol);
}

export function getPacificaMarketBySymbol(sym) {
  const clean = String(sym || '').trim().toUpperCase().replace(/-PERP$/, '');
  return (
    PACIFICA_SYMBOL_MAP.get(clean) ||
    PACIFICA_SUPPORTED_MARKETS.find((m) => m.symbol === clean) ||
    null
  );
}

// Legacy compatibility aliases
export const DRIFT_SUPPORTED_MARKETS = PACIFICA_SUPPORTED_MARKETS;
const DRIFT_INDEX_MAP = new Map(
  DRIFT_SUPPORTED_MARKETS.map((m) => [m.driftMarketIndex, m])
);

export function isDriftSupportedMarket(marketOrId) {
  return isPacificaSupportedMarket(marketOrId);
}

export function getDriftMarketByIndex(driftMarketIndex) {
  return DRIFT_INDEX_MAP.get(Number(driftMarketIndex)) || null;
}

export function findMarket(query) {
  const clean = String(query || '').trim().toUpperCase();
  return (
    BITMAE_MARKETS.find(
      (m) =>
        m.id === clean ||
        m.symbol === clean ||
        m.pair === clean ||
        String(m.pacificaSymbol || '').toUpperCase() === clean
    ) || null
  );
}

const DYNAMIC_STOCK_SYMS = new Set([
  'NVDA', 'TSLA', 'AAPL', 'GOOGL', 'META', 'AMZN', 'MSFT', 'COIN', 'MSTR',
  'HOOD', 'PLTR', 'CRCL', 'MU', 'SNDK', 'SKHYNIX', 'SAMSUNG', 'SPCX',
  'URNM', 'AMD', 'NFLX', 'INTC', 'ASML', 'TSM', 'ARM'
]);
const DYNAMIC_INDEX_SYMS = new Set(['SP500', 'QQQ', 'NI225', 'NDX', 'DJI', 'RUT', 'DRAM']);
const DYNAMIC_COMMODITY_SYMS = new Set(['XAU', 'XAG', 'CL', 'NATGAS', 'COPPER', 'PLATINUM', 'PALLADIUM', 'PAXG']);
const DYNAMIC_FOREX_SYMS = new Set(['EURUSD', 'USDJPY', 'GBPUSD', 'AUDUSD', 'USDCHF', 'USDCAD', 'EUR', 'JPY', 'GBP']);
const DYNAMIC_MEME_SYMS = new Set([
  'DOGE', 'PEPE', 'SHIB', 'BONK', 'WIF', 'PENGU', 'FARTCOIN', 'PUMP',
  'PIPPIN', 'USELESS', 'POPCAT', 'MOODENG', 'PNUT', 'GOAT'
]);
const DYNAMIC_SOL_SYMS = new Set(['SOL', 'JUP', 'PYTH', 'JTO', 'RAY', 'KMNO', 'W', 'TNSR', 'HNT', 'JITOSOL']);

function classifyDynamicCategory(sym) {
  const s = String(sym || '').toUpperCase();
  if (DYNAMIC_STOCK_SYMS.has(s)) return 'STOCKS';
  if (DYNAMIC_INDEX_SYMS.has(s)) return 'INDICES';
  if (DYNAMIC_COMMODITY_SYMS.has(s)) return 'COMMODITIES';
  if (DYNAMIC_FOREX_SYMS.has(s)) return 'FOREX';
  if (DYNAMIC_MEME_SYMS.has(s)) return 'MEMES';
  if (DYNAMIC_SOL_SYMS.has(s)) return 'SOLANA';
  return 'ALTS';
}

function decimalsFromStep(stepVal, fallback = 2) {
  const str = String(stepVal ?? '').trim();
  if (!str || !str.includes('.')) {
    const n = Number(stepVal);
    return Number.isFinite(n) && n >= 1 ? 0 : fallback;
  }
  const frac = str.split('.')[1].replace(/0+$/, '');
  return Math.max(0, Math.min(8, frac.length));
}

export function createDynamicPacificaMarket(spec = {}, { marketId = 1000, priceEntry = null } = {}) {
  const rawSym = String(spec?.symbol || '').trim();
  if (!rawSym || rawSym.includes('-')) return null;
  if (spec?.instrument_type && String(spec.instrument_type).toLowerCase() !== 'perpetual') {
    return null;
  }

  const isKPrefix = /^k[A-Z0-9]+$/.test(rawSym);
  const symbol = (isKPrefix ? rawSym.slice(1) : rawSym).toUpperCase();
  const pacificaSymbol = isKPrefix ? rawSym : symbol;
  const div = isKPrefix ? 1000 : 1;
  const category = classifyDynamicCategory(symbol);
  const maxLev = Math.min(50, Math.max(1, Number(spec?.max_leverage || 10)));
  const imrBps = Math.round(10_000 / maxLev);
  const mmrBps = Math.round(imrBps / 2);
  const lotSize = Number(spec?.lot_size) > 0 ? Number(spec.lot_size) : 0.01;
  const rawTick = Number(spec?.tick_size) > 0 ? Number(spec.tick_size) : 0.001;
  const tickSize = Number(Math.max(1e-8, rawTick / div).toFixed(8));
  const szDecimals = decimalsFromStep(spec?.lot_size, lotSize >= 1 ? 0 : 2);
  const rawPx = Number(priceEntry?.mark || priceEntry?.mid || priceEntry?.oracle || 0);
  const initialPrice = rawPx > 0 ? rawPx / div : 1.0;
  const oiUsd = rawPx > 0 ? Number(priceEntry?.open_interest || 0) * rawPx : 500_000;
  const volUsd = Number(priceEntry?.volume_24h || 0) || 1_000_000;

  return {
    id: `${symbol}-PERP`,
    marketId,
    marketKind: 0,
    symbol,
    pair: `${symbol}-PERP`,
    category,
    complianceCategory: defaultComplianceCategory(category),
    name: `${symbol} Perpetual`,
    pythFeedId: null,
    pythBenchmarkSymbol: null,
    okxInstId: null,
    hlCoin: null,
    yahooSymbol: null,
    binanceSymbol: null,
    pacificaSupported: true,
    pacificaSymbol,
    pacificaMaxLeverage: maxLev,
    ...(div !== 1 ? { pacificaPriceDivisor: div, priceDivisor: div } : {}),
    pacificaTickSize: rawTick,
    pacificaLotSize: lotSize,
    pacificaMinOrderUsd: Number(spec?.min_order_size || 10),
    driftMarketIndex: marketId,
    driftMaxLeverage: maxLev,
    logo: null,
    maxLeverage: maxLev,
    imrBps,
    mmrBps,
    takerFeeBps: 4.5,
    makerRebateBps: 1.5,
    szDecimals,
    tickSize,
    initialPrice,
    oiUsdSeed: oiUsd,
    vol24hSeed: volUsd,
    funding1hSeed: Number(priceEntry?.funding || 0.0001),
    dynamicDiscovered: true
  };
}

export function mergeDynamicPacificaMarkets(
  baseMarkets = BITMAE_MARKETS,
  pacificaSpecs = [],
  pacificaPrices = [],
  catalogMeta = null
) {
  const baseList = Array.isArray(baseMarkets) && baseMarkets.length > 0 ? baseMarkets : BITMAE_MARKETS;
  const specs = Array.isArray(pacificaSpecs) ? pacificaSpecs : [];
  const priceRows = Array.isArray(pacificaPrices) ? pacificaPrices : [];

  const getMeta = (upperSym) => {
    if (!catalogMeta || !upperSym) return null;
    if (catalogMeta instanceof Map) return catalogMeta.get(upperSym) || null;
    return catalogMeta[upperSym] || null;
  };

  const priceBySym = new Map();
  for (const p of priceRows) {
    const s = String(p?.symbol || '').trim();
    if (s) priceBySym.set(s.toUpperCase(), p);
  }

  const specByUpperSym = new Map();
  for (const s of specs) {
    const raw = String(s?.symbol || '').trim();
    if (!raw || raw.includes('-')) continue;
    if (s?.instrument_type && String(s.instrument_type).toLowerCase() !== 'perpetual') continue;
    specByUpperSym.set(raw.toUpperCase(), s);
  }

  const hasLiveCatalog = specByUpperSym.size >= 10;

  const merged = baseList.map((m) => {
    const pacSym = String(m.pacificaSymbol || '').toUpperCase();
    const spec = m.pacificaSupported && pacSym ? specByUpperSym.get(pacSym) : null;
    const meta = getMeta(pacSym);
    if (!spec) {
      if (m.pacificaSupported && pacSym && (hasLiveCatalog || meta?.status === 'delisted')) {
        return {
          ...m,
          pacificaSupported: false,
          driftSupported: false,
          isDelisted: true,
          marketStatus: 'delisted',
          delistedAt: meta?.delistedAt || null
        };
      }
      return m;
    }
    const liveLev = Number(spec.max_leverage);
    const liveTick = Number(spec.tick_size);
    const liveLot = Number(spec.lot_size);
    const liveMinOrder = Number(spec.min_order_size);
    return {
      ...m,
      ...(Number.isFinite(liveLev) && liveLev > 0
        ? { pacificaMaxLeverage: liveLev, driftMaxLeverage: liveLev, maxLeverage: Math.min(50, liveLev) }
        : {}),
      ...(Number.isFinite(liveTick) && liveTick > 0 ? { pacificaTickSize: liveTick } : {}),
      ...(Number.isFinite(liveLot) && liveLot > 0 ? { pacificaLotSize: liveLot } : {}),
      ...(Number.isFinite(liveMinOrder) && liveMinOrder > 0 ? { pacificaMinOrderUsd: liveMinOrder } : {}),
      isDelisted: false,
      marketStatus: 'active',
      isNew: Boolean(meta?.isNew),
      listedAt: meta?.listedAt || null
    };
  });

  const seenIds = new Set(merged.map((m) => String(m.id || '').toUpperCase()));
  const seenPacSyms = new Set(
    merged.map((m) => String(m.pacificaSymbol || '').toUpperCase()).filter(Boolean)
  );
  const seenBaseSyms = new Set(merged.map((m) => String(m.symbol || '').toUpperCase()));

  let nextId = 1000;
  for (const [upperSym, spec] of specByUpperSym.entries()) {
    const raw = String(spec.symbol || '').trim();
    const baseSym = (/^k[A-Z0-9]+$/.test(raw) ? raw.slice(1) : raw).toUpperCase();
    const candId = `${baseSym}-PERP`;
    if (seenIds.has(candId) || seenPacSyms.has(upperSym) || seenBaseSyms.has(baseSym)) {
      continue;
    }
    const dyn = createDynamicPacificaMarket(spec, {
      marketId: nextId++,
      priceEntry: priceBySym.get(upperSym) || null
    });
    if (dyn) {
      const meta = getMeta(upperSym);
      merged.push({
        ...dyn,
        isDelisted: false,
        marketStatus: 'active',
        isNew: Boolean(meta?.isNew),
        listedAt: meta?.listedAt || null
      });
      seenIds.add(dyn.id);
      seenPacSyms.add(upperSym);
      seenBaseSyms.add(dyn.symbol);
    }
  }

  return merged;
}

export function resolveDynamicMarket(query, mergedMarkets = null) {
  const raw = String(query || '').trim();
  if (!raw) return null;
  const cleanUpper = raw.toUpperCase();

  if (Array.isArray(mergedMarkets) && mergedMarkets.length > 0) {
    const hit = mergedMarkets.find(
      (m) =>
        m.id === cleanUpper ||
        m.symbol === cleanUpper ||
        m.pair === cleanUpper ||
        String(m.pacificaSymbol || '').toUpperCase() === cleanUpper
    );
    if (hit) return hit;
  }

  const staticHit = findMarket(raw);
  if (staticHit) return staticHit;

  const stripped = raw.replace(/-PERP$/i, '').replace(/\/USDC$/i, '').trim();
  if (!stripped || stripped.includes('-') || !/^[a-zA-Z0-9]{1,16}$/.test(stripped)) {
    return null;
  }
  return createDynamicPacificaMarket({
    symbol: /^k[A-Z0-9]+$/.test(stripped) ? stripped : stripped.toUpperCase(),
    instrument_type: 'perpetual'
  });
}
