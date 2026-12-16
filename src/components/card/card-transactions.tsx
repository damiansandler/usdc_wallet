'use client';

import { useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { BagIcon, ChevronRightIcon } from '../ui/icons';
import { formatMoney, type CardPayment } from './types';

const PAYMENT_LABEL: Record<CardPayment['status'], string> = {
  created: 'Waiting for signature',
  signed: 'Checking…',
  declined: 'Declined',
  approved: 'Approved · collecting',
  collecting: 'Approved · collecting',
  collected: 'Approved',
  not_collected: 'Not collected',
  expired: 'Expired',
};

export function CardTransactions({
  payments,
  onRefunded,
  setError,
  onPurchase,
}: {
  payments: CardPayment[];
  onRefunded: () => Promise<void>;
  setError: (e: string | null) => void;
  onPurchase?: () => void;
}) {
  const api = useApi();
  const [busy, setBusy] = useState<string | null>(null);
  const shown = payments.filter((p) => p.status !== 'created' && p.status !== 'expired');
  const refund = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await api(`/api/card/payments/${id}/refund`, { method: 'POST' });
      await onRefunded();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The refund could not be started.');
    } finally {
      setBusy(null);
    }
  };
  return (
    // Mobile: no box, like the activity list; desktop: in its white card.
    <section id="card-transactions" className="pt-2 lg:rounded-3xl lg:border lg:border-line lg:bg-white lg:px-6 lg:pb-3 lg:pt-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-[-0.02em] text-ink">Card transactions</h2>
        {onPurchase && (
          <button type="button" onClick={onPurchase} className="inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-hero">
            Make a test purchase
            <ChevronRightIcon className="w-4 h-4" strokeWidth={2.2} />
          </button>
        )}
      </div>
      {shown.length === 0 && <p className="py-4 text-sm text-muted">No card payments yet.</p>}
      <ul>
        {shown.map((p) => {
          const bad = p.status === 'declined' || p.status === 'not_collected';
          const refunded = p.refundStatus === 'refunded';
          const status = refunded ? 'Refunded' : p.refundStatus ? 'Refunding…' : PAYMENT_LABEL[p.status];
          return (
            <li key={p.id} className="flex items-center gap-3 border-t border-line py-3 first:border-t-0">
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${bad ? 'bg-danger-tint text-danger' : 'bg-surface text-ink'}`}>
                <BagIcon className="w-5 h-5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-copy font-semibold text-ink">{p.merchant}</span>
                <span className="truncate text-meta text-muted">
                  {/* Status first: if the line doesn't fit, the date gets cut, not the status. */}
                  <span className={bad ? 'font-semibold text-danger' : refunded ? '' : 'font-semibold text-positive'}>{status}</span>
                  {p.declineReason ? ` · ${p.declineReason}` : ''} · {new Date(p.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className={`text-copy font-semibold tabular-nums ${bad || refunded ? 'text-muted line-through' : 'text-ink'}`}>−${formatMoney(p.amountUsdc)}</span>
                {p.status === 'collected' && !p.refundStatus && (
                  <button type="button" onClick={() => refund(p.id)} disabled={busy !== null} className="-my-2 inline-flex min-h-11 items-center text-meta font-semibold text-hero disabled:text-muted">
                    {busy === p.id ? 'Refunding…' : 'Simulate refund'}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
