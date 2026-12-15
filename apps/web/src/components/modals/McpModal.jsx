import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useBitmae } from '../../context/BitmaeContext';
import { X, Copy, Check } from 'lucide-react';
import { formatPairText } from '../../lib/format';

export const McpModal = ({ isOpen, onClose }) => {
  const { wallet, sessionKey, activeMarket, cluster, pushToast } = useBitmae();
  const [copied, setCopied] = useState('');

  if (!isOpen || typeof document === 'undefined') return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        'bitmaes': {
          url: `${origin}/api/mcp`,
          headers: {
            'X-Bitmae-Cluster': cluster,
            'X-Bitmae-Wallet': wallet.address || 'YOUR_SOLANA_PUBKEY',
            'X-Bitmae-Session-Key': sessionKey.delegatePubkey || 'YOUR_TRADE_ONLY_SESSION_KEY',
            'X-Bitmae-Max-Notional': String(sessionKey.maxNotionalUsd || 500),
            'X-Bitmae-Max-Leverage': String(sessionKey.maxLeverage || 10)
          }
        }
      }
    },
    null,
    2
  );

  const actionUrl = `${origin}/api/actions/trade?market=${encodeURIComponent(activeMarket?.id || 'SOL-PERP')}&side=LONG&sizeUsd=100&leverage=10`;
  const blinkUrl = `https://dial.to/?action=solana-action:${encodeURIComponent(actionUrl)}`;

  const copyText = async (label, txt) => {
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(label);
      pushToast(`Copied ${label}`, '', 'success');
      setTimeout(() => setCopied(''), 2000);
    } catch {}
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg bitmae-panel rounded-2xl p-5 space-y-4 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-extrabold text-white">Bitmae AI Agent MCP &amp; Solana Blinks</h2>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {cluster === 'mainnet-beta'
                ? 'Zero withdrawal paths · Trade-only agent guardrails'
                : 'Zero withdrawal paths · Enforced by on-chain SessionKey PDA'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-zinc-300">Streamable HTTP MCP Config (Claude / Cursor / Antigravity)</span>
            <button
              type="button"
              onClick={() => copyText('MCP Config', mcpConfig)}
              className="flex items-center gap-1 text-zinc-300 hover:text-white cursor-pointer"
            >
              {copied === 'MCP Config' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copy</span>
            </button>
          </div>
          <pre className="bitmae-input rounded-xl p-3 text-[11px] text-zinc-200 overflow-x-auto thin-scrollbar leading-relaxed">
            {mcpConfig}
          </pre>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-zinc-300">Solana Action / Blink URL ({formatPairText(activeMarket)})</span>
            <button
              type="button"
              onClick={() => copyText('Blink URL', blinkUrl)}
              className="flex items-center gap-1 text-zinc-300 hover:text-white cursor-pointer"
            >
              {copied === 'Blink URL' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copy Blink</span>
            </button>
          </div>
          <div className="bitmae-input rounded-xl p-2.5 text-[11px] text-zinc-300 break-all">
            {actionUrl}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
