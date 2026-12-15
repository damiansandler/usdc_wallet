/**
 * Presentation logic for Activity (spec 006): statuses in plain words, filters,
 * grouping by day and which transactions have a PDF receipt. No React, so it can be tested.
 */
import { formatCop } from '@/lib/format';

/** A transaction as `GET /api/activity` returns it (contract in src/server/activity.ts). */
export type ActivityItem = {
  id: string;
  type: 'deposit' | 'transfer';
  amountUsdc: string;
  status: 'pending' | 'confirmed' | 'processing' | 'sent_sandbox' | 'delivered' | 'failed';
  description: string;
  title?: string;
  txHash: string | null;
  createdAt: number;
  /** Withdrawals: what the recipient received and the rate (`approx` if it is an estimate). */
  received?: { amount: string; unit: 'COP' | 'MXN'; approx: boolean; rate: string | null };
};

export type StatusTone = 'pending' | 'done' | 'danger';

const STATUS: Record<ActivityItem['status'], { label: string; tone: StatusTone }> = {
  pending: { label: 'Pending', tone: 'pending' },
  processing: { label: 'Processing', tone: 'pending' },
  confirmed: { label: 'Completed', tone: 'done' },
  // The simulated provider doesn't confirm delivery: the API value is kept, the screen says "Sent"
  // (saying "Completed" would claim the pesos arrived, and that isn't known).
  sent_sandbox: { label: 'Sent', tone: 'done' },
  // A single word for "finished and confirmed" in all flows (before, Mexico said "Delivered").
  delivered: { label: 'Completed', tone: 'done' },
  failed: { label: 'Failed', tone: 'danger' },
};

/**
 * Status for display. If the operation is still in progress but the server marked it delayed or under review
 * (it appends this to the description: " · delayed", " · in review"), the "delayed" pattern is used (spec 006, rule 8).
 */
export function activityStatus(status: ActivityItem['status'], description = ''): { label: string; tone: StatusTone } {
  if (status === 'pending' || status === 'processing') {
    if (/· delayed\b/.test(description)) return { label: 'Taking longer than usual', tone: 'pending' };
    if (/· in review\b/.test(description)) return { label: 'In review', tone: 'pending' };
  }
  return STATUS[status];
}

/**
 * If something failed, what happened to the money (criterion 7). Only what is known for certain; otherwise nothing:
 * - USDC send (`tr_`): becomes failed only if it reverted or the contract confirms the authorization
 *   wasn't used → no money left.
 * - Outflow with no on-chain transaction (declined card, withdrawal without a deposit) → no money left.
 * - Failed inflow with no transaction (and no refund or chargeback) → no USDC came in.
 * An outflow with a hash proves nothing: the server stores the hash even if the deposit reverted
 * (withdrawals, withdrawals to Mexico, uncharged card purchases), so nothing is asserted there.
 */
export function moneyNote(item: ActivityItem): { moved: false; text: string } | null {
  if (item.status !== 'failed') return null;
  if (item.type === 'deposit') {
    // A refunded or charged-back purchase may have had its forward already broadcast (no confirmed hash
    // yet): there is no certainty. A `failed` purchase without those notes failed before being paid: there was never a forward.
    if (item.txHash || /· (refunded|charged back)\b/.test(item.description)) return null;
    return { moved: false, text: 'No USDC was added to your wallet.' };
  }
  if (item.id.startsWith('tr_') || !item.txHash) return { moved: false, text: 'No money left your wallet.' };
  return null;
}

/** Short reference: the operation id without its prefix (`card_refund_…`, `buy_…`), 8 characters. */
export function shortReference(id: string) {
  return (id.split('_').pop() ?? id).slice(0, 8).toUpperCase();
}

/**
 * Title of a transaction as on the canvas ("Added with card", "Sent to bank · Colombia", "Sent USDC").
 * If the API brings its own title (e.g. "Card purchase"), that one wins.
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

// Description beginnings that repeat what the row's title already says (and what to replace them with).
const REPEATS_TITLE: [RegExp, string][] = [
  [/^Withdrawal · Mexico(?: · )?/, ''],
  [/^Bought with card(?: · )?/, ''],
  [/^Cash out to /, 'To '],
  [/^Sent to /, 'To '],
  [/^Received from /, 'From '],
];

/**
 * Subtitle of an activity row: only what the title doesn't say, and the time. It used to read
 * "Withdrawal to Mexico / Withdrawal · Mexico · card •••• 5119 · 2m ago" and the line got cut.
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

/** Groups by local day, keeping the order the API brings (newest first). */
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
 * PDF receipt of the transaction, if the API has one: deposited purchases, USDC sends made by
 * the user, sends to Colombia and completed withdrawals to Mexico (the routes return 409 before that).
 */
export function receiptFor(item: ActivityItem): { url: string; filename: string } | null {
  if (!DONE.has(item.status)) return null;
  const [prefix, ...rest] = item.id.split('_');
  const id = rest.join('_');
  const short = id.slice(0, 8);
  if (prefix === 'buy' && item.type === 'deposit') return { url: `/api/purchases/${id}/receipt`, filename: `purchase-receipt-${short}.pdf` };
  // On the admin side, `wd_` with type deposit is another user's deposit to the treasury: no receipt.
  if (prefix === 'wd' && item.type === 'transfer') return { url: `/api/withdrawals/${id}/receipt`, filename: `transfer-receipt-${short}.pdf` };
  if (prefix === 'tr' && item.type === 'transfer') return { url: `/api/transfers/${id}/receipt`, filename: `usdc-receipt-${short}.pdf` };
  if (prefix === 'mx' && item.type === 'transfer') return { url: `/api/mx-withdrawals/${id}/receipt`, filename: `withdrawal-receipt-${short}.pdf` };
  return null;
}

/** Pesos received and rate ready to show: "≈" while it is an estimate, "=" once it is the final value. */
export function receivedView(r: NonNullable<ActivityItem['received']>): { amount: string; unit: string; rate: string | null } {
  const sign = r.approx ? '≈' : '=';
  return {
    amount: `${r.approx ? '≈ ' : ''}${formatCop(r.amount)}`,
    unit: r.unit,
    rate: r.rate ? `$1 ${sign} ${r.unit === 'COP' ? formatCop(r.rate) : r.rate} ${r.unit}` : null,
  };
}

/**
 * Finished steps with the same names the flow showed (null: the generic ones are used).
 * Colombia without confirmed delivery (`sent_sandbox`) says "Sent via Bre-B": "Delivered" would claim something unknown.
 */
export function finishedSteps(id: string, status?: ActivityItem['status']): string[] | null {
  const prefix = id.split('_')[0];
  if (prefix === 'wd') return ['Dollars sent', 'Converted to pesos', status === 'sent_sandbox' ? 'Sent via Bre-B' : 'Delivered via Bre-B'];
  if (prefix === 'mx') return ['Dollars sent to Transak', 'Transak processed it', 'Pesos sent to your card'];
  if (prefix === 'buy') return ['Payment approved', 'USDC received from Coinflow', 'In your wallet'];
  return null;
}
