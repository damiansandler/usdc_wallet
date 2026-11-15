'use client';

/**
 * Recuadro "Borrow" en Home, al lado de la tarjeta. Por ahora solo se muestra: no hay préstamos en la
 * app, así que no es clickeable y los montos están en cero (pedido del PM, maqueta de la idea).
 */
export function BorrowWidget() {
  return (
    <section aria-label="Borrow (coming soon)" className="rounded-3xl border border-slate-200/80 bg-white p-6 flex flex-col justify-between min-h-[196px] cursor-default select-none">
      <div className="flex items-start justify-between">
        <p className="text-xl font-semibold tracking-tight text-slate-900 tabular-nums">Borrow at 1.27%</p>
        <svg className="h-6 w-6 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M21 12a9 9 0 1 1-4.2-7.6" />
          <path d="m8.5 12 2.5 2.5L20 6" />
        </svg>
      </div>
      <div>
        <p className="text-sm font-medium text-slate-500">Available to borrow</p>
        <p className="text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">$0.00</p>
      </div>
      <div>
        <div className="h-2 rounded-full bg-slate-100" />
        <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
          <span>Currently borrowed</span>
          <span className="tabular-nums">$0.00</span>
        </div>
      </div>
    </section>
  );
}
