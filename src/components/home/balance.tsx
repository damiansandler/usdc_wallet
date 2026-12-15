'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { tweenBalance } from '@/lib/ui/motion';
import { useTween } from '../ui/use-tween';
import { balanceParts } from '@/lib/ui/format';
import { Pill } from '../ui/button';
import { DepositIcon, PlusIcon, ReceiveIcon, RefreshIcon, SendIcon, ShieldIcon } from '../ui/icons';

/**
 * Saldo de la Home (dirección B): bloque azul con el saldo grande y las cuatro acciones.
 * Celular: ocupa la banda azul de arriba. Escritorio: tarjeta azul con el saldo a la izquierda
 * y las acciones a la derecha (estructura de producción).
 */
export function BalanceCard(props: {
  balance: string | null;
  error: string | null;
  syncing: boolean;
  isAdmin: boolean;
  /** The account's role couldn't be read yet (it's retried on its own). */
  accountError: boolean;
  canTransact: boolean;
  onSync: () => void;
  onDeposit: () => void;
  onSend: () => void;
  onWithdraw: () => void;
  onReceive: () => void;
}) {
  // Delight: cuando entra plata (faucet, Add money, USDC recibido), el saldo sube del valor anterior al nuevo
  // y aparece un momento "+$X received". Solo al subir: un envío propio ya tuvo su pantalla de éxito.
  const [prev, setPrev] = useState(props.balance);
  const [arrival, setArrival] = useState<{ from: string; delta: string; key: number } | null>(null);
  if (props.balance !== prev) {
    setPrev(props.balance);
    if (prev !== null && props.balance !== null && Number(props.balance) > Number(prev)) {
      setArrival({ from: prev, delta: (Number(props.balance) - Number(prev)).toFixed(2), key: (arrival?.key ?? 0) + 1 });
    }
  }
  const rolling = useTween(arrival ? arrival.key : null, 900);
  useEffect(() => {
    if (!arrival) return;
    const t = setTimeout(() => setArrival(null), 3200);
    return () => clearTimeout(t);
  }, [arrival]);
  const shown = props.balance !== null && arrival ? tweenBalance(arrival.from, props.balance, rolling) : props.balance;
  const parts = shown === null ? null : balanceParts(shown);
  const blocked = props.isAdmin
    ? 'The treasury account cannot add money or send'
    : props.accountError
      ? "We couldn't load your account. Trying again…"
      : 'Loading your account…';
  return (
    <section
      aria-label="Balance"
      className="relative overflow-clip bg-hero text-white lg:rounded-[28px] lg:shadow-lift"
    >
      {/*
        overflow-clip (no hidden): los anillos se salen del bloque y, con hidden, el navegador podía desplazar
        el bloque por dentro al abrir un flujo; el saldo quedaba cortado ("…19.07"). clip no se desplaza nunca.
      */}
      <Rings />
      {/* Celular: saldo centrado (como el lienzo). Escritorio: saldo a la izquierda y acciones a la derecha. */}
      {/* Tablet: el contenido del azul en una columna de 600 px (si no, las acciones quedaban muy separadas). */}
      <div className="relative mx-auto flex w-full flex-col items-center gap-8 px-5 pb-8 pt-6 md:max-w-[600px] lg:max-w-none lg:flex-row lg:items-center lg:justify-between lg:gap-10 lg:px-9 lg:py-9">
        <div className="flex min-w-0 flex-col items-center lg:items-start">
          <div className="flex items-center gap-1">
            <span className="text-sm font-medium text-white/85 lg:text-copy">Total balance</span>
            {/* El círculo se ve de 26 px; el área que se toca mide 44 px. */}
            <button type="button" aria-label="Refresh balance" title="Refresh balance" onClick={props.onSync} disabled={props.syncing} className="-my-2.5 flex h-11 w-11 items-center justify-center disabled:opacity-60">
              <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/20">
                <RefreshIcon className={`w-3.5 h-3.5 ${props.syncing ? 'animate-spin' : ''}`} strokeWidth={2.4} />
              </span>
            </button>
            {props.isAdmin && (
              <Link href="/admin" className="ml-1 inline-flex min-h-11 items-center">
                <Pill tone="onHero">
                  <ShieldIcon className="w-3.5 h-3.5" />
                  Admin
                </Pill>
              </Link>
            )}
          </div>
          {/* El "$" va del mismo tamaño y en la misma línea que los números (estaba más chico y desalineado). */}
          <p className="mt-2 flex items-baseline text-amount-lg font-semibold leading-none tracking-[-0.045em] tabular-nums lg:text-amount-lg lg:tracking-[-0.05em]" aria-live="polite" aria-busy={rolling < 1}>
            {parts ? (
              <>
                <span>${parts.whole}</span>
                <span className="text-white/70">{parts.cents}</span>
              </>
            ) : (
              <span className="text-white/70" aria-label="Loading balance">—</span>
            )}
          </p>
          {props.error ? (
            <p className="mt-3 text-sm text-white/85">{props.error}</p>
          ) : arrival ? (
            <span className="b-pop mt-3.5 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-meta font-semibold tabular-nums text-hero" role="status">
              +${Number(arrival.delta).toLocaleString('en-US', { minimumFractionDigits: 2 })} received
            </span>
          ) : (
            parts && (
              <span className="mt-3.5 rounded-full bg-white/15 px-3 py-1 text-meta font-medium tabular-nums lg:hidden">
                {parts.whole}
                {parts.cents} USDC
              </span>
            )
          )}
        </div>

        <div className="grid w-full grid-cols-4 gap-2 lg:flex lg:w-auto lg:gap-2.5">
          <Action label="Add" onClick={props.onDeposit} disabled={!props.canTransact} title={props.canTransact ? 'Add money with a card' : blocked} primary>
            <PlusIcon className="w-5 h-5" strokeWidth={2.2} />
          </Action>
          <Action label="Send" onClick={props.onSend} disabled={!props.canTransact} title={props.canTransact ? 'Send to a bank account or USDC' : blocked}>
            <SendIcon className="w-5 h-5" strokeWidth={2} />
          </Action>
          {/* Retirar es solo para usuarios: la tesorería (admin) no lo ve. */}
          {!props.isAdmin && (
            <Action label="Withdraw" onClick={props.onWithdraw} disabled={!props.canTransact} title={props.canTransact ? 'Withdraw to your own card' : blocked}>
              <DepositIcon className="w-5 h-5" strokeWidth={2} />
            </Action>
          )}
          <Action label="Receive" onClick={props.onReceive} title="Show your wallet address">
            <ReceiveIcon className="w-5 h-5" strokeWidth={2} />
          </Action>
        </div>
      </div>
    </section>
  );
}

function Action({ label, onClick, disabled, title, primary, children }: { label: string; onClick: () => void; disabled?: boolean; title?: string; primary?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} className="group flex flex-col items-center gap-2 disabled:cursor-not-allowed lg:w-[76px]">
      <span
        className={`b-press flex h-12 w-12 items-center justify-center rounded-full transition-colors group-disabled:opacity-45 lg:h-[52px] lg:w-[52px] ${
          primary ? 'bg-white text-hero group-hover:bg-white/90' : 'bg-white/15 text-white group-hover:bg-white/20'
        }`}
      >
        {children}
      </span>
      <span className="text-meta font-medium text-white group-disabled:opacity-60">{label}</span>
    </button>
  );
}

/** Anillos finos de fondo: el único adorno del bloque azul. */
function Rings() {
  return (
    <svg aria-hidden className="pointer-events-none absolute -right-40 -top-56 lg:-right-24 lg:-top-64" width="620" height="620" viewBox="0 0 620 620" fill="none">
      <g stroke="#FFFFFF" strokeOpacity="0.07">
        {[90, 150, 210, 270].map((r) => (
          <circle key={r} cx="310" cy="310" r={r} />
        ))}
      </g>
    </svg>
  );
}
