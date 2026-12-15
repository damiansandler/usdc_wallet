'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/api';
import { activityStatus, activitySubtitle, activityTitle, filterActivity, finishedSteps, groupByDay, moneyNote, receiptFor, receivedView, shortReference, type ActivityFilter, type ActivityItem } from '@/lib/ui/activity';
import { SheetFrame } from '../sheet';
import { Button } from '../ui/button';
import { AlertIcon, ChevronRightIcon, CopyIcon, DepositIcon, DownloadIcon, ExternalIcon, ListIcon, SendIcon } from '../ui/icons';
import { StatusSteps, type Step } from '../ui/progress';
import { useReceiptDownload } from '../ui/use-receipt';

const EXPLORER = 'https://amoy.polygonscan.com';

/** Montos con al menos 2 decimales ("1" → "1.00") sin perder centavos de USDC ("0.000001"). */
const formatAmount = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const timeOf = (ts: number) => new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const dateTimeOf = (ts: number) => new Date(ts).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

function timeAgo(ts: number) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return 'Just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** Carga los movimientos; mientras haya alguno en curso se vuelve a pedir cada 4 s. */
function useActivity(limit: number, refreshKey: number) {
  const api = useApi();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api<{ items: ActivityItem[] }>(`/api/activity?limit=${limit}`)
        .then((r) => {
          if (cancelled) return;
          setItems(r.items);
          setError(false);
          if (r.items.some((i) => i.status === 'pending' || i.status === 'processing')) timer = setTimeout(load, 4000);
        })
        .catch(() => {
          if (cancelled) return;
          setError(true);
          timer = setTimeout(load, 8000); // a brief cut must not leave a movement "Pending" forever
        });
    load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [api, refreshKey, limit]);

  return { items, error };
}

const titleOf = activityTitle;

function ItemIcon({ item }: { item: ActivityItem }) {
  const st = activityStatus(item.status, item.description);
  if (st.tone === 'danger')
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-danger-tint text-danger">
        <AlertIcon className="w-5 h-5" strokeWidth={2.1} />
      </span>
    );
  // Lienzo: todos los íconos en un recuadro celeste con el azul de la marca.
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-tint text-hero">
      {item.type === 'deposit' ? <DepositIcon className="w-5 h-5" strokeWidth={2} /> : <SendIcon className="w-5 h-5" strokeWidth={2} />}
    </span>
  );
}

function Row({ item, when, onOpen }: { item: ActivityItem; when: string; onOpen: () => void }) {
  const st = activityStatus(item.status, item.description);
  const deposit = item.type === 'deposit';
  return (
    <li>
      <button type="button" onClick={onOpen} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-2xl px-2 py-3 text-left transition-colors hover:bg-surface">
        <ItemIcon item={item} />
        {/* Como el lienzo: detalle y cuándo a la izquierda; monto y estado (con su punto) a la derecha. */}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-copy font-semibold text-ink">{titleOf(item)}</span>
          <span className="truncate text-meta text-muted">
            {activitySubtitle(item, when)}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className={`text-copy font-semibold tabular-nums ${st.tone === 'danger' ? 'text-muted line-through' : deposit ? 'text-positive' : 'text-ink'}`}>
            {deposit ? '+' : '−'}${formatAmount(item.amountUsdc)}
          </span>
          <span className={`flex items-center gap-1.5 text-xs font-medium ${st.tone === 'danger' ? 'text-danger' : st.tone === 'pending' ? 'text-hero' : 'text-positive'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${st.tone === 'danger' ? 'bg-danger' : st.tone === 'pending' ? 'b-pulse bg-hero' : 'bg-positive'}`} />
            {st.label}
          </span>
        </span>
      </button>
    </li>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center py-10 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-muted">
        <ListIcon className="w-5 h-5" />
      </span>
      <p className="mt-3 text-copy font-semibold text-ink">{text}</p>
      <p className="mt-1 text-sm text-muted">Money you add, send or withdraw shows up here.</p>
    </div>
  );
}

