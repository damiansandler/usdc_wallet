'use client';

import { txUrl } from '@/lib/explorer';
import { usd } from '@/lib/ui/format';
import { mxCancelCopy, mxFailure, mxNotice, mxPattern } from '@/lib/ui/mx';
import { mxSteps } from '@/lib/ui/steps';
import { SheetFrame } from '../sheet';
import { Button } from '../ui/button';
import { DoneScreen, NoticeScreen, WaitingScreen } from '../ui/outcome';
import { StatusSteps } from '../ui/progress';
import { useReceiptDownload } from '../ui/use-receipt';

export type Quote = { amountUsdc: string; rateMxn: string | null; feeMxn: string | null; receiveMxn: string | null };
export type Withdrawal = {
  id: string;
  status: 'created' | 'awaiting_signature' | 'sending' | 'processing' | 'on_hold' | 'completed' | 'refunded' | 'failed' | 'cancelled';
  amountUsdc: string;
  quote: Quote | null;
  final: Quote | null;
  transakOrderId: string | null;
  cardLast4: string | null;
  depositTxHash: string | null;
  failureReason: string | null;
  cancelReason: 'closed' | 'not_signed' | 'expired' | null;
  notice: string | null;
  testnetAssumed?: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
};

export const num2 = (v: string | null | undefined) => (v ? Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
export const short = (v: string) => (v.length > 16 ? `${v.slice(0, 8)}…${v.slice(-5)}` : v);

/** Where a withdrawal stands once it was signed, or why it stopped. */
export function StatusScreen({ withdrawal: w, now, onClose, onRetry }: { withdrawal: Withdrawal | null; now: number; onClose: () => void; onRetry: () => void }) {
  const receipt = useReceiptDownload();
  if (!w) return null;
  const retryActions = (
    <>
      <Button onClick={onRetry} className="w-full">
        Try again
      </Button>
      <Button variant="ghost" size="md" onClick={onClose} className="w-full">
        Back to home
      </Button>
    </>
  );
  const technical =
    w.transakOrderId || w.depositTxHash ? (
      <details className="rounded-3xl border border-line bg-white px-5 text-left">
        <summary className="flex min-h-12 cursor-pointer list-none items-center text-sm font-semibold text-ink">Technical details</summary>
        <dl className="border-t border-line">
          {w.transakOrderId && (
            <div className="flex min-h-11 items-center justify-between gap-4">
              <dt className="text-sm text-muted">Transak order</dt>
              <dd className="truncate font-mono text-sm font-semibold text-ink">{w.transakOrderId}</dd>
            </div>
          )}
          {w.depositTxHash && (
            <div className="flex min-h-11 items-center justify-between gap-4">
              <dt className="text-sm text-muted">Transaction</dt>
              <dd>
                <a href={txUrl(w.depositTxHash)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-mono text-sm font-semibold text-hero">
                  {short(w.depositTxHash)} ↗
                </a>
              </dd>
            </div>
          )}
        </dl>
      </details>
    ) : undefined;

  // Which screen applies and its texts: src/lib/ui/mx.ts (tested).
  const pattern = mxPattern(w.status, now - w.updatedAt, w.notice);

  if (pattern === 'cancelled') {
    const [title, why] = mxCancelCopy(w.status, w.cancelReason, w.failureReason);
    return (
      <SheetFrame title="Withdraw to Mexico" onClose={onClose} mobileTitle="none">
        {/* Before signing no money leaves the wallet: canceled never moved money. */}
        <NoticeScreen kind="cancelled" title={title} body={why} moneyMoved={false} actions={retryActions} />
      </SheetFrame>
    );
  }

  if (pattern === 'failed') {
    const refunded = w.status === 'refunded';
    const failure = mxFailure(w.failureReason);
    return (
      <SheetFrame title="Withdraw to Mexico" onClose={onClose} mobileTitle="none">
        <NoticeScreen
          kind="failed"
          title={refunded ? 'Transak is returning your dollars' : 'The withdrawal failed'}
          body={
            refunded
              ? `Transak couldn't pay your card, so it is sending the $${usd(w.amountUsdc)} back. If they don't reach your wallet, contact support with the order number.`
              : failure.text
          }
          moneyMoved={refunded ? undefined : failure.moved === false ? false : undefined}
          details={technical}
          actions={
            <Button onClick={onClose} className="w-full">
              Back to home
            </Button>
          }
        />
      </SheetFrame>
    );
  }

  if (pattern === 'done') {
    const f = w.final ?? w.quote;
    const card = w.cardLast4 ? `•••• ${w.cardLast4}` : 'Your card';
    return (
      <SheetFrame title="Pesos sent" onClose={onClose} hero>
        <DoneScreen
          title="Pesos sent"
          subtitle={w.cardLast4 ? `to your card •••• ${w.cardLast4}` : 'to your card'}
          ticket={{
            label: 'You received',
            amount: num2(f?.receiveMxn),
            unit: 'MXN',
            // Transak didn't confirm the payment and the app considered it sent: this is said, without mentioning testnet.
            pill: w.testnetAssumed ? 'Not confirmed by Transak' : undefined,
            rows: [
              { label: 'Withdrawn', value: `$${usd(w.amountUsdc)}` },
              { label: 'Rate', value: `$1 = ${f?.rateMxn ?? '—'} MXN` },
              { label: 'Transak fee', value: `${num2(f?.feeMxn)} MXN` },
              { label: 'Network fee', value: 'Covered', tone: 'positive' },
              { label: 'Card', value: card },
              ...(w.transakOrderId ? [{ label: 'Transak order', value: short(w.transakOrderId), mono: true, copy: w.transakOrderId }] : []),
              ...(w.depositTxHash
                ? [{ label: 'Transaction', value: `${w.depositTxHash.slice(0, 6)}…${w.depositTxHash.slice(-6)}`, href: txUrl(w.depositTxHash), copy: w.depositTxHash }]
                : []),
              { label: 'Date', value: new Date(w.completedAt ?? w.updatedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) },
            ],
          }}
          onDone={onClose}
          onDownload={() => receipt.download(`/api/mx-withdrawals/${w.id}/receipt`, `withdrawal-receipt-${w.id.slice(0, 8)}.pdf`)}
          downloading={receipt.downloading}
          downloadError={receipt.error}
        />
      </SheetFrame>
    );
  }

  // In progress (sending, processing, on_hold)
  const status = w.status === 'sending' || w.status === 'processing' || w.status === 'on_hold' ? w.status : 'processing';
  const steps = mxSteps(status);
  if (pattern === 'delayed') {
    return (
      <SheetFrame title="Withdraw to Mexico" onClose={onClose} mobileTitle="none">
        <NoticeScreen
          kind="delayed"
          title={w.status === 'on_hold' ? 'Transak is reviewing it' : 'Taking longer than usual'}
          body={<>{mxNotice(w.notice)} You can close this; it keeps going and shows in Activity.</>}
          details={
            <div className="flex flex-col gap-3">
              <StatusSteps steps={steps} tone="light" />
              {technical}
            </div>
          }
          actions={
            <Button onClick={onClose} className="w-full">
              Back to home
            </Button>
          }
        />
      </SheetFrame>
    );
  }
  return (
    <SheetFrame title="Withdraw to Mexico" onClose={onClose} hero>
      <WaitingScreen title={`Withdrawing $${usd(w.amountUsdc)}`} subtitle="To your card in Mexico. This screen updates by itself." steps={steps} onClose={onClose} />
    </SheetFrame>
  );
}
