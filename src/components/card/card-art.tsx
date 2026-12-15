'use client';

import { useState } from 'react';
import type { CardView, SecureDetails } from './types';

/**
 * Mastercard logo (two circles) in translucent white, as on the canvas: on the dark blue, red and
 * orange competed with the brand. PM's request: the same one on every card.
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
 * Revealed card details, each in its own 48 px row with a Copy button. They sit outside the drawing:
 * inside the card the buttons were so close that tapping the expiry's "Copy" copied the CVV.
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
    {/* The button's aria-label doesn't change: this notice is what the screen reader announces on copy. */}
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
 * Direction B card (spec 006): dark blue (gray if frozen), number masked
 * (•••• 3541) unless it receives `details` (the Copy buttons go in `CardDetailsList`, below).
 * Without `card`, it is the generic drawing for the sign-up screens.
 */
export function CardArt({
  card,
  details,
  size = 'lg',
  onClick,
}: {
  card?: CardView | null;
  details?: SecureDetails | null;
  /** `xl`: card screen, 380 px like the previous version (always with a real card's proportions). */
  size?: 'xl' | 'lg' | 'md' | 'sm';
  onClick?: () => void;
}) {
  const frozen = !!card?.frozen;
  const small = size === 'sm';
  // 330 px as on the canvas (Home and the card screen use the same size).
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
        {/* Same as the Home card: brand on the left and "VIRTUAL" (or "FROZEN") on the right. */}
        <span aria-hidden className={`flex items-center justify-center bg-white/20 ${small ? 'h-5 w-5 rounded-md' : 'h-[26px] w-[26px] rounded-lg'}`}>
          <span className={`rounded-full border-white ${small ? 'h-2 w-2 border-[1.8px]' : 'h-2.5 w-2.5 border-[2.2px]'}`} />
        </span>
        {/* Frozen: white pill with dark text (on the gray, translucent white doesn't reach 4.5:1). */}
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
          {/* Proportional font with even-width digits: the number fits on one line even at 360 px. */}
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
        // Masked: text and number on the left, the logo on the same line as the number (as on Home).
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
