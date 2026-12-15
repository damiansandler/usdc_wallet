'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { withDomainType, type TypedData } from '@/lib/ui/flow';
import { secondsLeft, sentence } from '@/lib/ui/format';
import { SheetFrame } from '../sheet';
import { Button } from '../ui/button';
import { AlertIcon, BagIcon, ChevronDownIcon, ChevronRightIcon, EyeIcon, InfoIcon, LockIcon, Spinner, WalletIcon } from '../ui/icons';
import { AmountInput, TextField } from '../ui/inputs';
import { DoneScreen } from '../ui/outcome';
import { cardHint, embossedLabel, isPlaceholderHolder, purchaseDone, revealErrorText } from '@/lib/ui/card';
import { cardPaymentPrompt } from '@/lib/ui/sign';
import { CardArt, CardDetailsList } from './card-art';
import { GetCardFlow } from './get-card';
import { PinFlow } from './pin-flow';
import { expiryLabel, formatMoney, type CardPayment, type CardState, type SecureDetails } from './types';

const REVEAL_SECONDS = 60;

/**
 * Card (spec 004, redesign 006): a single screen. Without a card, sign-up; with a card: the card with
 * Details / Freeze / PIN, spendable balance, name, cardholder, billing address, wallets,
 * transactions and "Make a test purchase". No "Your cards" table or side panel.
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
    // Initial load: the state comes from the API (external effect, not derived state).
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
  // Deadline (not a counter): even if the browser delays timers in the background, they get hidden on time.
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(until, now);
  const [busy, setBusy] = useState<string | null>(null);
  // Details' own error: reloading the card clears the general error and this one was lost before being seen.
  const [revealError, setRevealError] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [nickname, setNickname] = useState(card.nickname ?? '');

  useEffect(() => {
    if (!details) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [details]);
  useEffect(() => {
    // They hide themselves on reaching zero.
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

  const reveal = async () => {
    setBusy('reveal');
    setRevealError(null);
    try {
      const { url } = await api<{ url: string }>('/api/card/details-token', { method: 'POST' });
      // The browser requests the data directly from Immersve (single-use link): our server never sees it.
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`issuer ${res.status}`);
      const d = (await res.json()) as { pan: string; expiry: string; cvv2: string; embossedName?: string };
      setDetails({ pan: String(d.pan), expiry: expiryLabel(String(d.expiry)), cvv: String(d.cvv2), name: embossedLabel(d.embossedName, card.holderName) });
      setNow(Date.now());
      setUntil(Date.now() + REVEAL_SECONDS * 1000);
    } catch (e) {
      // Viewing the details doesn't move money: it's enough to say what happened and that it can be retried.
      setRevealError(revealErrorText(e instanceof ApiError ? e.message : null));
    } finally {
      setBusy(null);
    }
  };
  const hint = cardHint({ loading: busy === 'reveal', shown: details !== null, frozen: card.frozen, revealError });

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

  return (
    // PM's request (ether.fi reference): no blue block behind. The card is the only blue on the screen;
    // actions are bordered buttons and settings are rows. A single centered column, on desktop too
    // (in two columns the blocks ended up uneven).
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-5">
      {/* "VIRTUAL" is already on the card: it was repeated in the header (PM's request). */}
      <header>
        <h1 className="text-heading font-semibold tracking-[-0.03em] text-ink">Card</h1>
      </header>

      <section className="flex flex-col items-center gap-4">
        {/* PM's request: the card keeps a real card's proportions (centered); the button and the blocks below span the full width, aligned with each other. */}
        <CardArt card={card} details={details} size="xl" />
        <Button variant="outline" size="md" className="w-full" busy={busy === 'reveal'} disabled={busy !== null && busy !== 'reveal'} onClick={details ? () => setDetails(null) : reveal}>
          {busy !== 'reveal' && <EyeIcon className="w-[18px] h-[18px]" />}
          {busy === 'reveal' ? 'Loading card details…' : details ? `Hide card details (${left}s)` : 'Show card details'}
        </Button>
        {details && (
          <div className="w-full">
            <CardDetailsList details={details} />
          </div>
        )}
        {/* Next to the button: if Show card details fails, the notice appears here and not far from what was tapped. */}
        {/* Only when there is something to say (at rest the button already says it): so no gap is left. */}
        {hint.text && (
          <p className={`flex items-center justify-center gap-1.5 text-center text-meta ${hint.error ? 'font-semibold text-danger' : card.frozen && !details ? 'font-semibold text-frozen' : 'text-muted'}`} role={hint.error ? 'alert' : 'status'}>
            {hint.error && <AlertIcon className="w-4 h-4 shrink-0" strokeWidth={2.2} />}
            {hint.text}
          </p>
        )}

        {!card.pinSet && (
          <div className="flex w-full flex-col gap-3.5 rounded-[20px] border border-line bg-white p-4">
            <div className="flex items-start gap-3">
              <LockIcon className="mt-0.5 w-5 h-5 shrink-0 text-hero" />
              <span className="flex flex-col">
                <span className="text-copy font-semibold text-ink">Set a PIN for your card</span>
                <span className="text-meta text-muted">You&apos;ll need it when a terminal asks for it.</span>
              </span>
            </div>
            <Button size="md" className="w-full" onClick={openPin} disabled={busy !== null}>
              Set PIN
            </Button>
          </div>
        )}
      </section>

      <div className="flex flex-col gap-5">
        {error && <ErrorBox text={error} />}

        {/* Wallets: none yet; the button stays as in the reference, disabled and with "Soon". */}
        <Button variant="outline" size="md" disabled className="w-full">
          <WalletIcon className="w-[18px] h-[18px]" />
          Add to Apple or Google Wallet
          <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-muted">Soon</span>
        </Button>

        <dl className="divide-y divide-line border-y border-line lg:rounded-3xl lg:border lg:bg-white lg:px-6">
          <div className="flex min-h-14 items-center justify-between gap-4 py-2">
            <dt className="text-copy text-muted">Available to spend</dt>
            <dd className="text-copy font-semibold tabular-nums text-ink">${formatMoney(state.availableUsdc)}</dd>
          </div>
          <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
            <dt className="text-copy text-muted">Card name</dt>
            {editing ? (
              // The field on its own line and the buttons below: on mobile, everything in one row left it without width.
              <dd className="flex basis-full flex-col gap-2 pb-1">
                <input
                  aria-label="Card name"
                  autoFocus
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={20}
                  className="h-11 w-full rounded-xl border-[1.5px] border-line-strong px-3 text-copy text-ink outline-none focus:border-hero"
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
                <span className="truncate text-copy font-semibold text-ink">{card.nickname ?? 'My card'}</span>
                <button
                  type="button"
                  onClick={() => {
                    setNickname(card.nickname ?? '');
                    setEditing(true);
                  }}
                  className="-mr-2 min-h-11 px-2 text-sm font-semibold text-hero"
                >
                  Edit
                </button>
              </dd>
            )}
            {editing && editError && (
              <dd role="alert" className="basis-full pb-1 text-meta font-semibold text-danger">
                {editError}
              </dd>
            )}
          </div>
          {/* The test issuer's invented name means nothing to the user: with no real holder, no row. */}
          {!isPlaceholderHolder(card.holderName) && (
            <div className="flex min-h-14 items-center justify-between gap-4">
              <dt className="text-copy text-muted">Cardholder</dt>
              <dd className="truncate text-copy font-semibold text-ink">{card.holderName}</dd>
            </div>
          )}
          <div className="flex min-h-14 items-center justify-between gap-4 py-2">
            <dt className="flex flex-col">
              <span className="text-copy text-ink">Freeze card</span>
              <span className="text-meta text-muted">Payments are declined while it&apos;s frozen.</span>
            </dt>
            <dd>
              <Switch
                label="Freeze card"
                on={card.frozen}
                busy={busy === 'freeze'}
                disabled={busy !== null}
                onToggle={() => update('freeze', '/api/card/freeze', { method: 'POST', body: JSON.stringify({ frozen: !card.frozen }) })}
              />
            </dd>
          </div>
          {card.pinSet && (
            <div className="flex min-h-14 items-center justify-between gap-4">
              <dt className="text-copy text-muted">PIN</dt>
              <dd className="flex items-center gap-1">
                <span className="text-copy font-semibold tracking-[0.2em] text-ink">••••</span>
                <button type="button" onClick={openPin} disabled={busy !== null} aria-label="Change PIN" className="-mr-2 min-h-11 px-2 text-sm font-semibold text-hero">
                  Change
                </button>
              </dd>
            </div>
          )}
          <div>
            <dt>
              <button type="button" onClick={toggleAddress} aria-expanded={address !== undefined} className="flex min-h-14 w-full items-center justify-between gap-4 text-left">
                <span className="text-copy text-muted">Billing address</span>
                {busy === 'address' ? <Spinner className="w-4 h-4 text-muted" /> : <ChevronDownIcon className={`w-[18px] h-[18px] text-muted transition-transform ${address !== undefined ? 'rotate-180' : ''}`} strokeWidth={2.2} />}
              </button>
            </dt>
            {address !== undefined && (
              <dd className="pb-4">
                <p className="text-copy font-semibold text-ink">{address ?? 'Not available'}</p>
                <p className="mt-0.5 text-meta text-muted">From your verified ID. Use it when a store asks for a billing address.</p>
              </dd>
            )}
          </div>
        </dl>

        <CardTransactions payments={payments} onRefunded={onRefresh} setError={setError} onPurchase={state.mirror !== 'off' ? openPurchase : undefined} />
      </div>
    </div>
  );
}

