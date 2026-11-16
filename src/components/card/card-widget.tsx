'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, useApi } from '@/lib/api';
import { UsdcLogo } from '../sheet';
import { MastercardMark } from './card-art';
import { formatMoney, type CardState } from './types';

/**
 * Recuadro de la tarjeta en Home (mitad del ancho): "Get your card" si no tiene, o la tarjeta misma
 * con "Available to spend" (= su saldo USDC, espejo de testnet).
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

  const box = 'rounded-3xl border p-6 flex flex-col justify-between min-h-[196px]';

  if (error && !state) {
    return (
      <section className={`${box} bg-white border-slate-200/80`}>
        <UsdcLogo className="w-10 h-10" />
        <p className="text-sm font-medium text-rose-600">{error}</p>
      </section>
    );
  }
  if (!state) {
    return <section className={`${box} bg-white border-slate-200/80 animate-pulse`} aria-busy />;
  }

  if (state.stage === 'active' && state.card) {
    const card = state.card;
    // El nombre que trae Immersve en el sandbox es un perfil inventado (test_…): se muestra el apodo.
    return (
      <Link
        href="/card?details=1"
        aria-label="Open your card"
        className={`group relative overflow-hidden rounded-3xl p-6 flex flex-col justify-between min-h-[196px] text-white shadow-xl bg-gradient-to-br from-[#4f9be8] via-[#2775ca] to-[#16325c] transition-transform hover:-translate-y-0.5 ${
          card.frozen ? 'grayscale-[.7]' : ''
        }`}
      >
        <svg className="pointer-events-none absolute inset-0 w-full h-full opacity-[.12]" viewBox="0 0 200 126" preserveAspectRatio="xMaxYMin slice" aria-hidden>
          <g fill="none" stroke="white" strokeWidth=".6">
            {Array.from({ length: 9 }, (_, i) => (
              <circle key={i} cx={150 + i * 2} cy={10 - i} r={18 + i * 9} />
            ))}
          </g>
        </svg>
        <div className="relative flex items-start justify-between">
          <div className="flex items-center gap-2">
            <span className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center font-bold">$</span>
            <span className="text-sm font-semibold">Virtual card</span>
          </div>
          <span className="rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-semibold">{card.frozen ? 'Frozen' : card.nickname ?? 'Test'}</span>
        </div>
        <div className="relative">
          <p className="text-sm font-medium text-white/80">Available to spend</p>
          <p className="text-3xl font-semibold tracking-tight tabular-nums">${formatMoney(state.availableUsdc)}</p>
        </div>
        <div className="relative flex items-end justify-between">
          <span className="font-mono text-sm tracking-widest text-white/90">•••• {card.last4}</span>
          <div className="flex items-center gap-3">
            <MastercardMark className="h-7" />
            <span className="text-xl text-white/70 transition-transform group-hover:translate-x-0.5" aria-hidden>
              ›
            </span>
          </div>
        </div>
      </Link>
    );
  }

  const approved = state.stage === 'ready';
  const relogin = state.stage === 'login_required';
  return (
    <section className={`${box} bg-gradient-to-br from-[#eaf3fc] to-white border-usdc/20`}>
      <UsdcLogo className="w-10 h-10" />
      <div className="mt-6">
        <p className="text-sm font-medium text-emerald-700">{approved ? "You've been approved" : relogin ? 'Card · sign in again' : 'New · Test card'}</p>
        <p className="text-xl font-semibold tracking-tight text-slate-900 text-balance">{relogin ? 'Open your card' : 'Get your card'}</p>
        <p className="mt-1 text-sm text-slate-500 text-pretty">Spend your USDC anywhere Mastercard is accepted.</p>
      </div>
      <Link href="/card" className="mt-5 inline-flex items-center justify-center rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800">
        {relogin ? 'Continue' : 'Get your card'}
      </Link>
    </section>
  );
}
