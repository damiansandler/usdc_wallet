'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, useApi } from '@/lib/api';
import { Pill } from '../ui/button';
import { AlertIcon, CardIcon, ChevronRightIcon, Mark } from '../ui/icons';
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
  if (!state) return <div className="b-shimmer aspect-[330/206] w-full rounded-[22px] bg-surface lg:aspect-auto lg:h-full lg:min-h-[206px]" aria-busy aria-label="Loading your card" />;

  if (state.stage === 'active' && state.card) {
    const card = state.card;
    return (
      <Link
        href="/card?details=1"
        aria-label={`Open your card ending in ${card.last4}`}
        className={`b-press group relative flex aspect-[330/206] w-full flex-col justify-between overflow-hidden rounded-[22px] bg-gradient-to-br from-hero via-hero to-hero-deep p-5 text-white shadow-lift transition-transform hover:-translate-y-0.5 lg:aspect-auto lg:h-full lg:min-h-[206px] ${
          card.frozen ? 'grayscale-[.75]' : ''
        }`}
      >
        <svg aria-hidden className="pointer-events-none absolute -right-24 -top-28" width="340" height="340" viewBox="0 0 340 340" fill="none">
          <g stroke="#FFFFFF" strokeOpacity="0.09">
            {[60, 100, 140, 170].map((r) => (
              <circle key={r} cx="170" cy="170" r={r} />
            ))}
          </g>
        </svg>
        <div className="relative flex items-center justify-between">
          <span className="flex items-center gap-2.5">
            <Mark size={30} tone="onHero" />
            <span className="text-[15px] font-semibold">{card.nickname ?? 'Virtual card'}</span>
          </span>
          {card.frozen ? <Pill tone="onHero">Frozen</Pill> : <ChevronRightIcon className="w-5 h-5 text-white/80 transition-transform group-hover:translate-x-0.5" strokeWidth={2.2} />}
        </div>
        <div className="relative">
          <p className="text-[13px] font-medium text-white/85">Available to spend</p>
          <p className="mt-0.5 text-[30px] font-semibold leading-tight tracking-[-0.04em] tabular-nums">${formatMoney(state.availableUsdc)}</p>
        </div>
        <div className="relative flex items-end justify-between">
          <span className="font-mono text-[15px] tracking-[0.18em] text-white/90">•••• {card.last4}</span>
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