/** Switch (Freeze card): looks 48×28 and the tappable area is 44 px tall. */
function Switch({ label, on, busy, disabled, onToggle }: { label: string; on: boolean; busy: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} aria-busy={busy} disabled={disabled} onClick={onToggle} className="flex h-11 w-14 items-center justify-end disabled:cursor-not-allowed">
      <span className={`relative h-7 w-12 rounded-full transition-colors ${on ? 'bg-hero' : 'bg-line-strong'} ${busy ? 'opacity-60' : ''}`}>
        <span className={`absolute left-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-white shadow-[0_1px_3px_rgba(5,14,35,0.25)] transition-transform ${on ? 'translate-x-5' : ''}`}>
          {busy && <Spinner className="w-3.5 h-3.5 text-muted" />}
        </span>
      </span>
    </button>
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

/**
 * Test purchase: the user signs and the USDC leaves their wallet only if the issuer approves (ADR 0013).
 * The review shows what the server prepared (what gets signed), not what was typed.
 */
function TestPurchase({ card, available, onDone, onClose }: { card: NonNullable<CardState['card']>; available: string | null; onDone: () => Promise<void>; onClose: () => void }) {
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

function ErrorBox({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-4 flex gap-2 rounded-2xl bg-danger-tint px-3.5 py-3 text-sm font-medium text-danger">
      <AlertIcon className="mt-0.5 w-4 h-4 shrink-0" strokeWidth={2.2} />
      {text}
    </p>
  );
}
