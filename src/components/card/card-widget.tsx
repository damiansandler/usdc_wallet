'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, useApi } from '@/lib/api';
import { UsdcLogo } from '../sheet';
import { CardArt } from './card-art';
import { firstName, formatMoney, type CardState } from './types';

/**
 * Recuadro de la tarjeta en Home (mitad del ancho): "Get your card" si no tiene, o la tarjeta con el
 * nombre y "Available to spend" (= su saldo USDC, espejo de testnet).
 */
export function CardWidget({ email, refreshKey }: { email: string; refreshKey: number }) {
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

  const box = 'rounded-3xl border p-6 flex flex-col justify-between min-h-[240px]';

  if (error && !state) {
    return (
      <section className={`${box} bg-white border-slate-200/80`}>
        <div className="flex items-center justify-between">
          <UsdcLogo className="w-10 h-10" />
          <span className="text-sm text-slate-500">Card</span>
        </div>
        <p className="text-sm font-medium text-rose-600">{error}</p>
      </section>
    );
  }
  if (!state) {
    return <section className={`${box} bg-white border-slate-200/80 animate-pulse`} aria-busy />;
  }

  if (state.stage === 'active' && state.card) {
    return (
      <Link href="/card?details=1" className={`${box} bg-white border-slate-200/80 hover:border-usdc/40 transition-colors`}>
        <div className="flex items-start justify-between">
          <div className="w-16">
            <CardArt card={state.card} size="sm" />
          </div>
          <span className="text-lg font-semibold text-slate-900">{firstName(state.card.holderName, email)}</span>
        </div>
        <div>
          <p className="text-sm text-slate-500">Available to spend</p>
          <p className="text-4xl font-semibold tracking-tight text-slate-900 tabular-nums">${formatMoney(state.availableUsdc)}</p>
          <div className="mt-3 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">
              {state.card.frozen ? 'Frozen' : state.mirror === 'pending' ? 'Syncing with your balance…' : 'Same as your USDC balance'}
            </span>
            <span className="text-slate-400 text-xl" aria-hidden>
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
      <div className="flex items-center justify-between">
        <UsdcLogo className="w-10 h-10" />
        <span className="text-sm text-slate-500">{firstName(null, email)}</span>
      </div>
      <div className="mt-6">
        <p className="text-sm font-medium text-emerald-700">{approved ? "You've been approved" : relogin ? 'Card · sign in again' : 'New · Test card'}</p>
        <p className="text-2xl font-semibold tracking-tight text-slate-900">{relogin ? 'Open your card' : 'Get your card'}</p>
        <p className="mt-1 text-sm text-slate-500">Spend your USDC anywhere Mastercard is accepted.</p>
      </div>
      <Link href="/card" className="mt-5 inline-flex items-center justify-center rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800">
        {relogin ? 'Continue' : 'Get your card'}
      </Link>
    </section>
  );
}
