'use client';

import { useState } from 'react';
import type { CardView, SecureDetails } from './types';

/** Logo de Mastercard (dos círculos). */
export function MastercardMark({ className = 'h-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 30" className={className} aria-label="Mastercard" role="img">
      <circle cx="17" cy="15" r="13" fill="#eb001b" />
      <circle cx="31" cy="15" r="13" fill="#f79e1b" fillOpacity=".9" />
    </svg>
  );
}

function CopyBtn({ show, copied, onCopy, what, value }: { show: boolean; copied: string | null; onCopy: (what: string, value: string) => Promise<void>; what: string; value: string }) {
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void onCopy(what, value);
      }}
      className="ml-2 rounded-md bg-white/20 hover:bg-white/30 px-1.5 py-0.5 text-[10px] font-semibold font-sans tracking-normal"
    >
      {copied === what ? 'Copied ✓' : 'Copy'}
    </button>
  );
}

/**
 * Dibujo de la tarjeta. Tapada (•••• 3768) salvo que reciba `details`; con datos, cada uno tiene su
 * botón Copy. Sin `card`, es el dibujo genérico (pantallas de alta).
 */
export function CardArt({
  card,
  details,
  size = 'lg',
  onClick,
}: {
  card?: CardView | null;
  details?: SecureDetails | null;
  size?: 'lg' | 'md' | 'sm';
  onClick?: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (what: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied(null), 1200);
    } catch {
      setCopied(null);
    }
  };
  const frozen = !!card?.frozen;
  const width = { lg: 'max-w-md', md: 'max-w-sm', sm: 'max-w-[220px]' }[size];
  const pan = details ? details.pan.replace(/(\d{4})(?=\d)/g, '$1 ') : `•••• •••• •••• ${card?.last4 ?? ''}`;
  const cp = { show: !!details, copied, onCopy: copy };

  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`relative w-full ${width} aspect-[1.586] rounded-3xl p-5 sm:p-6 text-left text-white shadow-xl overflow-hidden bg-gradient-to-br from-[#4f9be8] via-[#2775ca] to-[#16325c] ${
        frozen ? 'grayscale-[.7] opacity-80' : ''
      } ${onClick ? 'cursor-pointer transition-transform hover:-translate-y-0.5' : ''}`}
    >
      <svg className="pointer-events-none absolute inset-0 w-full h-full opacity-[.12]" viewBox="0 0 200 126" aria-hidden>
        <g fill="none" stroke="white" strokeWidth=".6">
          {Array.from({ length: 9 }, (_, i) => (
            <circle key={i} cx={150 + i * 2} cy={10 - i} r={18 + i * 9} />
          ))}
        </g>
      </svg>
      <div className="relative flex items-start justify-between">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center font-bold">$</span>
          <span className="text-sm font-semibold">USDC Wallet</span>
        </div>
        <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold">{frozen ? 'FROZEN' : 'TEST'}</span>
      </div>
      <div className="relative mt-3 sm:mt-4 w-10 h-7 rounded-md bg-gradient-to-br from-slate-200 to-slate-400 border border-white/40" aria-hidden />
      {card ? (
        <>
          <div className={`relative mt-3 sm:mt-4 flex items-center font-mono tracking-widest ${size === 'sm' ? 'text-xs' : 'text-base sm:text-lg'}`}>
            {pan}
            <CopyBtn {...cp} what="pan" value={details?.pan ?? ''} />
          </div>
          <div className="relative mt-2 flex items-end justify-between gap-2">
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono">
              <span className="flex items-center">
                EXP {details ? details.expiry : '••/••'}
                <CopyBtn {...cp} what="exp" value={details?.expiry ?? ''} />
              </span>
              <span className="flex items-center">
                CVV {details ? details.cvv : '•••'}
                <CopyBtn {...cp} what="cvv" value={details?.cvv ?? ''} />
              </span>
            </div>
            <MastercardMark className={size === 'sm' ? 'h-5' : 'h-8'} />
          </div>
          {details?.name && (
            <p className="relative mt-1 flex items-center text-[11px] font-semibold tracking-wide">
              {details.name}
              <CopyBtn {...cp} what="name" value={details.name} />
            </p>
          )}
        </>
      ) : (
        <div className="absolute right-6 bottom-6">
          <MastercardMark />
        </div>
      )}
    </Tag>
  );
}
