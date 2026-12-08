import React, { useState, useEffect } from 'react';

const TOKEN_ICONS = {
  SOL: '/tokens/sol.png',
  WSOL: '/tokens/sol.png',
  BTC: '/tokens/btc.png',
  ETH: '/tokens/eth.png',
  JUP: '/tokens/jup.png',
  JTO: '/tokens/jto.png',
  WIF: '/tokens/wif.png',
  BONK: '/tokens/bonk.png',
  HYPE: '/tokens/hype.png',
  USDC: '/tokens/usdc.png',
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
  VIRTUAL: '/tokens/virtual.png'
};

export const KatzMark = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
    <path
      d="M7 6v20h3.6v-8l8.8 8h4.8L14 15.8 23.6 6h-4.7l-8.3 8.2V6H7Z"
      fill="currentColor"
    />
  </svg>
);

export const CoinIcon = ({ symbol, size = 'w-6 h-6' }) => {
  const key = String(symbol || 'SOL').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const src = TOKEN_ICONS[key] || null;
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
