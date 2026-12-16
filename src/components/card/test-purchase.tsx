'use client';

import { useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { purchaseDone } from '@/lib/ui/card';
import { withDomainType, type TypedData } from '@/lib/ui/flow';
import { sentence } from '@/lib/ui/format';
import { cardPaymentPrompt } from '@/lib/ui/sign';
import { SheetFrame } from '../sheet';
import { Button } from '../ui/button';
import { ErrorBox } from '../ui/error-box';
import { InfoIcon } from '../ui/icons';
import { AmountInput, TextField } from '../ui/inputs';
import { DoneScreen } from '../ui/outcome';
import { formatMoney, type CardPayment, type CardState } from './types';

/**
 * Test purchase: the user signs and the USDC leaves their wallet only if the issuer approves (ADR 0013).
 * The review shows what the server prepared (what gets signed), not what was typed.
 */
export function TestPurchase({ card, available, onDone, onClose }: { card: NonNullable<CardState['card']>; available: string | null; onDone: () => Promise<void>; onClose: () => void }) {
  const api = useApi();
  const { signTypedData } = useSignTypedData();
  const [merchant, setMerchant] = useState('Test Store');
  const [amount, setAmount] = useState('2.00');
  const [confirm, setConfirm] = useState<{ payment: CardPayment; typedData: TypedData } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  // Approved purchase: shown with the receipt as a ticket, like the other transactions.
  const [approved, setApproved] = useState<CardPayment | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  // Already signed: now waiting for the card network (before, for the signing window).
  const [signed, setSigned] = useState(false);
  const amountOk = /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;

  const start = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api<{ payment: CardPayment; typedData: TypedData }>('/api/card/payments', { method: 'POST', body: JSON.stringify({ merchant, amountUsdc: amount, idempotencyKey: key }) });
      setConfirm({ payment: r.payment, typedData: r.typedData });
    } catch (e) {
      // Before signing, no money leaves the wallet.
      setResult({ ok: false, text: `${sentence(e instanceof ApiError ? e.message : 'Could not start the payment')} Nothing was charged.` });
    } finally {
      setBusy(false);
    }
  };

  const signAndPay = async () => {
    if (!confirm) return;
    setBusy(true);
    setSigned(false);
    // Local variable (not state): the `catch` needs its current value.
    let didSign = false;
    try {
      const { signature } = await signTypedData(withDomainType(confirm.typedData), { uiOptions: cardPaymentPrompt(confirm.payment.amountUsdc, confirm.payment.merchant, card.last4) });
      didSign = true;
      setSigned(true);
      const r = await api<{ payment: CardPayment }>(`/api/card/payments/${confirm.payment.id}/submit`, { method: 'POST', body: JSON.stringify({ signature }) });
      const p = r.payment;
      if (p.status !== 'declined' && p.status !== 'expired' && p.status !== 'not_collected') setApproved(p);
      setResult(
        p.status === 'declined'
          ? { ok: false, text: `Declined at ${p.merchant}: ${p.declineReason ?? 'declined'}. No money was moved.` }
          : p.status === 'expired'
            ? { ok: false, text: 'This payment expired before it was sent. Nothing was charged. Start a new one.' }
            : p.status === 'not_collected'
              ? { ok: false, text: "Not collected: the USDC couldn't be taken from your wallet." }
              : { ok: true, text: `$${formatMoney(p.amountUsdc)} at ${p.merchant}.` },
      );
      setConfirm(null);
      // Payment finished: the next one is a different order.
      setKey(crypto.randomUUID());
      await onDone();
    } catch (e) {
      // Only before signing can it be "you canceled the signature".
      const cancelled = !didSign && e instanceof Error && !(e instanceof ApiError) && /reject|denied|cancel/i.test(e.message);
      // After signing, the outcome may be unknown: nothing is asserted and the user is sent to check the transactions.
      const unsure = 'Check Card transactions before trying again.';
      setResult({
        ok: false,
        text: cancelled
          ? 'You cancelled the signature. Nothing was charged.'
          : !didSign && e instanceof ApiError
            ? `${sentence(e.message)} Nothing was charged.`
            : `${sentence(e instanceof ApiError ? e.message : "We couldn't confirm the payment")} ${unsure}`,
      });
      // If it was already signed, the transactions are reloaded: the message tells the user to look at them.
      if (didSign) void onDone().catch(() => undefined);
      // Same key: tapping Pay again resumes the same payment (if the amount and the store didn't change).
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  if (approved) {
    const done = purchaseDone(approved, card.last4);
    return (
      <SheetFrame title="Test purchase" onClose={onClose} hero>
        <DoneScreen title={done.title} subtitle={done.subtitle} via="store" ticket={done.ticket} onDone={onClose} />
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      title="Test purchase"
      subtitle={`My card •••• ${card.last4}`}
      onBack={confirm ? () => setConfirm(null) : onClose}
      onClose={onClose}
      disabled={busy}
      footer={
        confirm ? (
          <Button onClick={signAndPay} busy={busy} className="w-full">
            {busy ? (signed ? 'Waiting for the card network…' : 'Waiting for your signature…') : 'Sign and pay'}
          </Button>
        ) : (
          <div className="flex flex-col items-center gap-2.5">
            <span className="text-meta text-muted">You&apos;ll confirm it with your wallet. No network fee.</span>
            <Button onClick={start} disabled={!amountOk || !merchant.trim()} busy={busy} className="w-full">
              Pay ${amountOk ? formatMoney(amount) : '0.00'} with card
            </Button>
          </div>
        )
      }
    >
      {confirm ? (
        <section>
          <p className="text-center text-sm font-medium text-muted">You pay</p>
          <p className="mt-1.5 text-center text-amount font-semibold leading-none tracking-[-0.05em] tabular-nums">${formatMoney(confirm.payment.amountUsdc)}</p>
          <dl className="mt-7 flex flex-col divide-y divide-line-strong/60 rounded-[22px] bg-surface px-[18px] py-1">
            <div className="flex items-center justify-between py-[13px]">
              <dt className="text-copy text-muted">Store</dt>
              <dd className="text-copy font-semibold text-ink">{confirm.payment.merchant}</dd>
            </div>
            <div className="flex items-center justify-between py-[13px]">
              <dt className="text-copy text-muted">Network fee</dt>
              <dd className="text-copy font-semibold text-positive">Free</dd>
            </div>
          </dl>
          <p className="mt-3 flex gap-2 px-1 text-meta text-muted">
            <InfoIcon className="mt-0.5 w-4 h-4 shrink-0" />
            You&apos;ll sign with your wallet. The USDC leaves your wallet only if the card network approves.
          </p>
        </section>
      ) : (
        <>
          <p className="-mt-2 text-copy text-muted lg:mt-0">Pretend you paid at a store with your card.</p>
          <section className="mt-6 flex flex-col items-center">
            <AmountInput
              label="Amount"
              value={amount}
              maxDecimals={2}
              onChange={(v) => {
                setAmount(v);
                setKey(crypto.randomUUID());
              }}
            />
            <p className="mt-2 text-sm text-muted tabular-nums">Available ${formatMoney(available)}</p>
          </section>
          <div className="mt-6">
            <TextField
              label="Store"
              value={merchant}
              maxLength={40}
              onChange={(e) => {
                setMerchant(e.target.value);
                setKey(crypto.randomUUID());
              }}
            />
          </div>
        </>
      )}
      {result && !result.ok && <ErrorBox text={result.text} />}
    </SheetFrame>
  );
}
