'use client';

import { CoinsIcon } from '../ui/icons';

/**
 * Recuadro "Borrow" en la Home. Por ahora solo se muestra: no hay préstamos en la app, así que no es
 * clickeable y los montos están en cero (pedido del PM, maqueta de la idea).
 */
export function BorrowWidget() {
  return (
    <section aria-label="Borrow, coming soon" className="flex cursor-default select-none flex-col gap-4 rounded-3xl border border-line bg-white p-5 lg:h-full lg:justify-between">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-tint text-hero">
          <CoinsIcon className="w-5 h-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[17px] font-semibold tracking-[-0.02em] text-ink">Borrow</span>
          <span className="text-sm text-muted">Against your USDC · coming soon</span>
        </span>
        <span className="rounded-full bg-tint px-2.5 py-1 text-xs font-bold text-hero tabular-nums">1.27% APR</span>
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-line">
        <div className="bg-surface px-4 py-3">
          <dt className="text-[13px] text-muted">Available</dt>
          <dd className="mt-0.5 text-xl font-semibold tracking-[-0.03em] text-ink tabular-nums">$0.00</dd>
        </div>
        <div className="bg-surface px-4 py-3">
          <dt className="text-[13px] text-muted">Borrowed</dt>
          <dd className="mt-0.5 text-xl font-semibold tracking-[-0.03em] text-ink tabular-nums">$0.00</dd>
        </div>
      </dl>
    </section>
  );
}
