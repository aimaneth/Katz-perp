import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useKatz } from '../../context/KatzContext';
import { discoverSolanaWallets } from '../../lib/walletStandard';
import { X, KeyRound, Wallet } from 'lucide-react';

export const ConnectModal = ({ isOpen, onClose }) => {
  const { connectWallet, clusterConfig, isMainnetLive, switchClusterMode } = useKatz();
  const wallets = useMemo(() => discoverSolanaWallets(), [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm katz-panel rounded-2xl p-5 space-y-4 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-extrabold text-white">Connect Solana Wallet</h2>
            <p className="text-[11px] text-zinc-500 mt-0.5">{clusterConfig.label} · Wallet Standard</p>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          {wallets.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => connectWallet(w.id)}
              className="w-full px-3.5 py-3 rounded-xl katz-card-interactive flex items-center justify-between cursor-pointer text-left"
            >
              <div className="flex items-center gap-2.5">
                <Wallet className="w-4 h-4 text-zinc-300" />
                <div>
                  <div className="font-bold text-white">{w.name}</div>
                  <div className="text-[10px] text-zinc-500">{w.note}</div>
                </div>
              </div>
              <span className="text-[11px] font-semibold text-zinc-400">
                {w.installed ? 'Detected' : 'Extension'}
              </span>
            </button>
          ))}

          {isMainnetLive ? (
            <div className="katz-surface rounded-xl p-3 space-y-2 text-[11px] text-zinc-400 mt-1">
              <p className="leading-relaxed">
                Mainnet · Live requires Solflare, Phantom, or Backpack to sign real transactions.
              </p>
              <button
                type="button"
                onClick={() => {
                  switchClusterMode('devnet');
                  onClose();
                }}
                className="w-full py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 font-semibold cursor-pointer transition-colors"
              >
                Switch to Devnet · Beta
              </button>
            </div>
          ) : (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => connectWallet('local-ed25519')}
                className="w-full px-3.5 py-3 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 flex items-center justify-between cursor-pointer text-left transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-4 h-4" />
                  <div>
                    <div className="font-extrabold">Instant Devnet Keypair</div>
                    <div className="text-[10px] text-zinc-700">Generates local @solana/kit Ed25519 signer</div>
                  </div>
                </div>
                <span className="text-[11px] font-bold">1-Click →</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
