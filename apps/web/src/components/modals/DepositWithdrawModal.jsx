import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useKatz } from '../../context/KatzContext';
import { formatUsd } from '../../lib/format';
import { X } from 'lucide-react';
import { CoinIcon } from '../ui/KatzMark';

export const DepositWithdrawModal = ({ isOpen, onClose, initialTab = 'deposit' }) => {
  const {
    collateral,
    collateralValuation,
    prices,
    depositCollateral,
    withdrawCollateral,
    sessionKey,
    isMainnetJupiter,
    refreshMainnetState
  } = useKatz();
  const [tab, setTab] = useState(initialTab);
  const [asset, setAsset] = useState('USDC');
  const [amount, setAmount] = useState('1000');

  if (!isOpen || typeof document === 'undefined') return null;

  const solPx = Number(prices['SOL-PERP']?.price || 0);
  const jitoPx = solPx * 1.08;
  const weights = { USDC: '100%', SOL: '85%', jitoSOL: '80%' };

  const submit = async (e) => {
    e.preventDefault();
    const ok = tab === 'deposit' ? await depositCollateral(asset, amount) : await withdrawCollateral(asset, amount);
    if (ok) onClose();
  };

  if (isMainnetJupiter) {
    return createPortal(
      <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md katz-panel rounded-2xl p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-extrabold text-white">Connected Mainnet Wallet</span>
            <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-zinc-400">
            In Mainnet · Live mode, trades settle atomically from your connected wallet — no prior collateral deposit is required.
          </p>

          <div className="space-y-2 tabular-nums">
            {[
              { sym: 'USDC', amt: collateral.usdc, usd: collateral.usdc },
              { sym: 'SOL', amt: collateral.sol, usd: collateral.sol * solPx },
              { sym: 'jitoSOL', amt: collateral.jitosol, usd: collateral.jitosol * jitoPx }
            ].map((row) => (
              <div key={row.sym} className="katz-surface rounded-xl p-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CoinIcon symbol={row.sym} size="w-5 h-5" />
                  <span className="font-bold text-white">{row.sym}</span>
                </div>
                <div className="text-right">
                  <div className="font-bold text-zinc-100">{row.amt.toFixed(4)} {row.sym}</div>
                  <div className="text-[11px] text-zinc-400">{solPx > 0 || row.sym === 'USDC' ? formatUsd(row.usd) : '—'}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="katz-surface rounded-xl p-3 flex justify-between text-[11px] text-zinc-400 tabular-nums">
            <span>Total Wallet Equity</span>
            <span className="text-zinc-100 font-bold">{formatUsd(collateralValuation.rawUsd)}</span>
          </div>

          <button
            type="button"
            onClick={() => refreshMainnetState()}
            className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer"
          >
            Refresh Mainnet Balances
          </button>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md katz-panel rounded-2xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <span className="text-sm font-extrabold text-white">Multi-Collateral Margin</span>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 p-1 rounded-xl bg-[#0e1017]">
          {['deposit', 'withdraw'].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`py-1.5 rounded-lg font-bold capitalize cursor-pointer ${
                tab === t ? 'bg-white/[0.1] text-white' : 'text-zinc-500'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {['USDC', 'SOL', 'jitoSOL'].map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => setAsset(sym)}
              className={`py-2 px-2 rounded-xl font-bold cursor-pointer ${
                asset === sym ? 'bg-zinc-100 text-zinc-950' : 'katz-surface text-zinc-300'
              }`}
            >
              <div className="flex items-center justify-center gap-1.5">
                <CoinIcon symbol={sym} size="w-4 h-4" />
                <span>{sym}</span>
              </div>
              <div className={`text-[10px] ${asset === sym ? 'text-zinc-600' : 'text-zinc-500'}`}>
                Weight {weights[sym]}
              </div>
            </button>
          ))}
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-zinc-400 tabular-nums">
            <span>Amount ({asset})</span>
            <span>
              Available:{' '}
              {(asset === 'USDC' ? collateral.usdc : asset === 'SOL' ? collateral.sol : collateral.jitosol).toFixed(2)} {asset}
            </span>
          </div>
          <input
            type="number"
            step="any"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full katz-input px-3 py-2.5 rounded-xl text-white font-bold text-sm tabular-nums"
          />
        </div>

        <div className="katz-surface rounded-xl p-3 space-y-1 text-[11px] text-zinc-400 tabular-nums">
          <div className="flex justify-between">
            <span>Total Weighted Buying Power</span>
            <span className="text-zinc-100 font-bold">{formatUsd(collateralValuation.weightedUsd)}</span>
          </div>
          <div className="flex justify-between">
            <span>SOL / jitoSOL Mark Valuation</span>
            <span className="text-zinc-300">
              {solPx > 0 ? `$${solPx.toFixed(2)} / $${jitoPx.toFixed(2)}` : '—'}
            </span>
          </div>
          {tab === 'withdraw' && sessionKey.active && (
            <div className="text-zinc-300 pt-1">
              Note: Withdrawals bypass SessionKeys and require root owner signature.
            </div>
          )}
        </div>

        <button
          type="submit"
          className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold cursor-pointer"
        >
          {tab === 'deposit' ? `Deposit / Mint Devnet ${asset}` : `Withdraw ${asset} (Root Owner)`}
        </button>
      </form>
    </div>,
    document.body
  );
};
