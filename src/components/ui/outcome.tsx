'use client';

import { useState } from 'react';
import { Button } from './button';
import { AlertIcon, CheckIcon, ClockIcon, CloseIcon, DownloadIcon, ExternalIcon } from './icons';
import { StatusSteps, type Step } from './progress';

/**
 * Pantallas de resultado de un movimiento de plata (spec 006, regla 5 y 8):
 * - `WaitingScreen`: azul, ruedita, 3 pasos y "Close" (la operación sigue sola).
 * - `DoneScreen`: azul con el comprobante en forma de ticket, Done y Download receipt.
 * - `NoticeScreen`: blanco, para demorado / falló / cancelado, diciendo siempre si se movió plata.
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
    <div className="relative flex min-h-full flex-1 flex-col overflow-hidden bg-hero px-5 pb-8 text-white">
      <HeroRings />
      <section className="relative mx-auto flex w-full max-w-[400px] flex-col items-center pt-24 text-center" aria-live="polite">
        <svg role="img" aria-label="In progress" className="animate-spin" width="88" height="88" viewBox="0 0 96 96" fill="none">
          <circle cx="48" cy="48" r="44" stroke="rgba(255,255,255,0.18)" strokeWidth="6" />
          <path d="M48 4a44 44 0 0 1 44 44" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" />
        </svg>
        <h2 className="mt-8 text-[36px] font-semibold leading-none tracking-[-0.045em] tabular-nums">{title}</h2>
        {subtitle && <p className="mt-3.5 text-base leading-relaxed text-white/80">{subtitle}</p>}
        <div className="mt-9 w-full text-left">
          <StatusSteps steps={steps} />
        </div>
      </section>
      {onClose && (
        <div className="relative mx-auto mt-auto flex w-full max-w-[400px] flex-col items-center gap-2.5 pt-10">
          <span className="text-[13px] text-white/75">{closeHint}</span>
          <Button variant="onHeroGhost" className="w-full" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}

export type TicketRow = { label: string; value: string; tone?: 'positive'; mono?: boolean; copy?: string; href?: string };

/** Comprobante con forma de ticket: monto arriba, línea punteada con muescas, detalle abajo. */
export function ReceiptTicket({ label, amount, unit, pill, rows }: { label: string; amount: string; unit: string; pill?: string; rows: TicketRow[] }) {
  return (
    <article className="b-ticket relative rounded-3xl bg-white text-ink shadow-dialog">
      <div className="flex flex-col items-center px-[22px] pb-[18px] pt-5 text-center">
        <span className="text-[13px] font-semibold text-muted">{label}</span>
        <span className="mt-1.5 text-[44px] font-semibold leading-none tracking-[-0.05em] tabular-nums">{amount}</span>
        <span className="mt-1.5 text-[13px] font-bold tracking-[0.06em] text-hero">{unit}</span>
        {pill && <span className="mt-3 rounded-full bg-amber-tint px-2.5 py-1 text-xs font-semibold text-amber">{pill}</span>}
      </div>
      <div aria-hidden className="relative mx-[18px] h-0 border-t-2 border-dashed border-line-strong">
        <span className="absolute -left-8 -top-[13px] h-6 w-6 rounded-full bg-hero" />
        <span className="absolute -right-8 -top-[13px] h-6 w-6 rounded-full bg-hero" />
      </div>
      <dl className="flex flex-col px-[22px] pb-3 pt-2">
        {rows.map((r) => (
          <TicketLine key={r.label} row={r} />
        ))}
      </dl>
    </article>
  );
}

function TicketLine({ row }: { row: TicketRow }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <dt className="text-sm text-muted">{row.label}</dt>
      <dd className={`flex min-w-0 items-center gap-2 text-right text-sm font-semibold tabular-nums ${row.tone === 'positive' ? 'text-positive' : ''} ${row.mono ? 'font-mono' : ''}`}>
        {row.href ? (
          // min-h-11 con margen negativo: área táctil de 44 px sin agrandar la fila.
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
                /* El portapapeles puede no estar disponible: no es un error para el usuario. */
              }
            }}
            // La píldora se ve de 26 px, pero el área que se toca mide 46 px (mínimo táctil de 44 px).
            className="-my-2.5 shrink-0 py-2.5"
          >
            <span className="flex h-[26px] items-center rounded-full bg-surface px-2.5 text-xs font-semibold text-ink">{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
      </dd>
    </div>
  );
}

export function DoneScreen({
  title,
  subtitle,
  ticket,
  onDone,
  onDownload,
  downloading = false,
  downloadError,
}: {
  title: string;
  subtitle?: string;
  ticket: React.ComponentProps<typeof ReceiptTicket>;
  onDone: () => void;
  onDownload?: () => void;
  downloading?: boolean;
  downloadError?: string | null;
}) {
  return (
    <div className="relative flex min-h-full flex-1 flex-col overflow-hidden bg-hero px-5 pb-8 text-white">
      <HeroRings cy={100} />
      <div className="relative mx-auto flex w-full max-w-[420px] flex-1 flex-col">
        <section className="flex items-center gap-3.5 pt-16">
          <span className="b-pop flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-white text-hero shadow-[0_14px_28px_-12px_rgba(5,14,35,0.6)]">
            <CheckIcon className="w-[26px] h-[26px]" strokeWidth={3} />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-[26px] font-semibold tracking-[-0.03em]">{title}</h2>
            {subtitle && <span className="truncate text-sm text-white/80">{subtitle}</span>}
          </span>
        </section>
        <div className="mt-6">
          <ReceiptTicket {...ticket} />
        </div>
        <div className="mt-auto flex flex-col gap-1.5 pt-8">
          <Button variant="onHero" onClick={onDone} className="w-full">
            Done
          </Button>
          {onDownload && (
            <Button variant="ghost" size="md" busy={downloading} onClick={onDownload} className="w-full !text-white hover:!bg-white/10">
              {!downloading && <DownloadIcon className="w-[18px] h-[18px]" />}
              {downloading ? 'Preparing receipt…' : 'Download receipt'}
            </Button>
          )}
          {downloadError && <p className="text-center text-xs text-white/85">{downloadError}</p>}
        </div>
      </div>
    </div>
  );
}

/** Capa blanca con ruedita para esperas cortas del servidor dentro de un flujo ("Checking your order…"). */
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
  /** false → "No money was moved"; true → se explica en `body`; undefined → no se dice nada. */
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
        <h2 className="mt-7 text-[28px] font-semibold leading-tight tracking-[-0.03em] text-balance">{title}</h2>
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
