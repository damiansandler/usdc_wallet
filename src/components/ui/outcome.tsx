'use client';

import { useState } from 'react';
import { Button } from './button';
import { animatedAmount } from '@/lib/ui/motion';
import { splitReceiptRows } from '@/lib/ui/receipt';
import { useTween } from './use-tween';
import { AlertIcon, BagIcon, BankIcon, CardIcon, CheckIcon, ChevronDownIcon, ClockIcon, CloseIcon, DownloadIcon, ExternalIcon, PersonIcon } from './icons';
import { StatusSteps, type Step } from './progress';

/**
 * Result screens for a money movement (spec 006, rules 5 and 8):
 * - `WaitingScreen`: blue (on desktop too, PM's request), spinner, 3 steps and "Close" (the operation continues on its own).
 * - `DoneScreen`: standard success screen (white, green check, amount, detail), Done and Download receipt.
 * On desktop (PM's request) both go on a light background: content centered in a limited width and the
 * buttons right below; full-screen blue they looked empty with the buttons far away at the bottom.
 * - `NoticeScreen`: white, for delayed / failed / canceled, always saying whether money moved.
 */

function HeroRings({ cy = 218 }: { cy?: number }) {
  return (
    <svg aria-hidden className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2" width="900" height="900" viewBox="0 0 900 900" fill="none">
      <g stroke="#FFFFFF" strokeOpacity="0.06">
        {[110, 170, 230, 290, 350, 410].map((r) => (
          <circle key={r} cx="450" cy={cy} r={r} />
        ))}
      </g>
    </svg>
  );
}

