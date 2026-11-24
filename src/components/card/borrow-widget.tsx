'use client';

import { CheckCircleIcon } from '../ui/icons';

/**
 * "Borrow" en la Home, con la estructura que pidió el PM (referencia de ether.fi) en el lenguaje B:
 * tasa en el título, disponible para pedir en grande, barra de uso y lo pedido abajo.
 * Por ahora solo se muestra: no hay préstamos en la app, así que no es clickeable y los montos están en cero.
 * En el escritorio ocupa el mismo ancho y alto que la tarjeta (van lado a lado); en el celular va debajo.
 */
export function BorrowWidget() {
  return (
    <section aria-label="Borrow, coming soon" className="flex min-h-[206px] cursor-default select-none flex-col justify-between gap-5 rounded-[20px] bg-surface p-5 lg:h-full lg:border lg:border-line lg:bg-white lg:px-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lead font-semibold tracking-[-0.02em] text-ink">Borrow at 1.27%</h2>
        <CheckCircleIcon className="w-5 h-5 shrink-0 text-positive" strokeWidth={2} />
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="text-meta text-muted">Available to borrow</span>
        <span className="text-heading font-semibold leading-tight tracking-[-0.03em] tabular-nums text-ink">$0.00</span>
      </div>
      <div className="flex flex-col gap-2.5">
        {/* Barra de lo usado sobre lo disponible: vacía mientras no haya préstamos. */}
        <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-line-strong">
          <div className="h-full w-0 rounded-full bg-hero" />
        </div>
        <div className="flex items-center justify-between gap-4 text-meta">
          <span className="text-muted">Currently borrowed</span>
          <span className="font-semibold tabular-nums text-ink">$0.00</span>
        </div>
      </div>
    </section>
  );
}
