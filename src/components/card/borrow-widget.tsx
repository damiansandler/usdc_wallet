'use client';

import { Pill } from '../ui/button';

/**
 * "Borrow" on Home, structured as the PM asked (ether.fi reference) in language B:
 * rate in the title, available to borrow in large type, usage bar and what's borrowed below.
 * For now it is display only: the app has no loans, so it isn't clickable and the amounts are zero.
 * On desktop it has the same width and height as the card (side by side); on mobile it goes below.
 */
export function BorrowWidget() {
  return (
    <section aria-label="Borrow, coming soon" className="flex min-h-[206px] cursor-default select-none flex-col justify-between gap-5 rounded-[20px] bg-surface p-5 lg:h-full lg:border lg:border-line lg:bg-white lg:px-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lead font-semibold tracking-[-0.02em] text-ink">Borrow at 1.27%</h2>
        <Pill tone="muted">Soon</Pill>
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="text-meta text-muted">Available to borrow</span>
        <span className="text-heading font-semibold leading-tight tracking-[-0.03em] tabular-nums text-ink">$0.00</span>
      </div>
      <div className="flex flex-col gap-2.5">
        {/* Bar of used over available: empty while there are no loans. */}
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
