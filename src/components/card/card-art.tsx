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
  const width = { lg: 'max-w-[380px]', md: 'max-w-[340px]', sm: 'max-w-[220px]' }[size];
  const pan = details ? details.pan.replace(/(\d{4})(?=\d)/g, '$1 ') : `•••• •••• •••• ${card?.last4 ?? ''}`;
  const cp = { show: !!details, copied, onCopy: copy };

  const Tag = onClick ? 'button' : 'div';
  const small = size === 'sm';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`relative w-full ${width} aspect-[1.586] ${small ? 'rounded-xl p-3' : 'rounded-2xl p-5'} flex flex-col justify-between text-left text-white shadow-xl overflow-hidden bg-gradient-to-br from-[#5ba3ec] via-[#2775ca] to-[#1b3d70] ${
        frozen ? 'grayscale-[.7] opacity-80' : ''
      } ${onClick ? 'cursor-pointer transition-transform hover:-translate-y-0.5' : ''}`}
    >
      <svg className="pointer-events-none absolute inset-0 w-full h-full opacity-[.12]" viewBox="0 0 200 126" preserveAspectRatio="xMaxYMin slice" aria-hidden>
        <g fill="none" stroke="white" strokeWidth=".6">
          {Array.from({ length: 9 }, (_, i) => (
            <circle key={i} cx={150 + i * 2} cy={10 - i} r={18 + i * 9} />
          ))}
        </g>
      </svg>

      {/* Arriba: marca y chip */}
      <div className="relative">
        <div className="flex items-start justify-between">
          <span className={`${small ? 'w-5 h-5 text-[10px]' : 'w-8 h-8 text-sm'} rounded-full bg-white/20 flex items-center justify-center font-bold`} aria-label="USDC Wallet">
            $
          </span>
          {!small && <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold">{frozen ? 'FROZEN' : 'TEST'}</span>}
        </div>
        <Chip className={small ? 'mt-1.5 w-6' : 'mt-3 w-11'} />
      </div>

      {/* Abajo: número, vencimiento, CVV y la red */}
      {card ? (
        <div className="relative space-y-1">
          {details?.name && (
            <p className="flex items-center text-[11px] font-semibold tracking-wide text-white/90">
              {details.name}
              <CopyBtn {...cp} what="name" value={details.name} />
            </p>
          )}
          <div className={`flex items-center font-mono tracking-widest text-white/90 ${small ? 'text-[9px]' : 'text-sm sm:text-base'}`}>
            {pan}
            <CopyBtn {...cp} what="pan" value={details?.pan ?? ''} />
          </div>
          <div className="flex items-end justify-between gap-2">
            {!small ? (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-white/80">
                <span className="flex items-center">
                  EXP {details ? details.expiry : '••/••'}
                  <CopyBtn {...cp} what="exp" value={details?.expiry ?? ''} />
                </span>
                <span className="flex items-center">
                  CVV {details ? details.cvv : '•••'}
                  <CopyBtn {...cp} what="cvv" value={details?.cvv ?? ''} />
                </span>
              </div>
            ) : (
              <span />
            )}
            <MastercardMark className={small ? 'h-4' : 'h-8'} />
          </div>
        </div>
      ) : (
        <div className="relative flex justify-end">
          <MastercardMark />
        </div>
      )}
    </Tag>
  );
}

/** Chip de contacto (dorado, con las pistas como en una tarjeta real). */
function Chip({ className = 'w-11' }: { className?: string }) {
  return (
    <svg viewBox="0 0 44 34" className={className} aria-hidden>
      <defs>
        <linearGradient id="chip-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6e7b0" />
          <stop offset=".45" stopColor="#d9b867" />
          <stop offset="1" stopColor="#a8823a" />
        </linearGradient>
      </defs>
      <rect x=".5" y=".5" width="43" height="33" rx="6" fill="url(#chip-gold)" stroke="#8a6a2a" strokeOpacity=".5" />
      <g fill="none" stroke="#7a5a22" strokeOpacity=".55" strokeWidth="1">
        <path d="M0 11.5h13M0 22.5h13M31 11.5h13M31 22.5h13" />
        <path d="M13 0v34M31 0v34" />
        <rect x="13" y="8" width="18" height="18" rx="4" />
        <path d="M22 0v8M22 26v8" />
      </g>
    </svg>
  );
}
