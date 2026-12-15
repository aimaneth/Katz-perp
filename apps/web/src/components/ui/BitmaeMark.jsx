import React, { useState, useEffect } from 'react';

const TOKEN_ICONS = {
  SOL: '/tokens/sol.png',
  WSOL: '/tokens/sol.png',
  BTC: '/tokens/btc.png',
  WBTC: '/tokens/wbtc.png',
  ETH: '/tokens/eth.png',
  WETH: '/tokens/weth.png',
  JUP: '/tokens/jup.png',
  JTO: '/tokens/jto.png',
  WIF: '/tokens/wif.png',
  BONK: '/tokens/bonk.png',
  HYPE: '/tokens/hype.png',
  USDC: '/tokens/usdc.png',
  USDT: '/tokens/usdt.png',
  JITOSOL: '/tokens/jitosol.png',
  SOL300: '/tokens/sol300.svg',
  FEDCUT: '/tokens/fedcut.svg',
  SUI: '/tokens/sui.png',
  XRP: '/tokens/xrp.png',
  DOGE: '/tokens/doge.png',
  BNB: '/tokens/bnb.png',
  AVAX: '/tokens/avax.png',
  LINK: '/tokens/link.png',
  APT: '/tokens/apt.png',
  ARB: '/tokens/arb.jpg',
  OP: '/tokens/op.png',
  POL: '/tokens/pol.png',
  INJ: '/tokens/inj.png',
  TIA: '/tokens/tia.jpg',
  SEI: '/tokens/sei.png',
  TAO: '/tokens/tao.jpg',
  TON: '/tokens/ton.png',
  LTC: '/tokens/ltc.png',
  RENDER: '/tokens/render.png',
  PYTH: '/tokens/pyth.png',
  HNT: '/tokens/hnt.png',
  W: '/tokens/w.png',
  KMNO: '/tokens/kmno.png',
  RAY: '/tokens/ray.jpg',
  TNSR: '/tokens/tnsr.png',
  PEPE: '/tokens/pepe.jpg',
  POPCAT: '/tokens/popcat.jpg',
  PENGU: '/tokens/pengu.png',
  TRUMP: '/tokens/trump.png',
  MOODENG: '/tokens/moodeng.jpg',
  PNUT: '/tokens/pnut.png',
  GOAT: '/tokens/goat.jpg',
  AAVE: '/tokens/aave.png',
  UNI: '/tokens/uni.png',
  NEAR: '/tokens/near.jpg',
  ADA: '/tokens/ada.png',
  BCH: '/tokens/bch.png',
  ICP: '/tokens/icp.png',
  WLD: '/tokens/wld.jpg',
  ZEC: '/tokens/zec.png',
  ENA: '/tokens/ena.png',
  LDO: '/tokens/ldo.png',
  CRV: '/tokens/crv.png',
  PUMP: '/tokens/pump.jpg',
  STRK: '/tokens/strk.png',
  ZK: '/tokens/zk.png',
  ZRO: '/tokens/zro.jpg',
  PAXG: '/tokens/paxg.png',
  XMR: '/tokens/xmr.png',
  FARTCOIN: '/tokens/fartcoin.jpg',
  VIRTUAL: '/tokens/virtual.png',
  KAITO: '/tokens/kaito.webp',
  SHIB: '/tokens/shib.png',
  // Tokenized Stocks & ETFs (xStocks + matching Perps)
  NVDAX: '/tokens/nvdax.png',
  NVDA: '/tokens/nvdax.png',
  TSLAX: '/tokens/tslax.png',
  TSLA: '/tokens/tslax.png',
  AAPLX: '/tokens/aaplx.png',
  AAPL: '/tokens/aaplx.png',
  SPYX: '/tokens/spyx.png',
  SP500: '/tokens/spyx.png',
  QQQX: '/tokens/qqqx.png',
  QQQ: '/tokens/qqqx.png',
  GOOGLX: '/tokens/googlx.png',
  GOOGL: '/tokens/googlx.png',
  METAX: '/tokens/metax.png',
  META: '/tokens/metax.png',
  AMZNX: '/tokens/amznx.png',
  AMZN: '/tokens/amznx.png',
  MSFTX: '/tokens/msftx.png',
  MSFT: '/tokens/msftx.png',
  COINX: '/tokens/coinx.png',
  COIN: '/tokens/coinx.png',
  MSTRX: '/tokens/mstrx.png',
  MSTR: '/tokens/mstrx.png',
  HOODX: '/tokens/hoodx.png',
  HOOD: '/tokens/hoodx.png',
  PLTRX: '/tokens/pltrx.png',
  PLTR: '/tokens/pltrx.png',
  CRCLX: '/tokens/crclx.png',
  CRCL: '/tokens/crclx.png',
  GLDX: '/tokens/gldx.png',
  MU: '/tokens/mu.png',
  SPCX: '/tokens/spcx.webp',
  URNM: '/tokens/urnm.png',
  // Commodities & Forex Perps
  XAU: '/tokens/xau.png',
  XAG: '/tokens/xag.webp',
  CL: '/tokens/cl.png',
  NATGAS: '/tokens/natgas.png',
  COPPER: '/tokens/copper.webp',
  PLATINUM: '/tokens/platinum.png',
  EURUSD: '/tokens/eurusd.png',
  USDJPY: '/tokens/usdjpy.png'
};

