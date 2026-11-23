'use client';

import { CoinsIcon } from '../ui/icons';

/**
 * Recuadro "Borrow" en la Home (lienzo B). Por ahora solo se muestra: no hay préstamos en la app, así que
 * no es clickeable y los montos están en cero (pedido del PM, maqueta de la idea).
 */
export function BorrowWidget() {
  return (
    <section aria-label="Borrow, coming soon" className="flex cursor-default select-none flex-col gap-4 rounded-[22px] bg-surface p-4 lg:h-full lg:justify-between lg:p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-white text-hero">
          <CoinsIcon className="w-5 h-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-base font-semibold text-ink">Borrow</span>
          <span className="text-[13px] text-muted">Against your balance, repay any time</span>
        </span>
        <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-hero">1.27% APR</span>
      </div>
      <div className="flex items-end justify-between rounded-2xl bg-white p-3.5">
        <span className="flex flex-col gap-0.5">
          <span className="text-xs text-muted">Available to borrow</span>
          <span className="text-2xl font-semibold tracking-[-0.03em] tabular-nums text-ink">$0.00</span>
        </span>
        <span className="flex flex-col items-end gap-0.5">
          <span className="text-xs text-muted">Borrowed</span>
          <span className="text-[15px] font-semibold tabular-nums text-ink">$0.00</span>
        </span>
      </div>
    </section>
  );
}
