import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBitmae } from '../../context/BitmaeContext';
import { discoverSolanaWallets, subscribeSolanaWallets } from '../../lib/walletStandard';
import { ChevronDown, ExternalLink, KeyRound, X } from 'lucide-react';
import { BitmaeMark } from '../ui/BitmaeMark';

function WalletProviderLogo({ wallet }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [wallet?.icon]);

  return (
    <div className="w-9 h-9 rounded-xl bg-white/[0.06] p-1.5 flex items-center justify-center shrink-0 overflow-hidden">
      {wallet?.icon && !failed ? (
        <img
          src={wallet.icon}
          alt={wallet.name}
          onError={() => setFailed(true)}
          className="w-full h-full object-contain rounded-lg"
        />
      ) : (
        <span className="text-[11px] font-extrabold text-zinc-200">
          {String(wallet?.name || 'W').slice(0, 2).toUpperCase()}
        </span>
      )}
    </div>
  );
}

export const ConnectModal = ({ isOpen, onClose }) => {
  const { connectWallet, clusterConfig, isMainnetLive } = useBitmae();
  const [wallets, setWallets] = useState(() => discoverSolanaWallets());
  const [showMoreWallets, setShowMoreWallets] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setShowMoreWallets(false);
      return undefined;
    }
    const refresh = () => setWallets(discoverSolanaWallets());
    refresh();
    const unsub = subscribeSolanaWallets(refresh);
    const timer = setTimeout(refresh, 250);
    return () => {
      unsub();
      clearTimeout(timer);
    };
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  const detected = wallets.filter((w) => w.installed);
  const uninstalled = wallets.filter((w) => !w.installed);
  const primaryUninstalled = detected.length > 0 ? [] : uninstalled.slice(0, 3);
  const hiddenWallets = detected.length > 0 ? uninstalled : uninstalled.slice(3);

  const renderWalletButton = (w, isDetected = false) => (
    <button
      key={w.id}
      type="button"
      onClick={() => handleWalletClick(w)}
      className="w-full px-3 py-2.5 rounded-xl bitmae-card-interactive flex items-center justify-between gap-2.5 cursor-pointer text-left"
    >
      <div className="flex items-center gap-3 min-w-0">
        <WalletProviderLogo wallet={w} />
        <div className="min-w-0">
          <div className={`font-bold truncate ${isDetected ? 'text-white' : 'text-zinc-200'}`}>{w.name}</div>
          <div className="text-[10px] text-zinc-500 truncate">
            {isDetected && w.standardWallet ? 'Wallet Standard' : w.note}
          </div>
        </div>
      </div>
      {isDetected ? (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 text-[10px] font-bold text-emerald-400 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          Detected
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-zinc-400 shrink-0">
          <span>Install</span>
          <ExternalLink className="w-3 h-3" />
        </span>
      )}
    </button>
  );

  const handleWalletClick = (w) => {
    if (w.installed || !w.installUrl) {
      connectWallet(w.id);
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(w.installUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm bitmae-panel rounded-2xl p-5 space-y-4 text-xs max-h-[88dvh] overflow-y-auto thin-scrollbar"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative flex flex-col items-center text-center pt-1">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wallet modal"
            className="absolute top-0 right-0 text-zinc-400 hover:text-white cursor-pointer p-1"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="inline-flex items-center gap-2 mb-3">
            <BitmaeMark className="w-7 h-7 text-zinc-100 shrink-0" />
            <span className="font-extrabold text-lg tracking-tight text-white">Bitmae</span>
          </div>
          <h2 className="text-sm font-extrabold text-white">Connect Solana Wallet</h2>
          <p className="text-[11px] text-zinc-500 mt-0.5">{clusterConfig.label} · Wallet Standard</p>
        </div>

        <div className="space-y-3">
          {detected.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 px-0.5">
                Detected ({detected.length})
              </div>
              <div className="space-y-1.5">
                {detected.map((w) => renderWalletButton(w, true))}
              </div>
            </div>
          )}

          {primaryUninstalled.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 px-0.5">
                Select a Solana Wallet
              </div>
              <div className="space-y-1.5">
                {primaryUninstalled.map((w) => renderWalletButton(w, false))}
              </div>
            </div>
          )}

          {hiddenWallets.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                aria-expanded={showMoreWallets}
                onClick={() => setShowMoreWallets((v) => !v)}
                className="w-full px-3 py-2 rounded-xl bitmae-surface flex items-center justify-between text-[11px] font-semibold text-zinc-300 hover:text-white cursor-pointer transition-colors"
              >
                <span>More Solana Wallets ({hiddenWallets.length})</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-150 ${
                    showMoreWallets ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {showMoreWallets && (
                <div className="space-y-1.5">
                  {hiddenWallets.map((w) => renderWalletButton(w, false))}
                </div>
              )}
            </div>
          )}

          {isMainnetLive ? (
            <div className="bitmae-surface rounded-xl p-3 text-[11px] text-zinc-400 mt-1">
              <p className="leading-relaxed">
                Non-custodial Wallet Standard support for Solflare, Phantom, Backpack, Coinbase Wallet, Trust Wallet, OKX Wallet &amp; more.
              </p>
            </div>
          ) : (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => connectWallet('local-ed25519')}
                className="w-full px-3.5 py-3 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 flex items-center justify-between cursor-pointer text-left transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-4 h-4 shrink-0" />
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