export const BITMAE_LOGO_PATHS = [
  'M 44.89 6.18 C 46.86 6.06, 51.58 5.92, 53.88 6.01 C 56.18 6.10, 56.84 6.32, 58.69 6.75 C 60.54 7.18, 63.19 7.97, 64.97 8.60 C 66.76 9.23, 67.81 9.69, 69.41 10.52 C 71.01 11.35, 72.43 11.93, 74.59 13.57 C 76.75 15.22, 80.06 17.86, 82.35 20.39 C 84.64 22.91, 86.70 25.81, 88.34 28.74 C 89.97 31.67, 91.26 35.09, 92.15 37.98 C 93.03 40.88, 93.40 43.47, 93.65 46.12 C 93.90 48.77, 93.74 52.34, 93.65 53.88 C 93.57 55.42, 93.23 55.11, 93.15 55.36 C 92.84 54.68, 92.06 52.53, 91.34 51.29 C 90.61 50.06, 89.91 49.16, 88.79 47.97 C 87.66 46.78, 86.38 45.46, 84.57 44.15 C 82.76 42.83, 81.12 41.57, 77.92 40.09 C 74.71 38.62, 70.89 36.79, 65.34 35.29 C 59.80 33.78, 48.83 32.08, 44.64 31.06 C 40.45 30.04, 41.56 29.96, 40.20 29.17 C 38.85 28.38, 37.44 27.25, 36.50 26.32 C 35.57 25.39, 35.08 24.45, 34.61 23.56 C 34.15 22.67, 33.93 21.96, 33.72 20.97 C 33.51 19.99, 33.29 18.76, 33.36 17.65 C 33.43 16.54, 33.60 15.49, 34.11 14.32 C 34.63 13.15, 35.68 11.58, 36.45 10.62 C 37.22 9.66, 37.79 9.22, 38.72 8.57 C 39.66 7.93, 41.02 7.17, 42.05 6.77 C 43.08 6.38, 42.91 6.31, 44.89 6.18 Z',
  'M 11.97 27.26 C 11.97 28.12, 11.80 31.20, 11.98 32.44 C 12.17 33.67, 12.51 33.90, 13.08 34.66 C 13.66 35.42, 14.24 36.18, 15.43 37.00 C 16.62 37.82, 18.14 38.77, 20.24 39.57 C 22.33 40.37, 25.72 41.25, 28.00 41.81 C 30.28 42.37, 27.75 42.05, 33.92 42.92 C 40.08 43.79, 58.44 45.97, 64.97 47.03 C 71.51 48.09, 70.83 48.40, 73.11 49.27 C 75.39 50.15, 77.35 51.46, 78.66 52.29 C 79.97 53.12, 80.20 53.43, 80.97 54.25 C 81.74 55.07, 82.67 56.29, 83.29 57.21 C 83.91 58.13, 84.27 58.75, 84.70 59.80 C 85.13 60.85, 85.61 61.71, 85.87 63.50 C 86.12 65.28, 86.29 68.61, 86.23 70.52 C 86.17 72.43, 85.76 73.91, 85.50 74.96 C 85.24 76.01, 84.95 76.37, 84.67 76.81 C 84.39 77.25, 83.97 77.47, 83.83 77.60 C 83.80 77.53, 83.86 78.73, 83.63 77.18 C 83.41 75.63, 83.10 70.71, 82.47 68.30 C 81.85 65.90, 81.14 64.50, 79.88 62.76 C 78.63 61.01, 76.64 59.07, 74.96 57.82 C 73.27 56.57, 71.51 55.87, 69.78 55.25 C 68.06 54.64, 67.07 54.31, 64.61 54.12 C 62.14 53.93, 59.24 53.52, 54.99 54.12 C 50.74 54.72, 43.53 56.93, 39.09 57.73 C 34.66 58.53, 31.57 58.83, 28.37 58.90 C 25.17 58.97, 22.39 58.71, 19.87 58.14 C 17.34 57.57, 15.01 56.55, 13.21 55.47 C 11.41 54.39, 10.04 52.85, 9.04 51.66 C 8.04 50.47, 7.63 49.45, 7.18 48.34 C 6.73 47.23, 6.48 46.18, 6.35 45.01 C 6.21 43.84, 6.22 42.48, 6.35 41.31 C 6.48 40.14, 6.61 39.59, 7.13 37.98 C 7.64 36.38, 8.65 33.48, 9.45 31.70 C 10.26 29.91, 11.55 28.00, 11.97 27.26 Z',
  'M 6.78 60.54 C 7.28 61.40, 8.60 64.17, 9.77 65.71 C 10.94 67.25, 12.56 68.78, 13.81 69.78 C 15.07 70.79, 16.02 71.22, 17.28 71.74 C 18.53 72.25, 19.06 72.75, 21.34 72.87 C 23.62 73.00, 26.46 73.41, 30.96 72.50 C 35.46 71.58, 44.02 68.54, 48.34 67.38 C 52.65 66.22, 54.01 65.90, 56.84 65.53 C 59.68 65.15, 63.31 65.07, 65.34 65.13 C 67.38 65.20, 67.93 65.54, 69.04 65.91 C 70.15 66.29, 70.88 66.42, 72.00 67.38 C 73.12 68.33, 74.85 70.24, 75.74 71.63 C 76.63 73.02, 77.14 74.22, 77.35 75.70 C 77.55 77.18, 77.33 79.09, 76.96 80.50 C 76.59 81.92, 76.01 82.95, 75.12 84.20 C 74.23 85.46, 72.58 87.15, 71.63 88.03 C 70.68 88.91, 70.89 88.79, 69.41 89.48 C 67.93 90.17, 65.47 91.40, 62.76 92.16 C 60.04 92.92, 56.04 93.72, 53.14 94.03 C 50.25 94.33, 47.97 94.23, 45.38 93.98 C 42.79 93.73, 39.77 93.06, 37.61 92.51 C 35.46 91.96, 34.29 91.48, 32.44 90.66 C 30.59 89.84, 28.43 88.79, 26.52 87.61 C 24.61 86.43, 22.55 84.89, 20.97 83.59 C 19.40 82.28, 18.74 81.82, 17.06 79.76 C 15.38 77.71, 12.41 73.73, 10.89 71.26 C 9.38 68.80, 8.66 66.76, 7.97 64.97 C 7.29 63.19, 6.98 61.28, 6.78 60.54 Z'
];

export const BitmaeMark = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 100 100" fill="none" className={className} aria-hidden="true">
    {BITMAE_LOGO_PATHS.map((d, idx) => (
      <path key={idx} d={d} fill="currentColor" />
    ))}
  </svg>
);

export const CoinIcon = ({ symbol, size = 'w-6 h-6', logoUrl = '' }) => {
  const key = String(symbol || 'SOL').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const src = TOKEN_ICONS[key] || logoUrl || null;
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  if (src && !imgError) {
    return (
      <img
        src={src}
        alt={symbol || key}
        loading="lazy"
        decoding="async"
        onError={() => setImgError(true)}
        className={`${size} rounded-full object-cover shrink-0 bg-white/[0.04]`}
      />
    );
  }

  const label = key.slice(0, 3) || 'SOL';
  return (
    <span
      className={`${size} rounded-full bg-white/[0.06] text-zinc-200 font-bold text-[10px] inline-flex items-center justify-center shrink-0 tracking-tighter`}
      aria-hidden="true"
    >
      {label}
    </span>
  );
};
