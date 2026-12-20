import React from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { Check, AlertTriangle, Info, X } from 'lucide-react';

export const ToastContainer = () => {
  const { toasts, dismissToast } = useBitmae();
  if (!toasts || toasts.length === 0) return null;

  return (
    <div className="fixed top-14 inset-x-3 sm:top-auto sm:left-auto sm:bottom-12 sm:right-4 z-[120] flex flex-col gap-2 sm:max-w-sm sm:w-full pointer-events-none">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto bitmae-panel rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs shadow-2xl"
        >
          <span className="mt-0.5 shrink-0">
            {toast.type === 'success' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : toast.type === 'error' ? (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
            ) : (
              <Info className="w-3.5 h-3.5 text-zinc-300" />
            )}
          </span>
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-zinc-100 leading-snug">{toast.title}</div>
            {toast.message && <div className="text-[11px] text-zinc-400 mt-0.5 break-words">{toast.message}</div>}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="text-zinc-500 hover:text-zinc-200 cursor-pointer shrink-0"
            aria-label="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
