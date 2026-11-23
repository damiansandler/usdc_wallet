'use client';

import { useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';

/**
 * Piezas visuales de antes del rediseño que todavía usan Add funds y Withdraw (spec 006, T7 y T8).
 * Se borran cuando esas pantallas pasan a la dirección B.
 */

const EXPLORER = 'https://amoy.polygonscan.com';

/** Pantalla completa de "Processing" para esperas del servidor. */
export function ProcessingOverlay({ detail }: { detail: string }) {
  return (
    <div role="status" aria-live="polite" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-5 bg-slate-50/95 backdrop-blur-sm">
      <div className="relative w-16 h-16">
        <div className="absolute inset-0 rounded-full border-4 border-slate-200" />
        <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-slate-900 animate-spin" />
      </div>
      <div className="text-center">
        <p className="text-lg font-bold text-slate-900">Processing…</p>
        <p className="mt-1 text-xs font-medium text-slate-500">{detail}</p>
      </div>
    </div>
  );
}

/** Descarga un comprobante PDF generado por el servidor. */
export function DownloadReceiptButton({ url: path, filename }: { url: string; filename: string }) {
  const { getAccessToken } = usePrivy();
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');

  async function download() {
    setState('loading');
    try {
      const token = await getAccessToken();
      const res = await fetch(path, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState('idle');
    } catch {
      setState('error');
    }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={download}
        disabled={state === 'loading'}
        className="w-full py-3.5 rounded-2xl bg-white hover:bg-slate-50 border-2 border-slate-200 text-sm font-bold text-slate-900 inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
      >
        {state === 'loading' ? (
          <Spinner />
        ) : (
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14" />
          </svg>
        )}
        {state === 'loading' ? 'Preparing PDF…' : 'Download receipt'}
      </button>
      {state === 'error' && <p className="text-[11px] text-rose-600">Could not download the receipt. Try again.</p>}
    </div>
  );
}

/** Ícono grande del estado: check animado, error o trabajando. */
export function StatusBadge({ state }: { state: 'done' | 'failed' | 'working' }) {
  if (state === 'done') {
    return (
      <div className="relative w-20 h-20">
        <span className="absolute inset-0 rounded-full bg-emerald-400/30 animate-[ring-out_1.4s_ease-out_1]" />
        <div className="relative w-20 h-20 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 shadow-[0_12px_30px_-8px_rgba(16,185,129,0.6)] flex items-center justify-center animate-[pop-in_0.45s_cubic-bezier(0.34,1.56,0.64,1)]">
          <svg viewBox="0 0 24 24" className="w-10 h-10 text-white" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" className="check-draw" />
          </svg>
        </div>
      </div>
    );
  }
  if (state === 'failed') {
    return (
      <div className="w-20 h-20 rounded-full bg-gradient-to-br from-rose-400 to-rose-600 shadow-[0_12px_30px_-8px_rgba(244,63,94,0.55)] flex items-center justify-center animate-[pop-in_0.45s_cubic-bezier(0.34,1.56,0.64,1)]">
        <svg viewBox="0 0 24 24" className="w-9 h-9 text-white" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" aria-hidden>
          <path d="M12 7v6M12 17h.01" />
        </svg>
      </div>
    );
  }
  return (
    <div className="relative w-20 h-20">
      <div className="absolute inset-0 rounded-full border-[3px] border-slate-100" />
      <div className="absolute inset-0 rounded-full border-[3px] border-transparent border-t-blue-500 border-r-emerald-400 animate-spin [animation-duration:1.1s]" />
      <div className="absolute inset-[10px] rounded-full bg-slate-900 flex items-center justify-center shadow-lg">
        <svg viewBox="0 0 24 24" className="w-7 h-7 text-white" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M7 17L17 7M17 7H8M17 7v9" />
        </svg>
      </div>
    </div>
  );
}

export function ReceiptRow({ label, value, strong, mono, valueClass }: { label: string; value: string; strong?: boolean; mono?: boolean; valueClass?: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <span className="text-xs text-slate-500">{label}</span>
      <span
        className={`text-right text-xs truncate ${strong ? 'text-sm font-extrabold' : 'font-semibold'} ${valueClass ?? (strong ? 'text-slate-900' : 'text-slate-800')} ${mono ? 'font-mono' : ''}`}
      >
        {value}
      </span>
    </div>
  );
}

export function TxRow({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <span className="text-xs text-slate-500">Transaction</span>
      <span className="flex items-center gap-2">
        <a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noopener noreferrer" className="text-xs font-mono font-semibold text-slate-800 hover:text-usdc">
          {hash.slice(0, 8)}…{hash.slice(-6)} ↗
        </a>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(hash);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </span>
    </div>
  );
}

export const inputCls =
  'w-full min-w-0 rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-usdc focus:ring-3 focus:ring-usdc/15';
export const iconBtnCls =
  'w-9 h-9 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-slate-900 disabled:opacity-40 inline-flex items-center justify-center text-base';
export const smallBtnCls =
  'shrink-0 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-bold text-slate-800 disabled:opacity-40 inline-flex items-center';

export function PrimaryButton({ onClick, disabled, children }: { onClick: () => void; disabled: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full py-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-base font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg disabled:bg-slate-300 disabled:shadow-none disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
