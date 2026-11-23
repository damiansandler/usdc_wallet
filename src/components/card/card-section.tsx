'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { withDomainType, type TypedData } from '@/lib/ui/flow';
import { secondsLeft } from '@/lib/ui/format';
import { SheetFrame } from '../sheet';
import { Button, Pill } from '../ui/button';
import { AlertIcon, BagIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, EyeIcon, InfoIcon, LockIcon, SnowflakeIcon, Spinner, WalletIcon } from '../ui/icons';
import { AmountInput, TextField } from '../ui/inputs';
import { CardArt, CardDetailsList } from './card-art';
import { GetCardFlow } from './get-card';
import { PinFlow } from './pin-flow';
import { expiryLabel, formatMoney, holderLabel, type CardPayment, type CardState, type SecureDetails } from './types';

const REVEAL_SECONDS = 60;

/**
 * Card (spec 004, rediseño 006): una sola pantalla. Sin tarjeta, el alta; con tarjeta: la tarjeta con
 * Details / Freeze / PIN, el saldo para gastar, nombre, titular, dirección de facturación, billeteras,
 * movimientos y "Make a test purchase". Sin tabla "Your cards" ni panel lateral.
 */
export function CardSection({ onMovement }: { onMovement: () => void }) {
  const api = useApi();
  const [state, setState] = useState<CardState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [payments, setPayments] = useState<CardPayment[]>([]);
  const [screen, setScreen] = useState<'card' | 'pin' | 'purchase'>('card');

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

  if (error && !state) return <ErrorBox text={error} />;
  if (!state) return <div className="b-shimmer h-64 rounded-3xl bg-surface" aria-busy aria-label="Loading your card" />;
  if (state.stage !== 'active' || !state.card) {
    return (
      <GetCardFlow
        initial={state}
        onActive={(s) => {
          setState(s);
          void load();
        }}
      />
    );
  }

  const refresh = async () => {
    await load();
    onMovement();
  };

  return (
    <>
      <CardScreen state={state} payments={payments} onChange={setState} onRefresh={refresh} error={error} setError={setError} openPin={() => setScreen('pin')} openPurchase={() => setScreen('purchase')} />
      {screen === 'pin' && (
        <SheetFrame title={state.card.pinSet ? 'Change PIN' : 'Set PIN'} onClose={() => setScreen('card')} mobileTitle="none">
          <PinFlow
            mode={state.card.pinSet ? 'change' : 'create'}
            onSave={async (pin) => {
              try {
                setState((await api<{ state: CardState }>('/api/card/pin', { method: 'POST', body: JSON.stringify({ pin }) })).state);
              } catch (e) {
                throw new Error(e instanceof ApiError ? e.message : 'Could not save the PIN. Try again.');
              }
            }}
            onDone={() => setScreen('card')}
          />
        </SheetFrame>
      )}
      {screen === 'purchase' && <TestPurchase card={state.card} available={state.availableUsdc} onDone={refresh} onClose={() => setScreen('card')} />}
    </>
  );
}

