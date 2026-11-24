/**
 * Lógica de presentación de la Actividad (spec 006): estados en palabras simples, filtros,
 * agrupado por día y qué movimientos tienen comprobante PDF. Sin React, para poder probarla.
 */
import { formatCop } from '@/lib/format';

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
  /** Retiros: lo que recibió el destinatario y la tasa (`approx` si es la cotización). */
  received?: { amount: string; unit: 'COP' | 'MXN'; approx: boolean; rate: string | null };
};

export type StatusTone = 'pending' | 'done' | 'danger';

const STATUS: Record<ActivityItem['status'], { label: string; tone: StatusTone }> = {
  pending: { label: 'Pending', tone: 'pending' },
  processing: { label: 'Processing', tone: 'pending' },
  confirmed: { label: 'Completed', tone: 'done' },
  // El proveedor simulado no confirma la entrega: el valor de la API se mantiene, la pantalla dice "Sent"
  // (decir "Completed" afirmaría que los pesos llegaron, y eso no se sabe).
  sent_sandbox: { label: 'Sent', tone: 'done' },
  // Una sola palabra para "terminado y confirmado" en todos los flujos (antes México decía "Delivered").
  delivered: { label: 'Completed', tone: 'done' },
  failed: { label: 'Failed', tone: 'danger' },
};

/**
 * Estado para mostrar. Si la operación sigue en curso pero el servidor la marcó demorada o en revisión
 * (lo agrega a la descripción: " · delayed", " · in review"), se usa el patrón "demorado" (spec 006, regla 8).
 */
export function activityStatus(status: ActivityItem['status'], description = ''): { label: string; tone: StatusTone } {
  if (status === 'pending' || status === 'processing') {
    if (/· delayed\b/.test(description)) return { label: 'Taking longer than usual', tone: 'pending' };
    if (/· in review\b/.test(description)) return { label: 'In review', tone: 'pending' };
  }
  return STATUS[status];
}

/**
 * Si algo falló, qué pasó con la plata (criterio 7). Solo lo que se sabe con certeza; si no, nada:
 * - Envío de USDC (`tr_`): queda failed solo si revirtió o si el contrato confirma que la autorización
 *   no se usó → no salió plata.
 * - Salida sin transacción en la red (tarjeta rechazada, retiro sin depósito) → no salió plata.
 * - Entrada fallida sin transacción (y sin reembolso ni contracargo) → no entró USDC.
 * Una salida con hash no prueba nada: el servidor guarda el hash aunque el depósito haya revertido
 * (retiros, retiros a México, compras con tarjeta no cobradas), así que ahí no se afirma nada.
 */
export function moneyNote(item: ActivityItem): { moved: false; text: string } | null {
  if (item.status !== 'failed') return null;
  if (item.type === 'deposit') {
    // Una compra reembolsada o con contracargo pudo tener el reenvío ya transmitido (sin hash confirmado
    // todavía): no hay certeza. Una compra `failed` sin esas notas falló antes de pagarse: nunca hubo reenvío.
    if (item.txHash || /· (refunded|charged back)\b/.test(item.description)) return null;
    return { moved: false, text: 'No USDC was added to your wallet.' };
  }
  if (item.id.startsWith('tr_') || !item.txHash) return { moved: false, text: 'No money left your wallet.' };
  return null;
}

/** Referencia corta: el id de la operación sin su prefijo (`card_refund_…`, `buy_…`), 8 caracteres. */
export function shortReference(id: string) {
  return (id.split('_').pop() ?? id).slice(0, 8).toUpperCase();
}

/**
 * Título de un movimiento como en el lienzo ("Added with card", "Sent to bank · Colombia", "Sent USDC").
 * Si la API trae su propio título (ej. "Card purchase"), manda ese.
 */
export function activityTitle(item: ActivityItem): string {
  if (item.title) return item.title;
  const prefix = item.id.split('_')[0];
  if (prefix === 'buy') return 'Added with card';
  if (prefix === 'mx') return 'Withdrawal to Mexico';
  if (prefix === 'wd') return item.type === 'transfer' ? 'Sent to bank · Colombia' : 'Cash-out deposit';
  if (prefix === 'tr') return item.type === 'transfer' ? 'Sent USDC' : 'Received USDC';
  if (prefix === 'drip') return item.type === 'deposit' ? 'Faucet' : 'Faucet sent';
  return item.type === 'deposit' ? 'Money in' : 'Money out';
}

