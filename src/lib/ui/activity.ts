/**
 * Lógica de presentación de la Actividad (spec 006): estados en palabras simples, filtros,
 * agrupado por día y qué movimientos tienen comprobante PDF. Sin React, para poder probarla.
 */

/** Un movimiento tal como lo devuelve `GET /api/activity` (contrato en src/server/activity.ts). */
export type ActivityItem = {
  id: string;
  type: 'deposit' | 'transfer';
  amountUsdc: string;
  status: 'pending' | 'confirmed' | 'processing' | 'sent_sandbox' | 'delivered' | 'failed';
  description: string;
  title?: string;
  txHash: string | null;
  createdAt: number;
};

export type StatusTone = 'pending' | 'done' | 'danger';

const STATUS: Record<ActivityItem['status'], { label: string; tone: StatusTone }> = {
  pending: { label: 'Pending', tone: 'pending' },
  processing: { label: 'Processing', tone: 'pending' },
  confirmed: { label: 'Completed', tone: 'done' },
  // El proveedor simulado no confirma la entrega: el valor de la API se mantiene, la pantalla dice "Sent".
  sent_sandbox: { label: 'Sent', tone: 'done' },
  delivered: { label: 'Delivered', tone: 'done' },
  failed: { label: 'Failed', tone: 'danger' },
};

export function activityStatus(status: ActivityItem['status']) {
  return STATUS[status];
}

export type ActivityFilter = 'all' | 'in' | 'out';

export function filterActivity(items: ActivityItem[], filter: ActivityFilter) {
  if (filter === 'all') return items;
  return items.filter((i) => (filter === 'in' ? i.type === 'deposit' : i.type === 'transfer'));
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Agrupa por día local, manteniendo el orden que trae la API (más nuevo primero). */
export function groupByDay(items: ActivityItem[], now = new Date()) {
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const groups: { key: string; label: string; items: ActivityItem[] }[] = [];
  for (const it of items) {
    const d = new Date(it.createdAt);
    const key = dayKey(d);
    let group = groups.find((g) => g.key === key);
    if (!group) {
      const label = key === today ? 'Today' : key === yesterday ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      group = { key, label, items: [] };
      groups.push(group);
    }
    group.items.push(it);
  }
  return groups;
}

const DONE = new Set<ActivityItem['status']>(['confirmed', 'sent_sandbox', 'delivered']);

/**
 * Comprobante PDF del movimiento, si la API lo tiene: compras depositadas, envíos a Colombia y
 * retiros a México completados (las rutas devuelven 409 antes de eso).
 */
export function receiptFor(item: ActivityItem): { url: string; filename: string } | null {
  if (!DONE.has(item.status)) return null;
  const [prefix, ...rest] = item.id.split('_');
  const id = rest.join('_');
  const short = id.slice(0, 8);
  if (prefix === 'buy' && item.type === 'deposit') return { url: `/api/purchases/${id}/receipt`, filename: `purchase-receipt-${short}.pdf` };
  // Del lado del admin, `wd_` con tipo deposit es el depósito a la tesorería de otro usuario: sin comprobante.
  if (prefix === 'wd' && item.type === 'transfer') return { url: `/api/withdrawals/${id}/receipt`, filename: `transfer-receipt-${short}.pdf` };
  if (prefix === 'mx' && item.type === 'transfer') return { url: `/api/mx-withdrawals/${id}/receipt`, filename: `withdrawal-receipt-${short}.pdf` };
  return null;
}
