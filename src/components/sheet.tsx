'use client';

import { useDialog } from '@/lib/use-dialog';
import { IconButton } from './ui/button';
import { BackIcon, CloseIcon } from './ui/icons';
import { ProgressBar } from './ui/progress';

/**
 * Full screen of a flow (Send, Add money, Withdraw…), direction B (spec 006):
 * - Mobile: white, header with back / title / close, the main action always at the bottom.
 * - Desktop: same structure as production — the side menu stays visible, large title at the top
 *   left and the content in a centered 600 px column.
 * - `hero`: the content takes up the whole screen (waits and receipts in blue); it brings its own buttons.
 * Straight edges: nothing that looks like a "bottom sheet".
 */
export function SheetFrame({
  title,
  subtitle,
  onBack,
  onClose,
  disabled,
  progress,
  footer,
  overlay,
  hero = false,
  surface = false,
  mobileTitle = 'small',
  center,
  aside,
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  onBack?: () => void;
  onClose: () => void;
  disabled?: boolean;
  /** Step bar: [current, total]. */
  progress?: [number, number];
  footer?: React.ReactNode;
  overlay?: React.ReactNode;
  hero?: boolean;
  /** Light gray background on mobile (screens with white cards on top, like Receive). */
  surface?: boolean;
  /**
   * Mobile: `small` = small centered title in the header; `large` = large title below
   * (choosing screens, like Send money); `none` = the content brings its own title.
   */
  mobileTitle?: 'small' | 'large' | 'none';
  /** Mobile: replaces the small title in the center (e.g. the chosen recipient). */
  center?: React.ReactNode;
  /** Mobile: at the right of the header (e.g. "$280.06 available"). If not passed, the close button goes there. */
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  // Flow column: full width on mobile, 560 px on tablet and 600 px on desktop.
  const col = 'px-5 md:px-[max(1.25rem,calc((100%-560px)/2))] lg:px-[max(2.5rem,calc((100%-600px)/2))]';
  const ref = useDialog<HTMLDivElement>(onClose, !disabled);

  if (hero) {
    return (
      // Blue for the wait; the success screen brings its own white background and covers it entirely.
      <div ref={ref} tabIndex={-1} className="fixed inset-0 lg:left-64 z-50 flex bg-hero outline-none" role="dialog" aria-modal aria-label={title}>
        <div className="relative flex h-full w-full flex-col overflow-y-auto">{children}</div>
        {overlay}
      </div>
    );
  }

  // On the gray background (surface) the button is white; otherwise, light gray on white.
  const btn = `lg:!h-11 lg:!w-11 lg:border lg:border-line-strong lg:bg-white ${surface ? '!bg-white' : ''}`;
  const closeBtn = (
    <IconButton label="Close" onClick={onClose} disabled={disabled} className={btn}>
      <CloseIcon className="w-[18px] h-[18px]" strokeWidth={2} />
    </IconButton>
  );

  return (
    // White background on desktop too: on the app's gray, the design's light-gray blocks were indistinguishable.
    <div ref={ref} tabIndex={-1} className={`fixed inset-0 lg:left-64 z-50 flex justify-center outline-none ${surface ? 'bg-surface lg:bg-canvas' : 'bg-white'}`} role="dialog" aria-modal aria-label={title}>
      <div className={`relative flex h-full w-full flex-col lg:overflow-y-auto lg:bg-transparent ${surface ? 'bg-surface' : 'bg-white'}`}>
        <header className="flex min-h-14 items-center justify-between gap-3 px-5 pt-safe pb-2 lg:justify-start lg:gap-4 lg:px-10 lg:pt-7 lg:pb-2">
          {/* Mobile: no "back", the X goes on the left (first screens of a flow). */}
          {onBack ? (
            <IconButton label="Back" onClick={onBack} disabled={disabled} className={btn}>
              <BackIcon className="w-[18px] h-[18px]" strokeWidth={2} />
            </IconButton>
          ) : (
            <span className="lg:hidden">{closeBtn}</span>
          )}
          <div className="flex min-w-0 flex-1 justify-center lg:hidden">
            {center ??
              (mobileTitle === 'small' ? (
                <div className="min-w-0 text-center">
                  <h1 className="truncate text-base font-semibold text-ink">{title}</h1>
                  {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
                </div>
              ) : null)}
          </div>
          <div className="hidden min-w-0 flex-1 lg:block">
            <h1 className="truncate text-heading font-semibold leading-tight tracking-[-0.03em] text-ink">{title}</h1>
            {subtitle && <p className="truncate text-sm text-muted lg:mt-0.5">{subtitle}</p>}
          </div>
          <span className="flex shrink-0 justify-end lg:hidden">{aside ?? (onBack ? closeBtn : <span className="w-11" />)}</span>
          <span className="hidden lg:inline-flex">{closeBtn}</span>
        </header>

        {progress && <ProgressBar current={progress[0]} total={progress[1]} className={`pt-3 ${col}`} />}

        {mobileTitle === 'large' && (
          <div className={`pt-5 lg:hidden ${col}`}>
            <h1 className="text-page font-semibold leading-[1.05] tracking-[-0.035em] text-ink">{title}</h1>
          </div>
        )}

        <div className={`flex flex-1 flex-col overflow-y-auto pt-6 pb-4 lg:flex-none lg:overflow-visible lg:pt-8 lg:pb-6 ${col}`}>{children}</div>

        {footer && <footer className={`bg-white pt-3 pb-safe lg:bg-transparent lg:pt-2 lg:pb-12 ${col}`}>{footer}</footer>}

        {overlay}
      </div>
    </div>
  );
}

/** "$280.06 available": the balance shown at the top in flows that move money. */
export function AvailableBalance({ balance }: { balance: string | null }) {
  if (balance === null) return null;
  const v = Number(balance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <span className="text-meta font-medium text-muted tabular-nums">${v} available</span>;
}

/** USDC logo (blue circle with the sign). */
export function UsdcLogo({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <span className={`${className} rounded-full bg-hero flex items-center justify-center shrink-0`} aria-hidden>
      <svg viewBox="0 0 24 24" className="w-3/5 h-3/5" fill="none" stroke="white" strokeWidth={2.2} strokeLinecap="round">
        <path d="M15 8.5c-.6-1-1.7-1.5-3-1.5-1.9 0-3 1-3 2.3 0 3 6 1.7 6 4.8 0 1.3-1.2 2.4-3 2.4-1.4 0-2.6-.6-3.1-1.6M12 5v2M12 17v2" />
      </svg>
    </span>
  );
}

/** Initials from an email (for the recipient's avatar). */
export function initialsOf(email: string) {
  return (
    email
      .split('@')[0]
      .split(/[._-]+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?'
  );
}
