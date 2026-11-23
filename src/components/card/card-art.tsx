'use client';

import { useState } from 'react';
import { Mark } from '../ui/icons';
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

/** Botón Copy de un dato de la tarjeta: se ve chico, pero el área táctil mide 44 px. */
function CopyBtn({ label, value, copied, onCopy }: { label: string; value: string; copied: string | null; onCopy: (what: string, value: string) => void }) {
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      onClick={(e) => {
        e.stopPropagation();
        onCopy(label, value);
      }}
      className="-my-3 ml-1.5 inline-flex min-h-11 items-center"
    >
      <span className="rounded-full bg-white/15 px-2 py-0.5 font-sans text-[11px] font-semibold tracking-normal text-white">{copied === label ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

/**
 * Tarjeta de la dirección B (spec 006): azul oscuro (gris si está congelada), número tapado
 * (•••• 3541) salvo que reciba `details`; con datos, cada uno tiene su Copy. Sin `card`, es el
 * dibujo genérico de las pantallas de alta.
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
      setTimeout(() => setCopied(null), 1400);
    } catch {
      setCopied(null);
    }
  };
  const frozen = !!card?.frozen;
  const small = size === 'sm';
  const width = { lg: 'max-w-[340px]', md: 'max-w-[320px]', sm: 'max-w-[200px]' }[size];
  const pan = details ? details.pan.replace(/(\d{4})(?=\d)/g, '$1 ') : null;
  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`relative flex aspect-[1.586] w-full ${width} flex-col justify-between overflow-hidden text-left text-white shadow-lift transition-colors ${
        small ? 'rounded-xl p-3' : 'rounded-[20px] p-5'
      } ${frozen ? 'bg-[#5B6577]' : 'bg-hero-deep'} ${onClick ? 'b-press cursor-pointer' : ''}`}
    >
      <svg aria-hidden className="pointer-events-none absolute -right-20 -top-24" width="300" height="300" viewBox="0 0 300 300" fill="none">
        <g stroke="#FFFFFF" strokeOpacity="0.08">
          {[50, 85, 120, 150].map((r) => (
            <circle key={r} cx="150" cy="150" r={r} />
          ))}
        </g>
      </svg>

      <div className="relative flex items-center justify-between">
        <span className="flex items-center gap-2">
          <Mark size={small ? 20 : 28} tone="onHero" />
          {!small && <span className="text-[13px] font-semibold tracking-[0.06em] text-white/85">VIRTUAL</span>}
        </span>
        {!small && (frozen ? <span className="rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-bold tracking-[0.06em]">FROZEN</span> : card?.nickname ? <span className="truncate text-[13px] font-semibold">{card.nickname}</span> : null)}
      </div>

      {card ? (
        <div className="relative flex flex-col gap-1.5">
          {details?.name && (
            <p className="flex items-center text-xs font-semibold tracking-[0.06em] text-white/90">
              {details.name.toUpperCase()}
            </p>
          )}
          <p className={`flex items-center font-mono tracking-[0.14em] ${small ? 'text-[10px]' : 'text-[17px]'}`}>
            {pan ?? `•••• ${card.last4}`}
            {pan && <CopyBtn label="card number" value={details!.pan} copied={copied} onCopy={copy} />}
          </p>
          <div className="flex items-end justify-between gap-2">
            {details ? (
              <span className="flex flex-wrap items-center gap-x-4 font-mono text-[13px] text-white/90">
                <span className="flex items-center">
                  <span className="mr-1.5 font-sans text-[11px] text-white/85">EXP</span>
                  {details.expiry}
                  <CopyBtn label="expiry" value={details.expiry} copied={copied} onCopy={copy} />
                </span>
                <span className="flex items-center">
                  <span className="mr-1.5 font-sans text-[11px] text-white/85">CVV</span>
                  {details.cvv}
                  <CopyBtn label="CVV" value={details.cvv} copied={copied} onCopy={copy} />
                </span>
              </span>
            ) : (
              <span />
            )}
            <MastercardMark className={small ? 'h-4' : 'h-7'} />
          </div>
        </div>
      ) : (
        <div className="relative flex items-end justify-between">
          <span className="font-mono text-[15px] tracking-[0.14em] text-white/85">•••• ••••</span>
          <MastercardMark className={small ? 'h-4' : 'h-7'} />
        </div>
      )}
    </Tag>
  );
}
