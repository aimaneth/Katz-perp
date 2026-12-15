import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { isDriftSupportedMarket, isLiveDeployedProgram } from '@bitmae/sdk';
import { useBitmae } from '../../context/BitmaeContext';
import { X } from 'lucide-react';

export const SettingsModal = ({ isOpen, onClose }) => {
  const {
    cluster,
    setCluster,
    clusterConfig,
    activeEngine,
    markets,
    mainnetVenue,
    setMainnetVenue,
    isMainnetDrift,
    isMainnetJupiter,
    rpcOverrides,
    setRpcOverrides,
    priorityTier,
    setPriorityTier,
    pushToast
  } = useBitmae();

  const crossCount = useMemo(
    () => (markets || []).filter((m) => isDriftSupportedMarket(m)).length,
    [markets]
  );
  const showDevnetSlabControls = cluster === 'devnet' || activeEngine === 'bitmae-slab';

  const [heliusKey, setHeliusKey] = useState(rpcOverrides.heliusApiKey || '');
  const [orbitRpc, setOrbitRpc] = useState(rpcOverrides.orbitflareRpcUrl || '');
  const [orbitWs, setOrbitWs] = useState(rpcOverrides.orbitflareWsUrl || '');
  const [erRpc, setErRpc] = useState(rpcOverrides.magicblockErRpcUrl || '');
  const [programId, setProgramId] = useState(rpcOverrides.bitmaeCoreProgramId || '');
  const [matcherProgramId, setMatcherProgramId] = useState(rpcOverrides.bitmaeMatcherProgramId || '');

  if (!isOpen || typeof document === 'undefined') return null;

  const isLive = isLiveDeployedProgram(programId.trim() || clusterConfig?.bitmaeCoreProgramId);

  const save = (e) => {
    e.preventDefault();
    setRpcOverrides((prev) => ({
      ...prev,
      heliusApiKey: heliusKey.trim(),
      orbitflareRpcUrl: orbitRpc.trim(),
      orbitflareWsUrl: orbitWs.trim(),
      magicblockErRpcUrl: erRpc.trim(),
      bitmaeCoreProgramId: programId.trim(),
      bitmaeMatcherProgramId: matcherProgramId.trim()
    }));
    pushToast('RPC & Cluster Settings Saved', `Active target: ${cluster}`, 'success');
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <span className="text-sm font-extrabold text-white">Solana Infrastructure &amp; Cluster</span>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Devnet <-> Mainnet Switch */}
        <div className="space-y-1.5">
          <label className="text-zinc-400 font-semibold">Target Cluster</label>
          <div className="grid grid-cols-2 gap-2">
            {[
              { id: 'mainnet-beta', label: 'Solana Mainnet' },
              { id: 'devnet', label: 'Solana Devnet' }
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCluster(c.id)}
                className={`py-2 rounded-xl font-bold cursor-pointer ${
                  cluster === c.id ? 'bg-zinc-100 text-zinc-950' : 'bitmae-surface text-zinc-400'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {cluster === 'mainnet-beta' && activeEngine !== 'bitmae-slab' && (
          <div className="space-y-1.5">
            <label className="text-zinc-400 font-semibold">Mainnet Execution Venue</label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'pacifica-perps', label: `Cross-Margin (${crossCount})` },
                { id: 'jupiter-perps', label: '100x Pool (SOL/BTC/ETH)' }
              ].map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setMainnetVenue(v.id)}
                  className={`py-2 px-2 rounded-xl font-bold cursor-pointer text-[11px] ${
                    mainnetVenue === v.id ? 'bg-zinc-100 text-zinc-950' : 'bitmae-surface text-zinc-400'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Helius Write Lane */}
        <div className="space-y-1">
          <label className="text-zinc-400">Helius API Key (Staked Write Lane + Priority Fee API)</label>
          <input
            type="text"
            value={heliusKey}
            onChange={(e) => setHeliusKey(e.target.value)}
            placeholder="Paste Helius Developer API key..."
            className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
          />
        </div>

        {/* OrbitFlare Read/Stream Lane */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="text-zinc-400">OrbitFlare RPC URL</label>
            <input
              type="text"
              value={orbitRpc}
              onChange={(e) => setOrbitRpc(e.target.value)}
              placeholder="https://...orbitflare.com"
              className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-zinc-400">OrbitFlare WS URL</label>
            <input
              type="text"
              value={orbitWs}
              onChange={(e) => setOrbitWs(e.target.value)}
              placeholder="wss://...orbitflare.com"
              className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
            />
          </div>
        </div>

        {/* Active Execution Status (+ Devnet/Slab Config when on Devnet) */}
        <div className="space-y-2">
          {showDevnetSlabControls && (
            <>
              <div className="space-y-1">
                <label className="text-zinc-400">MagicBlock ER RPC</label>
                <input
                  type="text"
                  value={erRpc}
                  onChange={(e) => setErRpc(e.target.value)}
                  placeholder="https://devnet-as.magicblock.app"
                  className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-zinc-400">Bitmae Core Program ID</label>
                  <input
                    type="text"
                    value={programId}
                    onChange={(e) => setProgramId(e.target.value)}
                    placeholder="Custom Bitmae Core Program ID (optional)"
                    className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-zinc-400">Bitmae Matcher Program ID</label>
                  <input
                    type="text"
                    value={matcherProgramId}
                    onChange={(e) => setMatcherProgramId(e.target.value)}
                    placeholder="Custom Bitmae Matcher Program ID (optional)"
                    className="w-full bitmae-input px-3 py-2 rounded-xl text-white"
                  />
                </div>
              </div>
            </>
          )}
          <div className="text-[11px] text-zinc-400 space-y-1">
            <div>
              Active Execution Engine:{' '}
              <strong className="text-zinc-200">
                {isMainnetDrift
                  ? `Cross-Margin Orderbook (${crossCount} Markets)`
                  : isMainnetJupiter
                    ? '100x Instant Pool (SOL / BTC / ETH)'
                    : activeEngine === 'bitmae-slab' && cluster === 'mainnet-beta'
                      ? 'Bitmae Pinocchio Slab (Mainnet Native)'
                      : 'Bitmae Pinocchio Slab (Devnet · Beta)'}
              </strong>
            </div>
            {showDevnetSlabControls && (
              <>
                <div>
                  Slab Program:{' '}
                  <strong className={isLive ? 'text-emerald-400' : 'text-zinc-200'}>
                    {isLive ? 'Live On-Chain Broadcast + Account Hydration' : 'Local Pinocchio Dry-Run (paste deployed IDs above for live txs)'}
                  </strong>
                </div>
                <div className="text-[10px] text-zinc-500">
                  Set <code className="text-zinc-300">VITE_MAINNET_ENGINE=bitmae-slab</code> in env to switch Mainnet to Bitmae&apos;s native Slab after LP funding.
                </div>
              </>
            )}
          </div>
        </div>

        {/* Priority Fee Tier */}
        <div className="space-y-1.5">
          <label className="text-zinc-400">Helius Priority Fee Tier</label>
          <div className="grid grid-cols-3 gap-1.5">
            {['Medium', 'High', 'VeryHigh'].map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setPriorityTier(tier)}
                className={`py-1.5 rounded-lg font-semibold cursor-pointer ${
                  priorityTier === tier ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400'
                }`}
              >
                {tier}
              </button>
            ))}
          </div>
        </div>

        <button
          type="submit"
          className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer"
        >
          Apply Infrastructure Config
        </button>
      </form>
    </div>,
    document.body
  );
};
