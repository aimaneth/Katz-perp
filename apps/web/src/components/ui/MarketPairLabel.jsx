import React from 'react';
import { formatMarketDisplayPair } from '../../lib/format';

export const MarketPairLabel = ({
  market,
  pair,
  badgeClassName = '',
  className = ''
}) => {
  const { basePair, badge } = formatMarketDisplayPair(market || pair);
  return (
    <span className={`inline-flex items-center gap-1.5 min-w-0 ${className}`}>
      <span className="truncate">{basePair}</span>
      <span
        className={`px-1 py-0.5 rounded bg-white/[0.08] text-[9px] font-bold tracking-wide text-zinc-300 uppercase shrink-0 leading-none ${badgeClassName}`}
      >
        {badge}
      </span>
    </span>
  );
};