// Comienzos de descripción que repiten lo que ya dice el título de la fila (y con qué reemplazarlos).
const REPEATS_TITLE: [RegExp, string][] = [
  [/^Withdrawal · Mexico(?: · )?/, ''],
  [/^Bought with card(?: · )?/, ''],
  [/^Cash out to /, 'To '],
  [/^Sent to /, 'To '],
  [/^Received from /, 'From '],
];

/**
 * Subtítulo de una fila de actividad: solo lo que el título no dice, y la hora. Antes se leía
 * "Withdrawal to Mexico / Withdrawal · Mexico · card •••• 5119 · 2m ago" y la línea se cortaba.
 */
export function activitySubtitle(item: ActivityItem, when: string): string {
  let d = item.description.trim();
  if (d === activityTitle(item)) d = '';
  for (const [re, rep] of REPEATS_TITLE) {
    if (re.test(d)) {
      d = d.replace(re, rep);
      break;
    }
  }
  d = d ? d.charAt(0).toUpperCase() + d.slice(1) : '';
  return d ? `${d} · ${when}` : when;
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
 * Comprobante PDF del movimiento, si la API lo tiene: compras depositadas, envíos de USDC hechos por
 * el usuario, envíos a Colombia y retiros a México completados (las rutas devuelven 409 antes de eso).
 */
export function receiptFor(item: ActivityItem): { url: string; filename: string } | null {
  if (!DONE.has(item.status)) return null;
  const [prefix, ...rest] = item.id.split('_');
  const id = rest.join('_');
  const short = id.slice(0, 8);
  if (prefix === 'buy' && item.type === 'deposit') return { url: `/api/purchases/${id}/receipt`, filename: `purchase-receipt-${short}.pdf` };
  // Del lado del admin, `wd_` con tipo deposit es el depósito a la tesorería de otro usuario: sin comprobante.
  if (prefix === 'wd' && item.type === 'transfer') return { url: `/api/withdrawals/${id}/receipt`, filename: `transfer-receipt-${short}.pdf` };
  if (prefix === 'tr' && item.type === 'transfer') return { url: `/api/transfers/${id}/receipt`, filename: `usdc-receipt-${short}.pdf` };
  if (prefix === 'mx' && item.type === 'transfer') return { url: `/api/mx-withdrawals/${id}/receipt`, filename: `withdrawal-receipt-${short}.pdf` };
  return null;
}

/** Pesos recibidos y tasa listos para mostrar: "≈" mientras es una estimación, "=" cuando es el valor final. */
export function receivedView(r: NonNullable<ActivityItem['received']>): { amount: string; unit: string; rate: string | null } {
  const sign = r.approx ? '≈' : '=';
  return {
    amount: `${r.approx ? '≈ ' : ''}${formatCop(r.amount)}`,
    unit: r.unit,
    rate: r.rate ? `$1 ${sign} ${r.unit === 'COP' ? formatCop(r.rate) : r.rate} ${r.unit}` : null,
  };
}

/**
 * Pasos terminados con los mismos nombres que mostró el flujo (null: se usan los genéricos).
 * Colombia sin entrega confirmada (`sent_sandbox`) dice "Sent via Bre-B": "Delivered" afirmaría algo que no se sabe.
 */
export function finishedSteps(id: string, status?: ActivityItem['status']): string[] | null {
  const prefix = id.split('_')[0];
  if (prefix === 'wd') return ['Dollars sent', 'Converted to pesos', status === 'sent_sandbox' ? 'Sent via Bre-B' : 'Delivered via Bre-B'];
  if (prefix === 'mx') return ['Dollars sent to Transak', 'Transak processed it', 'Pesos sent to your card'];
  if (prefix === 'buy') return ['Payment approved', 'USDC received from Coinflow', 'In your wallet'];
  return null;
}