function CardScreen({
  state,
  payments,
  onChange,
  onRefresh,
  error,
  setError,
  openPin,
  openPurchase,
}: {
  state: CardState;
  payments: CardPayment[];
  onChange: (s: CardState) => void;
  onRefresh: () => Promise<void>;
  error: string | null;
  setError: (e: string | null) => void;
  openPin: () => void;
  openPurchase: () => void;
}) {
  const api = useApi();
  const card = state.card!;
  const [details, setDetails] = useState<SecureDetails | null>(null);
  // Hora límite (no un contador): aunque el navegador atrase los timers en segundo plano, se tapan a tiempo.
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(until, now);
  const [busy, setBusy] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [nickname, setNickname] = useState(card.nickname ?? '');

  useEffect(() => {
    if (!details) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [details]);
  useEffect(() => {
    // Se tapan solos al llegar a cero.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (details && left === 0) setDetails(null);
  }, [left, details]);

  const act = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const reveal = () =>
    act('reveal', async () => {
      const { url } = await api<{ url: string }>('/api/card/details-token', { method: 'POST' });
      // El navegador pide los datos directo a Immersve (enlace de un solo uso): nuestro servidor nunca los ve.
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new ApiError(res.status, 'Tap Details again.', {});
      const d = (await res.json()) as { pan: string; expiry: string; cvv2: string; embossedName?: string };
      setDetails({ pan: String(d.pan), expiry: expiryLabel(String(d.expiry)), cvv: String(d.cvv2), name: d.embossedName ? holderLabel(d.embossedName) : null });
      setNow(Date.now());
      setUntil(Date.now() + REVEAL_SECONDS * 1000);
    });

  const update = (name: string, path: string, init: RequestInit, after?: () => void) =>
    act(name, async () => {
      const r = await api<{ state: CardState }>(path, init);
      onChange(r.state);
      after?.();
    });

  const [editError, setEditError] = useState<string | null>(null);
  const saveName = async () => {
    setBusy('edit');
    setEditError(null);
    try {
      onChange((await api<{ state: CardState }>('/api/card', { method: 'PATCH', body: JSON.stringify({ nickname }) })).state);
      setEditing(false);
    } catch (e) {
      setEditError(e instanceof ApiError ? e.message : 'Could not save the name. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const toggleAddress = () => {
    if (address !== undefined) return setAddress(undefined);
    void act('address', async () => setAddress((await api<{ address: string | null }>('/api/card/billing-address')).address));
  };

  const pill = (active: boolean) => `b-press flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors disabled:opacity-60 ${active ? 'bg-white text-hero' : 'bg-white/15 text-white hover:bg-white/20'}`;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-ink lg:text-[30px]">Card</h1>

      {/* La tarjeta y sus acciones: un "momento de plata", en azul. */}
      <section className="relative overflow-hidden rounded-[28px] bg-hero px-5 pb-5 pt-6 text-white lg:flex lg:items-center lg:gap-8 lg:px-8 lg:py-8">
        <div className="flex justify-center lg:flex-1">
          <CardArt card={card} details={details} />
        </div>
        <div className="mt-5 flex flex-col gap-3 lg:mt-0 lg:w-72">
          <div className="flex gap-2">
            {details ? (
              <button type="button" onClick={() => setDetails(null)} className={pill(true)}>
                <EyeIcon className="w-4 h-4" />
                Hide ({left}s)
              </button>
            ) : (
              <button type="button" onClick={reveal} disabled={busy !== null} className={pill(false)}>
                {busy === 'reveal' ? <Spinner className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                Details
              </button>
            )}
            <button
              type="button"
              onClick={() => update('freeze', '/api/card/freeze', { method: 'POST', body: JSON.stringify({ frozen: !card.frozen }) })}
              disabled={busy !== null}
              aria-pressed={card.frozen}
              className={pill(card.frozen)}
            >
              {busy === 'freeze' ? <Spinner className="w-4 h-4" /> : <SnowflakeIcon className="w-4 h-4" />}
              {card.frozen ? 'Unfreeze' : 'Freeze'}
            </button>
            <button type="button" onClick={openPin} disabled={busy !== null} className={pill(false)}>
              <LockIcon className="w-4 h-4" />
              {card.pinSet ? 'Change PIN' : 'Set PIN'}
            </button>
          </div>
          {details && <CardDetailsList details={details} />}
          <p className="text-center text-[13px] text-white/85 lg:text-left" aria-live="polite">
            {busy === 'reveal' ? 'Loading card details…' : details ? 'Details come straight from the card issuer and hide on their own.' : card.frozen ? 'Frozen: payments are declined until you unfreeze it.' : 'Card details stay hidden until you tap Details.'}
          </p>
        </div>
      </section>

      {error && <ErrorBox text={error} />}

      <section className="rounded-3xl border border-line bg-white px-5 py-4">
        <p className="text-sm text-muted">Available to spend</p>
        <p className="mt-0.5 text-[32px] font-semibold tracking-[-0.04em] text-ink tabular-nums">${formatMoney(state.availableUsdc)}</p>
        <p className="text-[13px] text-muted">{state.mirror === 'pending' ? 'Syncing with your balance…' : 'Same as your balance. The card spends straight from it.'}</p>
      </section>

      {!card.pinSet && (
        <button type="button" onClick={openPin} className="b-press flex items-center gap-3 rounded-3xl border border-line bg-white p-4 text-left hover:bg-surface">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-tint text-hero">
            <LockIcon className="w-5 h-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-[15px] font-semibold text-ink">Set a PIN for your card</span>
            <span className="text-[13px] text-muted">You&apos;ll need it when a terminal asks for it.</span>
          </span>
          <ChevronRightIcon className="w-5 h-5 text-muted" strokeWidth={2.2} />
        </button>
      )}

      <dl className="divide-y divide-line rounded-3xl border border-line bg-white px-5">
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
          <dt className="text-[15px] text-muted">Card name</dt>
          {editing ? (
            // El campo en su propia línea y los botones debajo: en el celular, todo en una fila lo dejaba sin ancho.
            <dd className="flex basis-full flex-col gap-2 pb-1">
              <input
                aria-label="Card name"
                autoFocus
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={20}
                className="h-11 w-full rounded-xl border-[1.5px] border-line-strong px-3 text-[15px] text-ink outline-none focus:border-hero"
              />
              <span className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === 'edit'}
                  onClick={() => {
                    setEditing(false);
                    setEditError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button size="sm" busy={busy === 'edit'} onClick={saveName}>
                  Save
                </Button>
              </span>
            </dd>
          ) : (
            <dd className="flex min-w-0 items-center gap-1">
              <span className="truncate text-[15px] font-semibold text-ink">{card.nickname ?? 'My card'}</span>
              <button
                type="button"
                onClick={() => {
                  setNickname(card.nickname ?? '');
                  setEditing(true);
                }}
                className="min-h-11 px-2 text-sm font-semibold text-hero"
              >
                Edit
              </button>
            </dd>
          )}
          {/* El error de guardar el nombre se ve junto al campo; los demás errores siguen arriba. */}
          {editing && editError && (
            <dd role="alert" className="basis-full pb-1 text-[13px] font-semibold text-danger">
              {editError}
            </dd>
          )}
        </div>
        <div className="flex min-h-14 items-center justify-between gap-4">
          <dt className="text-[15px] text-muted">Cardholder</dt>
          <dd className="truncate text-[15px] font-semibold text-ink">{holderLabel(card.holderName)}</dd>
        </div>
        <div>
          <dt>
            <button type="button" onClick={toggleAddress} aria-expanded={address !== undefined} className="flex min-h-14 w-full items-center justify-between gap-4 text-left">
              <span className="text-[15px] text-muted">Billing address</span>
              {busy === 'address' ? <Spinner className="w-4 h-4 text-muted" /> : <ChevronDownIcon className={`w-[18px] h-[18px] text-muted transition-transform ${address !== undefined ? 'rotate-180' : ''}`} strokeWidth={2.2} />}
            </button>
          </dt>
          {address !== undefined && (
            <dd className="pb-4">
              <p className="text-[15px] font-semibold text-ink">{address ?? 'Not available'}</p>
              <p className="mt-0.5 text-[13px] text-muted">From your verified ID. Use it when a store asks for a billing address.</p>
            </dd>
          )}
        </div>
        <div className="flex min-h-14 items-center justify-between gap-4">
          <dt className="flex items-center gap-2 text-[15px] text-muted">
            <WalletIcon className="w-[18px] h-[18px]" />
            Add to Apple or Google Wallet
          </dt>
          <dd>
            <Pill tone="muted">Not available yet</Pill>
          </dd>
        </div>
      </dl>

      <CardTransactions payments={payments} onRefunded={onRefresh} setError={setError} onPurchase={state.mirror !== 'off' ? openPurchase : undefined} />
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
  not_collected: 'Not collected',
  expired: 'Expired',
};

function CardTransactions({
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
    <section id="card-transactions" className="rounded-3xl border border-line bg-white px-5 pb-3 pt-4">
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
                <span className="truncate text-[15px] font-semibold text-ink">{p.merchant}</span>
                <span className="truncate text-[13px] text-muted">
                  {new Date(p.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} ·{' '}
                  <span className={bad ? 'font-semibold text-danger' : refunded ? '' : 'font-semibold text-positive'}>{status}</span>
                  {p.declineReason ? ` · ${p.declineReason}` : ''}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className={`text-[15px] font-semibold tabular-nums ${bad || refunded ? 'text-muted line-through' : 'text-ink'}`}>−${formatMoney(p.amountUsdc)}</span>
                {p.status === 'collected' && !p.refundStatus && (
                  <button type="button" onClick={() => refund(p.id)} disabled={busy !== null} className="-my-2 inline-flex min-h-11 items-center text-[13px] font-semibold text-hero disabled:text-muted">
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

/**
 * Compra de prueba: el usuario firma y el USDC sale de su wallet solo si el emisor aprueba (ADR 0013).
 * La revisión muestra lo que preparó el servidor (lo que se firma), no lo que se escribió.
 */
function TestPurchase({ card, available, onDone, onClose }: { card: NonNullable<CardState['card']>; available: string | null; onDone: () => Promise<void>; onClose: () => void }) {
  const api = useApi();
  const { signTypedData } = useSignTypedData();
  const [merchant, setMerchant] = useState('Test Store');
  const [amount, setAmount] = useState('2.00');
  const [confirm, setConfirm] = useState<{ payment: CardPayment; typedData: TypedData } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  // Ya firmó: ahora se espera a la red de la tarjeta (antes, a la ventana de firma).
  const [signed, setSigned] = useState(false);
  const amountOk = /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;

  const start = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api<{ payment: CardPayment; typedData: TypedData }>('/api/card/payments', { method: 'POST', body: JSON.stringify({ merchant, amountUsdc: amount, idempotencyKey: key }) });
      setConfirm({ payment: r.payment, typedData: r.typedData });
    } catch (e) {
      // Antes de firmar no sale plata de la wallet.
      setResult({ ok: false, text: `${sentence(e instanceof ApiError ? e.message : 'Could not start the payment')} Nothing was charged.` });
    } finally {
      setBusy(false);
    }
  };

  const signAndPay = async () => {
    if (!confirm) return;
    setBusy(true);
    setSigned(false);
    // Variable local (no el estado): el `catch` la necesita con su valor actual.
    let didSign = false;
    try {
      const { signature } = await signTypedData(withDomainType(confirm.typedData), { uiOptions: { title: 'Confirm card payment', description: 'No network fee.' } });
      didSign = true;
      setSigned(true);
      const r = await api<{ payment: CardPayment }>(`/api/card/payments/${confirm.payment.id}/submit`, { method: 'POST', body: JSON.stringify({ signature }) });
      const p = r.payment;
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
      // Pago terminado: el próximo es otro pedido.
      setKey(crypto.randomUUID());
      await onDone();
    } catch (e) {
      // Solo antes de firmar puede ser "cancelaste la firma".
      const cancelled = !didSign && e instanceof Error && !(e instanceof ApiError) && /reject|denied|cancel/i.test(e.message);
      // Después de firmar, el resultado puede no conocerse: no se afirma nada y se manda a mirar los movimientos.
      const unsure = 'Check Card transactions before trying again.';
      setResult({
        ok: false,
        text: cancelled
          ? 'You cancelled the signature. Nothing was charged.'
          : !didSign && e instanceof ApiError
            ? `${sentence(e.message)} Nothing was charged.`
            : `${sentence(e instanceof ApiError ? e.message : "We couldn't confirm the payment")} ${unsure}`,
      });
      // Si ya firmó, se recargan los movimientos: el mensaje manda a mirarlos.
      if (didSign) void onDone().catch(() => undefined);
      // Misma clave: volver a tocar Pay retoma el mismo pago (si no cambió el monto ni la tienda).
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetFrame
      title="Test purchase"
      subtitle={`My card •••• ${card.last4}`}
      onBack={confirm ? () => setConfirm(null) : onClose}
      onClose={onClose}
      disabled={busy}
      footer={
        result?.ok ? (
          <Button onClick={onClose} className="w-full">
            Back to card
          </Button>
        ) : confirm ? (
          <Button onClick={signAndPay} busy={busy} className="w-full">
            {busy ? (signed ? 'Waiting for the card network…' : 'Waiting for your signature…') : 'Sign and pay'}
          </Button>
        ) : (
          <div className="flex flex-col items-center gap-2.5">
            <span className="text-[13px] text-muted">You&apos;ll confirm it with your wallet. No network fee.</span>
            <Button onClick={start} disabled={!amountOk || !merchant.trim()} busy={busy} className="w-full">
              Pay ${amountOk ? formatMoney(amount) : '0.00'} with card
            </Button>
          </div>
        )
      }
    >
      {result?.ok ? (
        <section className="flex flex-col items-center pt-8 text-center" role="status">
          <span className="b-pop flex h-20 w-20 items-center justify-center rounded-full bg-positive-tint text-positive">
            <CheckIcon className="w-9 h-9" strokeWidth={2.6} />
          </span>
          <h2 className="mt-6 text-[28px] font-semibold tracking-[-0.03em] text-ink">Approved</h2>
          <p className="mt-2 text-base text-muted">{result.text}</p>
        </section>
      ) : confirm ? (
        <section>
          <p className="text-center text-sm font-medium text-muted">You pay</p>
          <p className="mt-1.5 text-center text-[52px] font-semibold leading-none tracking-[-0.05em] tabular-nums">${formatMoney(confirm.payment.amountUsdc)}</p>
          <dl className="mt-7 flex flex-col divide-y divide-line-strong/60 rounded-[22px] bg-surface px-[18px] py-1">
            <div className="flex items-center justify-between py-[13px]">
              <dt className="text-[15px] text-muted">Store</dt>
              <dd className="text-[15px] font-semibold text-ink">{confirm.payment.merchant}</dd>
            </div>
            <div className="flex items-center justify-between py-[13px]">
              <dt className="text-[15px] text-muted">Network fee</dt>
              <dd className="text-[15px] font-semibold text-positive">Free</dd>
            </div>
          </dl>
          <p className="mt-3 flex gap-2 px-1 text-[13px] text-muted">
            <InfoIcon className="mt-0.5 w-4 h-4 shrink-0" />
            You&apos;ll sign with your wallet. The USDC leaves your wallet only if the card network approves.
          </p>
        </section>
      ) : (
        <>
          <p className="-mt-2 text-[15px] text-muted lg:mt-0">Pretend you paid at a store with your card.</p>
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

/** Agrega el punto final si falta (los mensajes del servidor no siempre lo traen). */
function sentence(text: string) {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

function ErrorBox({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-4 flex gap-2 rounded-2xl bg-danger-tint px-3.5 py-3 text-sm font-medium text-danger">
      <AlertIcon className="mt-0.5 w-4 h-4 shrink-0" strokeWidth={2.2} />
      {text}
    </p>
  );
}