/** Últimos movimientos en la Home. */
export function RecentActivity({ refreshKey }: { refreshKey: number }) {
  const { items, error } = useActivity(4, refreshKey);
  // El detalle toma la versión más nueva de la lista; si el movimiento ya no está en ella
  // (la Home muestra solo 4), sigue abierto con la última copia.
  const [opened, setOpened] = useState<ActivityItem | null>(null);
  const open = opened ? (items?.find((i) => i.id === opened.id) ?? opened) : null;
  return (
    // Celular: sin caja, sobre el fondo blanco (lienzo). Escritorio: en su tarjeta blanca.
    <section className="pt-3 lg:rounded-3xl lg:border lg:border-line lg:bg-white lg:px-7 lg:pb-3 lg:pt-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-[-0.02em] text-ink">Recent activity</h2>
        <Link href="/transactions" className="inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-hero">
          See all
          <ChevronRightIcon className="w-4 h-4" strokeWidth={2.2} />
        </Link>
      </div>
      {error && !items ? (
        <p className="py-4 text-sm text-danger">Could not load your activity. Try again.</p>
      ) : !items ? (
        <Skeleton rows={3} />
      ) : items.length === 0 ? (
        <Empty text="No activity yet" />
      ) : (
        <ul className="mt-1">
          {items.map((it) => (
            <Row key={it.id} item={it} when={timeAgo(it.createdAt)} onOpen={() => setOpened(it)} />
          ))}
        </ul>
      )}
      {open && <ActivityDetail item={open} onClose={() => setOpened(null)} />}
    </section>
  );
}

const FILTERS: { id: ActivityFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'in', label: 'Money in' },
  { id: 'out', label: 'Money out' },
];

