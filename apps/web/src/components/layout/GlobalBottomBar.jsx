import React from 'react';
import { getSolscanAccountUrl, isLiveDeployedProgram } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { useViewportLayout } from '../../hooks/useMediaQuery';
import { truncatePubkey } from '../../lib/format';

export const GlobalBottomBar = () => {
  const { cluster, setCluster, clusterConfig, networkStats, markets, isMainnetLive, isMainnetDrift, isMainnetJupiter } = useBitmae();
  const isMainnetEngine = isMainnetDrift || isMainnetJupiter;
  const { isTabletOrUp } = useViewportLayout();

  if (!isTabletOrUp) return null;

  const isLiveWs = networkStats.wsStatus === 'connected' || networkStats.wsStatus === 'edge-rpc';

  return (
    <footer className="flex min-h-7 py-1 px-4 safe-px safe-pb bg-[#0b0d12] shadow-[0_-4px_16px_-4px_rgba(0,0,0,0.5)] items-center justify-between text-[11px] text-zinc-500 shrink-0 select-none z-30 tabular-nums">
      <div className="flex items-center gap-3 overflow-hidden">
        <div className="flex items-center gap-1.5 text-zinc-300 shrink-0">
          <span className={`w-1.5 h-1.5 rounded-full ${isLiveWs ? 'bg-emerald-400' : 'bg-zinc-400 animate-pulse'}`} />
          <span className="font-semibold">
            {clusterConfig.readProvider} · {networkStats.rttMs}ms
          </span>
        </div>

        <span className="text-zinc-700">·</span>

        <span className="shrink-0">
          Slot <strong className="text-zinc-300 font-semibold">{networkStats.slot.toLocaleString()}</strong>
        </span>

        <span className="text-zinc-700 hidden md:inline">·</span>

        <span className="hidden md:inline shrink-0">
          Write <strong className="text-zinc-300 font-semibold">{clusterConfig.writeProvider}</strong>
        </span>

        <span className="text-zinc-700 hidden lg:inline">·</span>

        <span className="hidden lg:inline shrink-0">
          Pyth <strong className="text-zinc-300 font-semibold">{networkStats.pythAgeMs}ms</strong>
        </span>

        <span className="text-zinc-700 hidden xl:inline">·</span>

        <span className="hidden xl:inline shrink-0">
          {isMainnetLive || isMainnetEngine ? (
            <>Engine <strong className="text-zinc-300 font-semibold">{isMainnetDrift ? 'Bitmae Cross-Margin' : 'Bitmae Mainnet'}</strong></>
          ) : (
            <>Slabs <strong className="text-zinc-300 font-semibold">{markets.length}</strong></>
          )}
        </span>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {!isMainnetLive && !isMainnetEngine && isLiveDeployedProgram(clusterConfig.bitmaeCoreProgramId) ? (
          <a
            href={getSolscanAccountUrl(clusterConfig.bitmaeCoreProgramId, cluster)}
            target="_blank"
            rel="noreferrer"
            className="hidden sm:inline text-zinc-400 hover:text-white transition-colors"
            title="View Pinocchio Program on Solscan"
          >
            Program {truncatePubkey(clusterConfig.bitmaeCoreProgramId, 5, 4)}
          </a>
        ) : (
          <span className="hidden sm:inline text-zinc-500">
            {isMainnetLive || isMainnetEngine ? 'Mainnet Settlement' : 'Devnet Sandbox'}
          </span>
        )}

        <span className="text-zinc-700 hidden sm:inline">·</span>

        <button
          type="button"
          onClick={() => setCluster(cluster === 'devnet' ? 'mainnet-beta' : 'devnet')}
          className="flex items-center gap-1.5 font-semibold text-zinc-300 hover:text-white cursor-pointer transition-colors"
          title="Switch between Mainnet and Devnet"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${isMainnetLive ? 'bg-emerald-400' : 'bg-zinc-200'}`} />
          <span>{cluster === 'mainnet-beta' ? 'Mainnet' : 'Devnet · Beta'}</span>
        </button>
      </div>
    </footer>
  );
};
