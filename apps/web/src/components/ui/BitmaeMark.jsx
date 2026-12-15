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

export const BitmaeMark = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M 8 5 H 17.5 A 5.25 5.25 0 0 1 17.5 15.5 H 18.25 A 5.75 5.75 0 0 1 18.25 27 H 8 Z M 12.25 8.75 V 13.5 H 17 A 2.375 2.375 0 0 0 17 8.75 Z M 12.25 17.5 V 23.25 H 17.75 A 2.875 2.875 0 0 0 17.75 17.5 Z"
      fill="currentColor"
    />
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
