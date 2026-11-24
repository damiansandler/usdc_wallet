'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, useApi } from '@/lib/api';
import { Pill } from '../ui/button';
import { AlertIcon, ArrowRightIcon } from '../ui/icons';
import { MastercardMark } from './card-art';
import type { CardState } from './types';

/**
 * Tarjeta en la Home (dirección B): la tarjeta azul con sus últimos 4 números si ya la tiene,
 * o el aviso "Get your virtual card" del diseño si todavía no.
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
  if (!state) return <div className="b-shimmer min-h-[206px] w-full rounded-[20px] bg-surface lg:h-full" aria-busy aria-label="Loading your card" />;

  if (state.stage === 'active' && state.card) {
    const card = state.card;
    return (
      <Link
        href="/card"
        aria-label={`Open your card ending in ${card.last4}`}
        // Pedido del PM (referencia ether.fi): mismo ancho y alto que Borrow, en el celular y en el escritorio.
        // Azul oscuro (gris si está congelada).
        className={`b-press group relative flex min-h-[206px] w-full flex-col justify-between overflow-clip rounded-[20px] px-[22px] py-5 text-white shadow-[0_24px_40px_-22px_rgba(3,10,28,0.6)] transition-transform hover:-translate-y-0.5 lg:h-full ${
          card.frozen ? 'bg-frozen' : 'bg-hero-deep'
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
            {card.nickname && <span className="truncate text-meta font-semibold">{card.nickname}</span>}
          </span>
          {card.frozen ? (
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tracking-[0.06em] text-ink">FROZEN</span>
          ) : (
            <span className="text-xs font-semibold tracking-[0.08em] text-white/85">VIRTUAL</span>
          )}
        </div>
        <div className="relative flex items-end justify-between gap-3">
          {/* El saldo ya está arriba (la tarjeta gasta del mismo saldo): acá va lo que identifica a la tarjeta. */}
          <span className="flex flex-col gap-1">
            <span className="text-xs text-white/85">{card.frozen ? 'Frozen · tap to unfreeze' : 'Spends from your balance'}</span>
            <span className="text-title font-semibold leading-tight tracking-[0.08em] tabular-nums">•••• {card.last4}</span>
          </span>
          <MastercardMark className="h-7" />
        </div>
      </Link>
    );
  }

  const approved = state.stage === 'ready';
  const relogin = state.stage === 'login_required';
  // Aviso "Get your virtual card" tal como quedó en el lienzo (HomeEmpty): panel gris azulado, etiqueta,
  // botón azul y dos tarjetitas apiladas. Toda la pieza es el enlace; el "botón" es solo la señal visual.
  return (
    <Link
      href="/card"
      className="b-press group flex w-full items-center gap-4 rounded-[20px] bg-surface p-5 lg:min-h-[206px] transition-colors hover:bg-tint lg:h-full lg:px-6"
    >
      <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
        {relogin ? null : approved ? <Pill tone="positive">You&apos;ve been approved</Pill> : <Pill tone="positive">NEW</Pill>}
        <span className="mt-1 text-lead font-semibold tracking-[-0.02em] text-ink">{relogin ? 'Open your card' : approved ? 'Finish your card' : 'Get your virtual card'}</span>
        <span className="text-meta text-muted text-pretty">{relogin ? 'Sign in again to see your card.' : 'Spend your balance anywhere Mastercard is accepted.'}</span>
        <span className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-full bg-hero px-4 text-meta font-semibold text-white">
          {relogin ? 'Open your card' : approved ? 'Finish your card' : 'Get your card'}
          <ArrowRightIcon className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" strokeWidth={2.4} />
        </span>
      </span>
      <CardStack />
    </Link>
  );
}

/** Dos tarjetitas apiladas (la de atrás clara, la de adelante azul oscuro), como en el diseño. Solo adorno. */
function CardStack() {
  return (
    <span aria-hidden className="relative h-[104px] w-24 shrink-0 lg:scale-110">
      <span className="absolute left-3.5 top-2.5 h-[52px] w-20 rotate-[10deg] rounded-[9px] bg-[#c9d4e6]" />
      <span className="absolute left-1 top-[30px] h-[54px] w-[84px] -rotate-[8deg] overflow-clip rounded-[9px] bg-hero-deep shadow-[0_14px_22px_-12px_rgba(3,10,28,0.6)] transition-transform group-hover:-rotate-[5deg]">
        <span className="absolute left-2 top-[7px] h-3 w-3 rounded-[4px] bg-white/20" />
        <span className="absolute bottom-[7px] right-[15px] h-[11px] w-[11px] rounded-full bg-white/30" />
        <span className="absolute bottom-[7px] right-2 h-[11px] w-[11px] rounded-full bg-white/55" />
      </span>
    </span>
  );
}