/** Vista Activity: filtros y movimientos agrupados por día. */
export function ActivityView({ refreshKey }: { refreshKey: number }) {
  const { items, error } = useActivity(50, refreshKey);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [opened, setOpened] = useState<ActivityItem | null>(null);
  const open = opened ? (items?.find((i) => i.id === opened.id) ?? opened) : null;
  const groups = useMemo(() => (items ? groupByDay(filterActivity(items, filter)) : []), [items, filter]);

  return (
    <>
      <h1 className="text-page font-semibold leading-[1.05] tracking-[-0.035em] text-ink lg:text-heading lg:tracking-[-0.03em]">Activity</h1>
      <div role="tablist" aria-label="Filter activity" className="flex gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`h-11 rounded-full px-4 text-sm font-semibold transition-colors ${filter === f.id ? 'bg-ink text-white' : 'bg-surface text-ink hover:bg-line lg:border lg:border-line-strong lg:bg-white lg:hover:bg-surface'}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {/* Celular: la lista va directo sobre el fondo blanco (lienzo); escritorio: en su tarjeta. */}
      <section className="lg:rounded-3xl lg:border lg:border-line lg:bg-white lg:px-7 lg:py-2">
        {error && !items ? (
          <p className="py-4 text-sm text-danger">Could not load your activity. Try again.</p>
        ) : !items ? (
          <Skeleton rows={5} />
        ) : groups.length === 0 ? (
          <Empty text={filter === 'all' ? 'No activity yet' : 'Nothing here yet'} />
        ) : (
          groups.map((g) => (
            <div key={g.key} className="py-2">
              <h2 className="pt-2 text-meta font-semibold text-muted">{g.label}</h2>
              <ul>
                {g.items.map((it) => (
                  <Row key={it.id} item={it} when={timeOf(it.createdAt)} onOpen={() => setOpened(it)} />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
      {open && <ActivityDetail item={open} onClose={() => setOpened(null)} />}
    </>
  );
}

function Skeleton({ rows }: { rows: number }) {
  return (
    <ul aria-busy aria-label="Loading activity" className="mt-1">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 py-3">
          <span className="h-11 w-11 rounded-2xl bg-surface b-shimmer" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 w-32 rounded-full bg-surface b-shimmer" />
            <span className="h-3 w-48 rounded-full bg-surface b-shimmer" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Línea de tiempo simple a partir del estado (la API no guarda la hora de cada paso). */
function timeline(item: ActivityItem): Step[] {
  const st = activityStatus(item.status, item.description);
  const first = item.type === 'deposit' ? 'Started' : 'Submitted';
  if (st.tone === 'danger') return [{ label: first, state: 'done' }, { label: 'Failed', state: 'failed' }];
  if (st.tone === 'pending') return [{ label: first, state: 'done' }, { label: st.label, state: 'active' }, { label: 'Completed', state: 'todo' }];
  // Terminado: los mismos nombres de pasos que mostró el flujo (Colombia, México, Add money) cuando los hay.
  const named = finishedSteps(item.id, item.status);
  if (named) return named.map((label) => ({ label, state: 'done' as const }));
  return [{ label: first, state: 'done' }, { label: 'Processed', state: 'done' }, { label: st.label, state: 'done' }];
}

/** Detalle de un movimiento: monto, estado, línea de tiempo, datos técnicos y comprobante. */
export function ActivityDetail({ item, onClose }: { item: ActivityItem; onClose: () => void }) {
  const st = activityStatus(item.status, item.description);
  const note = moneyNote(item);
  const receipt = receiptFor(item);
  const { download, downloading, error } = useReceiptDownload();
  const [copied, setCopied] = useState(false);
  const deposit = item.type === 'deposit';
  const pill = st.tone === 'danger' ? 'bg-danger-tint text-danger' : st.tone === 'pending' ? 'bg-amber-tint text-amber' : 'bg-positive-tint text-positive';
  // Retiros: el titular es lo que recibió el destinatario (pesos), como en la pantalla de éxito. Si falló, los dólares.
  const got = item.received && st.tone !== 'danger' ? receivedView(item.received) : null;
  const usd = `${deposit ? '+' : '−'}$${formatAmount(item.amountUsdc)}`;

  return (
    <SheetFrame
      title={titleOf(item)}
      onClose={onClose}
      footer={
        receipt ? (
          <div className="flex flex-col gap-1.5">
            <Button variant="secondary" busy={downloading} onClick={() => download(receipt.url, receipt.filename)} className="w-full">
              {!downloading && <DownloadIcon className="w-[18px] h-[18px]" />}
              {downloading ? 'Preparing receipt…' : 'Download receipt'}
            </Button>
            {error && <p className="text-center text-meta text-danger">{error}</p>}
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col items-center text-center">
        <ItemIcon item={item} />
        <p className="mt-4 flex items-baseline gap-2 tabular-nums">
          <span className={`text-amount font-semibold leading-none tracking-[-0.045em] ${st.tone === 'danger' ? 'text-muted' : 'text-ink'}`}>{got ? got.amount : usd}</span>
          <span className="text-title font-semibold tracking-[-0.01em] text-muted">{got ? got.unit : 'USDC'}</span>
        </p>
        {got && <p className="mt-2 text-sm text-muted tabular-nums">{usd} from your balance</p>}
        <span className={`mt-3 rounded-full px-3 py-1 text-meta font-semibold ${pill}`}>{st.label}</span>
        {note && (
          <p className="mt-3 text-sm font-semibold text-positive" role="status">
            {note.text}
          </p>
        )}
      </div>

      <div className="mt-8">
        <StatusSteps steps={timeline(item)} tone="light" />
      </div>

      {/* Mismo bloque que la pantalla de éxito: tarjeta blanca con borde fino y sombra muy suave. */}
      <dl className="mt-6 rounded-[22px] border border-line bg-white px-[18px] py-1.5 shadow-[0_1px_2px_rgba(12,18,32,0.03),0_12px_28px_-20px_rgba(12,18,32,0.18)]">
        {got && <Detail label="You sent" value={`$${formatAmount(item.amountUsdc)}`} />}
        {got?.rate && <Detail label="Rate" value={got.rate} />}
        <Detail label="Details" value={item.description} />
        <Detail label="Date" value={dateTimeOf(item.createdAt)} />
        <Detail label="Reference" value={shortReference(item.id)} mono />
      </dl>

      {item.txHash && (
        // Regla 7 del spec: el hash y el explorador van dentro de "Technical details".
        <details className="mt-4 rounded-3xl border border-line bg-white px-5">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-sm font-semibold text-ink">
            Technical details
            <ChevronRightIcon className="w-4 h-4 text-muted" strokeWidth={2.2} />
          </summary>
          <dl className="border-t border-line">
          <div className="flex items-center justify-between gap-4 py-3.5">
            <dt className="text-sm text-muted">Transaction</dt>
            <dd className="flex items-center gap-1">
              <a href={`${EXPLORER}/tx/${item.txHash}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-mono text-sm font-semibold text-hero">
                {item.txHash.slice(0, 6)}…{item.txHash.slice(-4)}
                <ExternalIcon className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                aria-label="Copy transaction hash"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(item.txHash!);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* sin portapapeles: no es un error para el usuario */
                  }
                }}
                className="flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-ink"
              >
                {copied ? <span className="text-xs font-semibold text-positive">Copied</span> : <CopyIcon className="w-4 h-4" />}
              </button>
            </dd>
          </div>
          </dl>
        </details>
      )}
    </SheetFrame>
  );
}

function Detail({ label, value }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6 py-[9px]">
      <dt className="shrink-0 text-copy text-muted">{label}</dt>
      <dd className="text-right text-copy font-semibold tabular-nums text-ink">{value}</dd>
    </div>
  );
}
