'use client';

import { CoinsIcon } from '../ui/icons';

/**
 * "Borrow" en la Home (lienzo B). Por ahora solo se muestra: no hay préstamos en la app, así que no es
 * clickeable (pedido del PM, maqueta de la idea). Una sola fila: los montos en $0.00 ocupaban lugar sin decir
 * nada (critique 2026-11-23) y empujaban la actividad fuera de la primera pantalla.
 */
export function BorrowWidget() {
  return (
    <section aria-label="Borrow, coming soon" className="flex cursor-default select-none items-center gap-3 rounded-[20px] bg-surface p-4 lg:border lg:border-line lg:bg-white">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white text-hero lg:bg-surface">
        <CoinsIcon className="w-5 h-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-copy font-semibold text-ink">Borrow</span>
        <span className="text-meta text-muted">Against your balance, repay any time</span>
      </span>
      <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-hero lg:bg-tint">1.27% APR</span>
    </section>
  );
}