export function WaitingScreen({
  title,
  subtitle,
  steps,
  onClose,
  closeHint = 'You can close this. It keeps going and shows in Activity.',
}: {
  title: string;
  subtitle?: string;
  steps: Step[];
  onClose?: () => void;
  closeHint?: string;
}) {
  return (
    <div className="relative flex min-h-full flex-1 flex-col overflow-clip bg-hero px-5 pb-8 text-white">
      <HeroRings />
      <section className="relative mx-auto flex w-full max-w-[400px] flex-col items-center pt-24 text-center" aria-live="polite">
        <svg role="img" aria-label="In progress" className="animate-spin text-white" width="88" height="88" viewBox="0 0 96 96" fill="none">
          <circle cx="48" cy="48" r="44" stroke="currentColor" strokeOpacity="0.18" strokeWidth="6" />
          <path d="M48 4a44 44 0 0 1 44 44" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
        </svg>
        <h2 className="mt-8 text-page font-semibold leading-none tracking-[-0.045em] tabular-nums">{title}</h2>
        {subtitle && <p className="mt-3.5 text-base leading-relaxed text-white/80">{subtitle}</p>}
        <div className="mt-9 w-full text-left">
          <StatusSteps steps={steps} />
        </div>
      </section>
      {onClose && (
        <div className="relative mx-auto mt-auto flex w-full max-w-[400px] flex-col items-center gap-2.5 pt-10">
          <span className="text-meta text-white/75">{closeHint}</span>
          <Button variant="onHeroGhost" className="w-full" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}

export type TicketRow = { label: string; value: string; tone?: 'positive'; mono?: boolean; copy?: string; href?: string };

/** Receipt data each flow builds (the same as before: amount, unit, status and rows). */
export type Receipt = {
  /** What the amount represents ("You received", "They got about"…): kept for the screen reader. */
  label: string;
  amount: string;
  unit: string;
  /** The amount is an estimate (Colombia: the provider sets the rate at payment time): shown with "≈". */
  approx?: boolean;
  /** A status that isn't "completed" (e.g. "Not confirmed by Transak"): Status row with an amber label. */
  pill?: string;
  rows: TicketRow[];
};

export type DoneVia = 'card' | 'person' | 'bank' | 'store';
const VIA_ICON: Record<DoneVia, (p: { className?: string }) => React.ReactNode> = {
  card: (p) => <CardIcon {...p} />,
  person: (p) => <PersonIcon {...p} />,
  bank: (p) => <BankIcon {...p} />,
  store: (p) => <BagIcon {...p} />,
};

/**
 * Standard fintech success screen (canvas "Standard fintech success screen", approved by the PM):
 * white, green check with two halos, title, large amount, where it went, the detail in a card and Done.
 * Mobile: buttons at the bottom. Desktop: everything in a centered 440 px column, with the buttons below.
 */
export function DoneScreen({
  title,
  subtitle,
  via = 'card',
  ticket,
  onDone,
  onDownload,
  downloading = false,
  downloadError,
}: {
  title: string;
  subtitle?: string;
  via?: DoneVia;
  ticket: Receipt;
  onDone: () => void;
  onDownload?: () => void;
  downloading?: boolean;
  downloadError?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const { main, technical } = splitReceiptRows(ticket.rows);
  // Delight: the amount counts up to its value while the check draws (the money "arrives"). The buttons are
  // available from the first instant and the last frame is the exact text.
  const counting = useTween(1, 650);
  return (
    // flex-[1_0_auto]: the white grows with the content. With flex-1 it was as tall as the screen and, if the
    // receipt was taller, the end (with Done) ended up over the SheetFrame's blue and wasn't visible.
    <div className="on-light flex min-h-full flex-[1_0_auto] flex-col bg-white px-5 pb-safe pt-safe text-ink lg:pb-12 lg:pt-10">
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col lg:flex-none">
        <section className="flex flex-col items-center pt-12 text-center lg:pt-4" role="status">
          <span aria-hidden className="b-pop flex h-[104px] w-[104px] items-center justify-center rounded-full bg-[#F1F9F4]">
            <span className="flex h-20 w-20 items-center justify-center rounded-full bg-positive-tint">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-positive text-white shadow-[0_10px_22px_-10px_rgba(18,120,74,0.7)]">
                <CheckIcon className="check-draw w-[26px] h-[26px]" strokeWidth={3} />
              </span>
            </span>
          </span>
          <h2 className="mt-4 text-lead font-semibold text-body">{title}</h2>
          {/* The screen reader reads the final amount; the intermediate frames are visual only. */}
          <p className="sr-only">{`${ticket.label} ${ticket.approx ? 'about ' : ''}${ticket.amount} ${ticket.unit}`}</p>
          <p aria-hidden className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-amount font-semibold leading-none tracking-[-0.045em]">
              {ticket.approx && <span className="text-muted">≈ </span>}
              {animatedAmount(ticket.amount, counting)}
            </span>
            <span className="text-title font-semibold tracking-[-0.01em] text-muted">{ticket.unit}</span>
          </p>
          {subtitle && (
            <span className="mt-4 inline-flex max-w-full items-center gap-2.5 rounded-full bg-surface py-1.5 pl-1.5 pr-3.5">
              <span aria-hidden className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-white text-hero shadow-[0_1px_2px_rgba(12,18,32,0.08)]">
                {VIA_ICON[via]({ className: 'w-4 h-4' })}
              </span>
              <span className="truncate text-sm font-semibold tabular-nums">{subtitle}</span>
            </span>
          )}
        </section>

        <section className="mt-6 rounded-[22px] border border-line bg-white px-[18px] pb-0.5 pt-1.5 shadow-[0_1px_2px_rgba(12,18,32,0.03),0_12px_28px_-20px_rgba(12,18,32,0.18)] lg:px-5">
          <dl>
            {main.map((r) => (
              <DetailLine key={r.label} row={r} />
            ))}
            {ticket.pill && (
              <div className="flex items-center justify-between gap-4 py-[9px]">
                <dt className="text-copy text-muted">Status</dt>
                <dd className="inline-flex items-center gap-1.5 rounded-full bg-amber-tint px-2.5 py-1 text-meta font-semibold text-amber">
                  <ClockIcon className="w-3.5 h-3.5" strokeWidth={2.2} />
                  {ticket.pill}
                </dd>
              </div>
            )}
          </dl>
          {technical.length > 0 && (
            <div className="mt-1 border-t border-line">
              <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-12 w-full items-center justify-between text-sm font-semibold text-muted">
                Technical details
                <ChevronDownIcon className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={2.2} />
              </button>
              {open && (
                <dl className="pb-3">
                  {technical.map((r) => (
                    <DetailLine key={r.label} row={r} small />
                  ))}
                </dl>
              )}
            </div>
          )}
        </section>

        <div className="mt-auto flex flex-col gap-1 pt-8 lg:mt-0 lg:pt-6">
          <Button onClick={onDone} className="w-full">
            Done
          </Button>
          {onDownload && (
            <Button variant="ghost" size="md" busy={downloading} onClick={onDownload} className="w-full !text-hero">
              {!downloading && <DownloadIcon className="w-[18px] h-[18px]" />}
              {downloading ? 'Preparing receipt…' : 'Download receipt'}
            </Button>
          )}
          {downloadError && <p className="text-center text-xs text-muted">{downloadError}</p>}
        </div>
      </div>
    </div>
  );
}

/** Detail row: label on the left, value on the right (with link and "Copy" on the technical ones). */
function DetailLine({ row, small = false }: { row: TicketRow; small?: boolean }) {
  const [copied, setCopied] = useState(false);
  const text = small ? 'text-sm' : 'text-copy';
  return (
    <div className="flex items-center justify-between gap-4 py-[9px]">
      <dt className={`${text} text-muted`}>{row.label}</dt>
      <dd className={`flex min-w-0 items-center gap-2 text-right ${text} font-semibold tabular-nums ${row.tone === 'positive' ? 'text-positive' : ''}`}>
        {row.tone === 'positive' && <CheckIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={3} />}
        {row.href ? (
          // min-h-11 with negative margin: 44 px touch area without enlarging the row.
          <a href={row.href} target="_blank" rel="noopener noreferrer" className="-my-3 inline-flex min-h-11 items-center gap-1 truncate text-hero">
            {row.value}
            <ExternalIcon className="w-3.5 h-3.5" />
          </a>
        ) : (
          <span className="truncate">{row.value}</span>
        )}
        {row.copy && (
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(row.copy!);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              } catch {
                /* The clipboard may be unavailable: not an error for the user. */
              }
            }}
            // The pill looks 26 px, but the tappable area is 46 px (44 px touch minimum).
            className="-my-2.5 shrink-0 py-2.5"
          >
            <span className="flex h-[26px] items-center rounded-full bg-surface px-2.5 text-xs font-semibold text-ink">{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
      </dd>
    </div>
  );
}

/** White layer with spinner for short server waits inside a flow ("Checking your order…"). */
export function BusyOverlay({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-white/95 backdrop-blur-[2px]">
      <svg aria-hidden className="animate-spin" width="48" height="48" viewBox="0 0 48 48" fill="none">
        <circle cx="24" cy="24" r="20" stroke="#EDF0F5" strokeWidth="4" />
        <path d="M24 4a20 20 0 0 1 20 20" stroke="#1B4E9B" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <p className="text-base font-semibold text-ink">{label}…</p>
    </div>
  );
}

export type NoticeKind = 'delayed' | 'failed' | 'cancelled';

export function NoticeScreen({
  kind,
  title,
  body,
  moneyMoved,
  details,
  actions,
}: {
  kind: NoticeKind;
  title: string;
  body?: React.ReactNode;
  /** false → "No money was moved"; true → explained in `body`; undefined → nothing is said. */
  moneyMoved?: boolean;
  details?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const icon =
    kind === 'delayed' ? (
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-amber-tint text-amber">
        <ClockIcon className="w-[34px] h-[34px]" strokeWidth={2} />
      </span>
    ) : kind === 'failed' ? (
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-danger-tint text-danger">
        <AlertIcon className="w-[34px] h-[34px]" strokeWidth={2.2} />
      </span>
    ) : (
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-surface text-muted">
        <CloseIcon className="w-8 h-8" strokeWidth={2.2} />
      </span>
    );
  return (
    <div className="flex flex-1 flex-col">
      <section className="flex flex-col items-center pt-14 text-center" role={kind === 'failed' ? 'alert' : 'status'}>
        <span className="b-pop">{icon}</span>
        <h2 className="mt-7 text-heading font-semibold leading-tight tracking-[-0.03em] text-balance">{title}</h2>
        {body && <div className="mt-3 text-base leading-relaxed text-muted text-pretty">{body}</div>}
        {moneyMoved === false && (
          <span className="mt-4 inline-flex items-center gap-2 rounded-full bg-positive-tint px-3.5 py-2 text-sm font-semibold text-positive">
            <CheckIcon className="w-4 h-4" strokeWidth={2.6} />
            No money was moved
          </span>
        )}
      </section>
      {details && <div className="mt-8">{details}</div>}
      {actions && <div className="mt-auto flex flex-col gap-2.5 pt-8">{actions}</div>}
    </div>
  );
}
