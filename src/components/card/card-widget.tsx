'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, useApi } from '@/lib/api';
import { Pill } from '../ui/button';
import { AlertIcon, CardIcon, ChevronRightIcon } from '../ui/icons';
import { MastercardMark } from './card-art';
import { formatMoney, type CardState } from './types';

/**
 * Tarjeta en la Home (dirección B): la tarjeta azul con "Available to spend" si ya la tiene,
 * o un aviso compacto "Get your virtual card" si todavía no.
 */
export function CardWidget({ refreshKey }: { refreshKey: number }) {
  const api = useApi();
  const [state, setState] = useState<CardState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ state: CardState }>('/api/card')
      .then((r) => {
        if (cancelled) return;
        setState(r.state);
        setError(null);
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof ApiError ? e.message : 'The card service is unavailable.'));
    return () => {
      cancelled = true;
    };
  }, [api, refreshKey]);

  if (error && !state) {
    return (
      <section className="flex items-center gap-3 rounded-3xl border border-line bg-white p-5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-danger-tint text-danger">
          <AlertIcon className="w-5 h-5" />
        </span>
        <p className="text-sm font-medium text-danger">{error}</p>
      </section>
    );
  }
  if (!state) return <div className="b-shimmer mx-auto aspect-[330/206] w-full max-w-[330px] rounded-[20px] bg-surface lg:aspect-auto lg:h-full lg:min-h-[206px] lg:max-w-none" aria-busy aria-label="Loading your card" />;

  if (state.stage === 'active' && state.card) {
    const card = state.card;
    return (
      <Link
        href="/card"
        aria-label={`Open your card ending in ${card.last4}`}
        // Como el lienzo: 330×206 centrada en el celular, azul oscuro (gris si está congelada).
        className={`b-press group relative mx-auto flex aspect-[330/206] w-full max-w-[330px] flex-col justify-between overflow-hidden rounded-[20px] px-[22px] py-5 text-white shadow-[0_24px_40px_-22px_rgba(3,10,28,0.6)] transition-transform hover:-translate-y-0.5 lg:aspect-auto lg:h-full lg:min-h-[206px] lg:max-w-none ${
          card.frozen ? 'bg-[#5B6577]' : 'bg-hero-deep'
        }`}
      >
        <svg aria-hidden className="pointer-events-none absolute -right-24 -top-28" width="340" height="340" viewBox="0 0 340 340" fill="none">
          <g stroke="#FFFFFF" strokeOpacity="0.08">
            {[60, 100, 140, 170].map((r) => (
              <circle key={r} cx="170" cy="170" r={r} />
            ))}
          </g>
        </svg>
        <div className="relative flex items-center justify-between">
          <span className="flex items-center gap-2">
            <span aria-hidden className="flex h-[26px] w-[26px] items-center justify-center rounded-lg bg-white/20">
              <span className="h-2.5 w-2.5 rounded-full border-[2.2px] border-white" />
            </span>
            {card.nickname && <span className="truncate text-[13px] font-semibold">{card.nickname}</span>}
          </span>
          {card.frozen ? (
            <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-bold tracking-[0.06em] text-ink">FROZEN</span>
          ) : (
            <span className="text-[11px] font-semibold tracking-[0.08em] text-white/85">VIRTUAL</span>
          )}
        </div>
        <div className="relative flex items-end justify-between gap-3">
          <span className="flex flex-col gap-0.5">
            <span className="text-xs text-white/85">Available to spend</span>
            <span className="text-[22px] font-semibold leading-tight tracking-[-0.03em] tabular-nums">${formatMoney(state.availableUsdc)}</span>
            <span className="text-[13px] font-medium tracking-[0.08em] tabular-nums text-white/85">•••• {card.last4}</span>
          </span>
          <MastercardMark className="h-7" />
        </div>
      </Link>
    );
  }

  const approved = state.stage === 'ready';
  const relogin = state.stage === 'login_required';
  return (
    <Link href="/card" className="b-press group flex items-center gap-4 rounded-3xl border border-line bg-white p-5 transition-colors hover:bg-surface lg:h-full">
      <span className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-hero text-white">
        <CardIcon className="w-7 h-7" strokeWidth={1.8} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        {approved && (
          <Pill tone="positive" className="mb-1 w-fit">
            You&apos;ve been approved
          </Pill>
        )}
        <span className="text-[17px] font-semibold tracking-[-0.02em] text-ink">{relogin ? 'Open your card' : approved ? 'Finish your card' : 'Get your virtual card'}</span>
        <span className="text-sm text-muted text-pretty">{relogin ? 'Sign in again to see your card.' : 'Spend your USDC anywhere Mastercard is accepted.'}</span>
      </span>
      <ChevronRightIcon className="w-5 h-5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" strokeWidth={2.2} />
    </Link>
  );
}
