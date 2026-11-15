'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { withDomainType, type TypedData } from '../cash-out';
import { CardArt } from './card-art';
import { CardDrawer } from './card-drawer';
import { GetCardFlow } from './get-card';
import { formatMoney, holderLabel, type CardPayment, type CardState } from './types';

/**
 * Sección Card (spec 004): sin tarjeta, el flujo de alta; con tarjeta, la tarjeta grande, "Your cards",
 * los movimientos y (solo testnet) el recuadro para probar un pago. Los detalles abren un panel a la derecha.
 */
export function CardSection({ onMovement }: { onMovement: () => void }) {
  const api = useApi();
  const params = useSearchParams();
  const [state, setState] = useState<CardState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(params.get('details') === '1');
  const [payments, setPayments] = useState<CardPayment[]>([]);

  const load = useCallback(async () => {
    try {
      const r = await api<{ state: CardState }>('/api/card');
      setState(r.state);
      setError(null);
      if (r.state.stage === 'active') setPayments((await api<{ payments: CardPayment[] }>('/api/card/payments')).payments);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The card service is unavailable.');
    }
  }, [api]);

  useEffect(() => {
    // Carga inicial: el estado llega de la API (efecto externo, no estado derivado).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const title = (text: string) => <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{text}</h1>;
  if (error && !state) return <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>;
  if (!state) return <div className="h-64 rounded-3xl bg-white animate-pulse" aria-busy />;
  if (state.stage !== 'active' || !state.card) {
    return (
      <>
        {title('Add card')}
        <GetCardFlow
          initial={state}
          onActive={(s) => {
            setState(s);
            void load();
          }}
        />
      </>
    );
  }

  const card = state.card;
  const refresh = async () => {
    await load();
    onMovement();
  };

  return (
    <div className="space-y-6">
      {title('Cards')}
      {error && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      <div className="flex justify-center py-2">
        <CardArt card={card} onClick={() => setDrawer(true)} />
      </div>

      <section className="rounded-3xl border border-slate-200/80 bg-white p-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Your cards</h2>
          <button type="button" disabled title="1 virtual card per account" className="rounded-2xl border border-slate-200 px-4 py-2 text-sm text-slate-500">
            Add card +
          </button>
        </div>
        <div className="grid grid-cols-3 pb-2 text-xs text-slate-500">
          <span>Card holder</span>
          <span>Card</span>
          <span className="text-right">Status</span>
        </div>
        <button type="button" onClick={() => setDrawer(true)} className="grid w-full grid-cols-3 items-center border-t border-slate-100 py-3 text-left text-sm hover:bg-slate-50">
          <span className="truncate">{holderLabel(card.holderName)}</span>
          <span className="truncate">
            ••{card.last4} {card.nickname} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px]">Virtual</span>
          </span>
          <span className="text-right">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${card.frozen ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
              {card.frozen ? 'Frozen' : 'Active'}
            </span>
          </span>
        </button>
      </section>

      <CardTransactions payments={payments} onRefunded={refresh} setError={setError} />

      {state.mirror !== 'off' && <TestPayment available={state.availableUsdc} onDone={refresh} />}

      {drawer && <CardDrawer state={state} onClose={() => setDrawer(false)} onChange={(s) => setState(s)} />}
    </div>
  );
}

const PAYMENT_LABEL: Record<CardPayment['status'], string> = {
  created: 'Waiting for signature',
  signed: 'Checking…',
  declined: 'Declined',
  approved: 'Approved · collecting',
  collecting: 'Approved · collecting',
  collected: 'Approved',
  not_collected: 'Not collected (test)',
  expired: 'Expired',
};

function CardTransactions({ payments, onRefunded, setError }: { payments: CardPayment[]; onRefunded: () => Promise<void>; setError: (e: string | null) => void }) {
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
    <section id="card-transactions" className="rounded-3xl border border-slate-200/80 bg-white p-6">
      <h2 className="text-lg font-semibold text-slate-900">Card transactions</h2>
      {shown.length === 0 && <p className="mt-2 text-sm text-slate-500">No payments yet.</p>}
      {shown.map((p) => (
        <div key={p.id} className="flex items-center justify-between gap-3 border-t border-slate-100 py-3 text-sm first-of-type:mt-2">
          <div className="min-w-0">
            <p className={`truncate ${p.status === 'declined' ? 'text-rose-700' : 'text-slate-900'}`}>{p.merchant}</p>
            <p className="text-xs text-slate-500">
              {new Date(p.createdAt).toLocaleString()} · {PAYMENT_LABEL[p.status]}
              {p.declineReason ? ` · ${p.declineReason}` : ''}
              {p.refundStatus === 'refunded' ? ' · Refunded' : p.refundStatus ? ' · Refunding…' : ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {p.status === 'collected' && !p.refundStatus && (
              <button type="button" onClick={() => refund(p.id)} disabled={busy !== null} className="text-xs font-semibold text-usdc disabled:opacity-50">
                {busy === p.id ? 'Refunding…' : 'Simulate refund'}
              </button>
            )}
            <span className={`font-semibold tabular-nums ${p.status === 'declined' || p.status === 'expired' ? 'text-slate-500 line-through' : 'text-slate-900'}`}>−{formatMoney(p.amountUsdc)}</span>
          </div>
        </div>
      ))}
    </section>
  );
}

/** Pago de prueba (solo sandbox): el usuario firma y el USDC sale de su wallet solo si Immersve aprueba. */
function TestPayment({ available, onDone }: { available: string | null; onDone: () => Promise<void> }) {
  const api = useApi();
  const { signTypedData } = useSignTypedData();
  const [merchant, setMerchant] = useState('Test Store');
  const [amount, setAmount] = useState('2.00');
  const [confirm, setConfirm] = useState<{ payment: CardPayment; typedData: TypedData } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());

  const start = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api<{ payment: CardPayment; typedData: TypedData }>('/api/card/payments', { method: 'POST', body: JSON.stringify({ merchant, amountUsdc: amount, idempotencyKey: key }) });
      // La hoja muestra lo que preparó el servidor (lo que se firma), no lo que se escribió.
      setConfirm({ payment: r.payment, typedData: r.typedData });
    } catch (e) {
      setResult({ ok: false, text: e instanceof ApiError ? e.message : 'Could not start the payment.' });
    } finally {
      setBusy(false);
    }
  };

  const signAndPay = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      const { signature } = await signTypedData(withDomainType(confirm.typedData), { uiOptions: { title: 'Confirm card payment', description: 'Test mode only. No gas.' } });
      const r = await api<{ payment: CardPayment }>(`/api/card/payments/${confirm.payment.id}/submit`, { method: 'POST', body: JSON.stringify({ signature }) });
      const p = r.payment;
      setResult(
        p.status === 'declined'
          ? { ok: false, text: `Declined at ${p.merchant}: ${p.declineReason ?? 'declined'}. No USDC moved.` }
          : p.status === 'expired'
            ? { ok: false, text: 'This payment expired before it was sent. Nothing was charged. Start a new one.' }
            : p.status === 'not_collected'
              ? { ok: false, text: 'Not collected (test): the USDC could not be taken from your wallet.' }
            : { ok: true, text: `Approved: ${formatMoney(p.amountUsdc)} at ${p.merchant}.` },
      );
      setConfirm(null);
      // Pago terminado: el próximo es otro pedido.
      setKey(crypto.randomUUID());
      await onDone();
    } catch (e) {
      const cancelled = e instanceof Error && !(e instanceof ApiError) && /reject|denied|cancel/i.test(e.message);
      setResult({ ok: false, text: cancelled ? 'You cancelled the signature. Nothing was charged.' : e instanceof ApiError ? e.message : 'The payment could not be completed.' });
      // Misma clave: volver a tocar "Pay with card" retoma el mismo pago (si no cambió el monto ni la tienda).
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-3xl border-2 border-dashed border-amber-300 bg-amber-50/50 p-6">
      <p className="text-sm font-semibold text-slate-900">
        Test a payment <span className="font-normal text-amber-800">· sandbox only</span>
      </p>
      <p className="text-xs text-slate-600">
        Pretends you paid at a store with this card. You sign (no gas) and the USDC leaves your wallet only if the card network approves, so your balance and the card always match.
        Available: ${formatMoney(available)}.
      </p>
      <div className="flex gap-2">
        <input aria-label="Store" value={merchant} onChange={(e) => { setMerchant(e.target.value); setKey(crypto.randomUUID()); }} maxLength={40} className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm" />
        <input aria-label="Amount (USDC)" value={amount} onChange={(e) => { setAmount(e.target.value); setKey(crypto.randomUUID()); }} inputMode="decimal" className="w-24 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm" />
      </div>
      {result && <p className={`rounded-2xl border px-4 py-3 text-sm ${result.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>{result.text}</p>}
      <button type="button" onClick={start} disabled={busy} className="rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
        {busy && !confirm ? 'Starting…' : 'Pay with card'}
      </button>

      {confirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal aria-label="Confirm card payment">
          <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6">
            <h3 className="text-lg font-semibold">Confirm card payment</h3>
            <div className="space-y-1 rounded-2xl bg-slate-50 p-4 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Store</span><span>{confirm.payment.merchant}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Amount</span><span className="font-semibold">{formatMoney(confirm.payment.amountUsdc)} USDC</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Network fee</span><span>Free</span></div>
            </div>
            <p className="text-xs text-slate-500">You&apos;ll sign with your wallet. Test mode only: real card payments won&apos;t ask you to sign.</p>
            <div className="flex gap-2">
              <button type="button" onClick={signAndPay} disabled={busy} className="flex-1 rounded-xl bg-usdc py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                {busy ? 'Paying…' : 'Sign and pay'}
              </button>
              <button type="button" onClick={() => setConfirm(null)} disabled={busy} className="rounded-xl bg-slate-100 px-4 text-sm">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
