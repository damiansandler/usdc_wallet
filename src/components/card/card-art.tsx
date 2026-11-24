'use client';

import { useState } from 'react';
import type { CardView, SecureDetails } from './types';

/**
 * Logo de Mastercard (dos círculos) en blanco translúcido, como en el lienzo: sobre el azul oscuro el rojo y
 * naranja competían con la marca. Pedido del PM: el mismo en todas las tarjetas.
 */
export function MastercardMark({ className = 'h-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 30" className={className} aria-label="Mastercard" role="img">
      <circle cx="17" cy="15" r="13" fill="#FFFFFF" fillOpacity=".55" />
      <circle cx="31" cy="15" r="13" fill="#FFFFFF" fillOpacity=".3" />
    </svg>
  );
}

/**
 * Datos de la tarjeta revelados, cada uno en su fila de 48 px con su botón Copy. Van fuera del dibujo:
 * dentro de la tarjeta los botones quedaban tan juntos que tocar "Copy" del vencimiento copiaba el CVV.
 */
export function CardDetailsList({ details }: { details: SecureDetails }) {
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
  const rows: [string, string, string][] = [
    ['Card number', details.pan.replace(/(\d{4})(?=\d)/g, '$1 '), details.pan],
    ['Expiry', details.expiry, details.expiry],
    ['CVV', details.cvv, details.cvv],
  ];
  return (
    <>
    {/* El aria-label del botón no cambia: este aviso es el que el lector de pantalla anuncia al copiar. */}
    <span className="sr-only" aria-live="polite">
      {copied ? `${copied} copied` : ''}
    </span>
    <ul className="divide-y divide-line rounded-[20px] bg-surface px-4 lg:border lg:border-line lg:bg-white">
      {rows.map(([label, shown, value]) => (
        <li key={label} className="flex min-h-12 items-center justify-between gap-3">
          <span className="flex min-w-0 flex-col py-1.5">
            <span className="text-xs text-muted">{label}</span>
            <span className="truncate text-copy font-semibold tabular-nums text-ink">{shown}</span>
          </span>
          <button type="button" aria-label={`Copy ${label.toLowerCase()}`} onClick={() => void copy(label, value)} className="flex h-11 shrink-0 items-center">
            <span className="rounded-full border border-line-strong bg-white px-3 py-1.5 text-meta font-semibold text-hero">{copied === label ? 'Copied' : 'Copy'}</span>
          </button>
        </li>
      ))}
    </ul>
    </>
  );
}

/**
 * Tarjeta de la dirección B (spec 006): azul oscuro (gris si está congelada), número tapado
 * (•••• 3541) salvo que reciba `details` (los botones Copy van en `CardDetailsList`, debajo).
 * Sin `card`, es el dibujo genérico de las pantallas de alta.
 */
export function CardArt({
  card,
  details,
  size = 'lg',
  onClick,
}: {
  card?: CardView | null;
  details?: SecureDetails | null;
  /** `xl`: pantalla de la tarjeta, 380 px como la versión anterior (siempre con proporción de tarjeta real). */
  size?: 'xl' | 'lg' | 'md' | 'sm';
  onClick?: () => void;
}) {
  const frozen = !!card?.frozen;
  const small = size === 'sm';
  // 330 px como el lienzo (la Home y la pantalla de la tarjeta usan el mismo tamaño).
  const width = { xl: 'max-w-[380px]', lg: 'max-w-[330px]', md: 'max-w-[320px]', sm: 'max-w-[200px]' }[size];
  const pan = details ? details.pan.replace(/(\d{4})(?=\d)/g, '$1 ') : null;
  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`relative flex aspect-[1.586] w-full ${width} flex-col justify-between overflow-clip text-left text-white shadow-lift transition-colors ${
        small ? 'rounded-xl p-3' : 'rounded-[20px] p-5'
      } ${frozen ? 'bg-frozen' : 'bg-hero-deep'} ${onClick ? 'b-press cursor-pointer' : ''}`}
    >
      <svg aria-hidden className="pointer-events-none absolute -right-20 -top-24" width="300" height="300" viewBox="0 0 300 300" fill="none">
        <g stroke="#FFFFFF" strokeOpacity="0.08">
          {[50, 85, 120, 150].map((r) => (
            <circle key={r} cx="150" cy="150" r={r} />
          ))}
        </g>
      </svg>

      <div className="relative flex items-center justify-between">
        {/* Igual que la tarjeta de la Home: la marca a la izquierda y "VIRTUAL" (o "FROZEN") a la derecha. */}
        <span aria-hidden className={`flex items-center justify-center bg-white/20 ${small ? 'h-5 w-5 rounded-md' : 'h-[26px] w-[26px] rounded-lg'}`}>
          <span className={`rounded-full border-white ${small ? 'h-2 w-2 border-[1.8px]' : 'h-2.5 w-2.5 border-[2.2px]'}`} />
        </span>
        {/* Congelada: píldora blanca con texto oscuro (sobre el gris, el blanco translúcido no llega a 4,5:1). */}
        {!small &&
          (frozen ? (
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-[0.06em] text-ink">FROZEN</span>
          ) : (
            <span className="text-xs font-semibold tracking-[0.08em] text-white/85">VIRTUAL</span>
          ))}
      </div>

      {card && details ? (
        <div className="relative flex flex-col gap-1.5">
          {details.name && <p className="text-xs font-semibold tracking-[0.06em] text-white/90">{details.name.toUpperCase()}</p>}
          {/* Fuente proporcional con cifras parejas: el número entra en una línea aun en 360 px. */}
          <p className={`whitespace-nowrap tabular-nums ${small ? 'text-xs tracking-[0.12em]' : 'text-xl font-semibold tracking-[0.07em]'}`}>{pan}</p>
          <div className="flex items-end justify-between gap-2">
            <span className="flex items-center gap-4 text-meta font-semibold tabular-nums text-white/90">
              <span>
                <span className="mr-1.5 text-xs font-medium text-white/85">EXP</span>
                {details.expiry}
              </span>
              <span>
                <span className="mr-1.5 text-xs font-medium text-white/85">CVV</span>
                {details.cvv}
              </span>
            </span>
            <MastercardMark className={small ? 'h-4' : 'h-7'} />
          </div>
        </div>
      ) : card ? (
        // Tapada: texto y número a la izquierda, el logo en la misma línea que el número (como en la Home).
        <div className="relative flex items-end justify-between gap-3">
          <span className="flex flex-col gap-1">
            {!small && <span className="text-xs text-white/85">{frozen ? 'Frozen' : 'Spends from your balance'}</span>}
            <span className={`whitespace-nowrap tabular-nums ${small ? 'text-xs tracking-[0.12em]' : 'text-xl font-semibold leading-tight tracking-[0.07em]'}`}>•••• {card.last4}</span>
          </span>
          <MastercardMark className={small ? 'h-4' : 'h-7'} />
        </div>
      ) : (
        <div className="relative flex items-end justify-between">
          <span className="font-mono text-copy tracking-[0.14em] text-white/85">•••• ••••</span>
          <MastercardMark className={small ? 'h-4' : 'h-7'} />
        </div>
      )}
    </Tag>
  );
}
