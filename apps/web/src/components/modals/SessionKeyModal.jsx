import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useKatz } from '../../context/KatzContext';
import { X, Fingerprint, KeyRound } from 'lucide-react';

export const SessionKeyModal = ({ isOpen, onClose }) => {
  const { registerSessionKey, sessionKey, revokeSessionKey } = useKatz();
  const [maxNotional, setMaxNotional] = useState(String(sessionKey.maxNotionalUsd || 2500));
  const [maxCumulative, setMaxCumulative] = useState(
    String(sessionKey.maxCumulativeNotionalUsd || (sessionKey.maxNotionalUsd || 2500) * 10)
  );
  const [maxLev, setMaxLev] = useState(String(sessionKey.maxLeverage || 25));
  const [usePasskey, setUsePasskey] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!isOpen || typeof document === 'undefined') return null;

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
        className="w-full max-w-md katz-panel rounded-2xl p-5 space-y-4 text-xs"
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
              !usePasskey ? 'bg-zinc-100 text-zinc-950 font-bold' : 'katz-surface text-zinc-300'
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
              usePasskey ? 'bg-zinc-100 text-zinc-950 font-bold' : 'katz-surface text-zinc-300'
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
              className="w-full katz-input px-3 py-2 rounded-xl text-white font-bold"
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
              className="w-full katz-input px-3 py-2 rounded-xl text-white font-bold"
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
              className="w-full katz-input px-3 py-2 rounded-xl text-white font-bold"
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
              className="px-4 py-2.5 rounded-xl katz-surface text-rose-400 font-bold cursor-pointer"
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
