import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useBitmae } from '../../context/BitmaeContext';
import { truncatePubkey } from '../../lib/format';
import { X, Fingerprint, KeyRound, Zap } from 'lucide-react';

export const SessionKeyModal = ({ isOpen, onClose }) => {
  const {
    registerSessionKey,
    sessionKey,
    revokeSessionKey,
    isMainnetDrift,
    driftAccount,
    mainnetDelegate,
    enableMainnetDelegate,
    revokeMainnetDelegate,
    wallet,
    setIsConnectModalOpen,
    openDepositModal
  } = useBitmae();
  const [maxNotional, setMaxNotional] = useState(String(sessionKey.maxNotionalUsd || 2500));
  const [maxCumulative, setMaxCumulative] = useState(
    String(sessionKey.maxCumulativeNotionalUsd || (sessionKey.maxNotionalUsd || 2500) * 10)
  );
  const [maxLev, setMaxLev] = useState(String(sessionKey.maxLeverage || 25));
  const [usePasskey, setUsePasskey] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!isOpen || typeof document === 'undefined') return null;

  if (isMainnetDrift) {
    const handleEnable = async (e) => {
      e.preventDefault();
      if (!wallet.isConnected || wallet.type !== 'extension') {
        setIsConnectModalOpen(true);
        return;
      }
      setBusy(true);
      try {
        const ok = await enableMainnetDelegate();
        if (ok) onClose();
      } finally {
        setBusy(false);
      }
    };

    const handleRevoke = async () => {
      setBusy(true);
      try {
        const ok = await revokeMainnetDelegate();
        if (ok) onClose();
      } finally {
        setBusy(false);
      }
    };

    return createPortal(
      <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
        <form
          onSubmit={handleEnable}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md max-h-[90dvh] overflow-y-auto thin-scrollbar bitmae-panel rounded-t-2xl sm:rounded-2xl p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-extrabold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-emerald-400" />
              <span>Zero-Gas 1-Click Agent Key</span>
            </span>
            <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-zinc-400 leading-relaxed">
            Binds an ephemeral <strong className="text-zinc-200">trade-only Ed25519 agent key</strong> in your browser with one free signature.
            <strong className="text-zinc-200"> Agents can never withdraw or transfer your funds.</strong>
          </p>

          <div className="bitmae-surface rounded-xl p-3 space-y-1.5 tabular-nums">
            <div className="flex justify-between">
              <span className="text-zinc-500">Status</span>
              <span className={mainnetDelegate.active ? 'text-emerald-400 font-bold' : 'text-zinc-300 font-semibold'}>
                {mainnetDelegate.active ? 'Active (0 Popups)' : 'Not Authorized'}
              </span>
            </div>
            {mainnetDelegate.delegatePubkey && (
              <div className="flex justify-between">
                <span className="text-zinc-500">Agent Pubkey</span>
                <span className="text-zinc-200 font-semibold">{truncatePubkey(mainnetDelegate.delegatePubkey, 6, 6)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-zinc-500">SOL Gas Cost</span>
              <span className="text-emerald-400 font-semibold">0.000 SOL (Off-Chain Binding)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Withdrawal Access</span>
              <span className="text-zinc-300 font-semibold">Locked (Root Wallet Only)</span>
            </div>
          </div>

          {!driftAccount.userExists ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                openDepositModal('deposit');
              }}
              className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer"
            >
              Deposit $10+ USDC First
            </button>
          ) : (
            <div className="flex gap-2">
              {mainnetDelegate.active && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRevoke}
                  className="px-4 py-2.5 rounded-xl bitmae-surface text-rose-400 hover:text-rose-300 font-bold cursor-pointer disabled:opacity-50"
                >
                  Revoke Key
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
              >
                {busy
                  ? 'Sign Message in Wallet...'
                  : mainnetDelegate.active
                    ? 'Rotate 1-Click Agent Key'
                    : 'Enable 1-Click Trading (Free)'}
              </button>
            </div>
          )}
        </form>
      </div>,
      document.body
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const perOrder = Number(maxNotional || 2500);
      await registerSessionKey({
        maxNotionalUsd: perOrder,
        maxCumulativeNotionalUsd: Math.max(perOrder, Number(maxCumulative || perOrder * 10)),
        maxLeverage: Number(maxLev || 25),
        usePasskey
      });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bitmae-panel rounded-2xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <span className="text-sm font-extrabold text-white">Authorize 1-Click SessionKey PDA</span>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-zinc-400 leading-relaxed">
          Creates a Pinocchio zero-copy <code className="text-zinc-200">SessionKey</code> PDA (136B) scoped to order routing only.
          <strong className="text-zinc-200"> can_withdraw is hard-locked to 0 inside the Solana program.</strong>
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setUsePasskey(false)}
            className={`p-3 rounded-xl flex items-center gap-2 cursor-pointer text-left ${
              !usePasskey ? 'bg-zinc-100 text-zinc-950 font-bold' : 'bitmae-surface text-zinc-300'
            }`}
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            <div>
              <div className="text-xs">Ed25519 Wallet</div>
              <div className="text-[10px] opacity-75">Standard Solana auth</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setUsePasskey(true)}
            className={`p-3 rounded-xl flex items-center gap-2 cursor-pointer text-left ${
              usePasskey ? 'bg-zinc-100 text-zinc-950 font-bold' : 'bitmae-surface text-zinc-300'
            }`}
          >
            <Fingerprint className="w-4 h-4 shrink-0" />
            <div>
              <div className="text-xs">Secp256r1 Passkey</div>
              <div className="text-[10px] opacity-75">Native P-256 precompile</div>
            </div>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 tabular-nums">
          <div className="space-y-1">
            <label className="text-zinc-400">Per-Order Cap ($)</label>
            <input
              type="number"
              min="10"
              required
              value={maxNotional}
              onChange={(e) => setMaxNotional(e.target.value)}
              className="w-full bitmae-input px-3 py-2 rounded-xl text-white font-bold"
            />
          </div>
          <div className="space-y-1">
            <label className="text-zinc-400">Lifetime Cap ($)</label>
            <input
              type="number"
              min="10"
              required
              value={maxCumulative}
              onChange={(e) => setMaxCumulative(e.target.value)}
              className="w-full bitmae-input px-3 py-2 rounded-xl text-white font-bold"
            />
          </div>
          <div className="space-y-1">
            <label className="text-zinc-400">Max Leverage</label>
            <input
              type="number"
              min="1"
              max="50"
              required
              value={maxLev}
              onChange={(e) => setMaxLev(e.target.value)}
              className="w-full bitmae-input px-3 py-2 rounded-xl text-white font-bold"
            />
          </div>
        </div>

        <div className="flex gap-2">
          {sessionKey.active && (
            <button
              type="button"
              onClick={async () => {
                await revokeSessionKey();
                onClose();
              }}
              className="px-4 py-2.5 rounded-xl bitmae-surface text-rose-400 font-bold cursor-pointer"
            >
              Revoke
            </button>
          )}
          <button
            type="submit"
            disabled={busy}
            className="flex-1 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Authorizing...' : sessionKey.active ? 'Rotate SessionKey' : 'Authorize Trade Session'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
};
