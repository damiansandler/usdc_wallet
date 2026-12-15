'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { floor2, message, withDomainType, type TypedData } from '@/lib/ui/flow';
import { mxCancelCopy, mxFailure, mxNotice, mxPattern } from '@/lib/ui/mx';
import { mxPrompt } from '@/lib/ui/sign';
import { mxSteps } from '@/lib/ui/steps';
import { AvailableBalance, SheetFrame } from '../sheet';
import { Button, Pill } from '../ui/button';
import { AlertIcon, CardIcon, ChevronDownIcon, ChevronRightIcon, Flag, GlobeIcon, InfoIcon, LockIcon, Spinner } from '../ui/icons';
import { AmountInput, TextField } from '../ui/inputs';
import { BusyOverlay, DoneScreen, NoticeScreen, WaitingScreen } from '../ui/outcome';
import { StatusSteps } from '../ui/progress';
import { useReceiptDownload } from '../ui/use-receipt';

const EXPLORER = 'https://amoy.polygonscan.com';
const usd = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num2 = (v: string | null | undefined) => (v ? Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
const short = (v: string) => (v.length > 16 ? `${v.slice(0, 8)}…${v.slice(-5)}` : v);

/**
 * Withdraw → Mexico (specs/003-cash-out-mexico-transak): the user sells their USDC with Transak and receives
 * pesos on their own card. The card is entered ONLY inside the Transak iframe: the app never sees it.
 * Personal data is sent to Transak and not stored.
 */

type Quote = { amountUsdc: string; rateMxn: string | null; feeMxn: string | null; receiveMxn: string | null };
type Withdrawal = {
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
type Limits = { minUsdc: string; maxPerDayUsdc: string; usedUsdc: string; remainingUsdc: string; needsDetails: boolean; active: Withdrawal | null };
type Details = { firstName: string; lastName: string; mobile: string; dob: string; addressLine1: string; addressLine2: string; city: string; state: string; postCode: string };
type Step = 'country' | 'amount' | 'details' | 'transak' | 'sign' | 'status';

const EMPTY: Details = { firstName: '', lastName: '', mobile: '', dob: '', addressLine1: '', addressLine2: '', city: '', state: '', postCode: '' };
const MX_STATES = [
  'Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua', 'Ciudad de México',
  'Coahuila', 'Colima', 'Durango', 'Estado de México', 'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco', 'Michoacán',
  'Morelos', 'Nayarit', 'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro', 'Quintana Roo', 'San Luis Potosí', 'Sinaloa',
  'Sonora', 'Tabasco', 'Tamaulipas', 'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas',
];
const ACTIVE = ['sending', 'processing', 'on_hold'];
const WAITING_CONFIRMATION = 'waiting_confirmation';


/** `demo`: the shared demo account can't withdraw (Transak asks for a code that goes to an email nobody reads). */
export function WithdrawMexicoSheet({ balance, onClose, onCashColombia, demo = false }: { balance: string | null; onClose: () => void; onCashColombia?: () => void; demo?: boolean }) {
  const api = useApi();
  const { signTypedData } = useSignTypedData();
  const [step, setStep] = useState<Step>('country');
  const [limits, setLimits] = useState<Limits | null>(null);
  const [amount, setAmount] = useState('');
  // Result of the latest quote, tied to the amount that was quoted (the "loading" state is derived).
  const [quoted, setQuoted] = useState<{ amount: string; quote?: Quote; error?: string } | null>(null);
  const [details, setDetails] = useState<Details>(EMPTY);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [withdrawal, setWithdrawal] = useState<Withdrawal | null>(null);
  const [widgetUrl, setWidgetUrl] = useState<string | null>(null);
  const [typedData, setTypedData] = useState<TypedData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const idempotencyKey = useRef<string | null>(null);
  // First time with Transak (the details were requested): Transak's guide shows all the steps.
  const [firstTime, setFirstTime] = useState(false);

  const loadLimits = useCallback(() => api<Limits>('/api/mx-withdrawals/limits').then(setLimits).catch((e) => setError(message(e))), [api]);
  useEffect(() => {
    loadLimits();
  }, [loadLimits]);

  // ------------------------------------------------------------------ amount and quote

  const amountError = (() => {
    if (!amount || !limits) return null;
    if (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) return 'Enter a valid amount (up to 2 decimals).';
    if (balance !== null && Number(amount) > Number(balance)) return 'More than your balance';
    if (Number(amount) < Number(limits.minUsdc)) return `The minimum is $${limits.minUsdc}`;
    if (Number(amount) > Number(limits.remainingUsdc)) return `You can withdraw up to $${limits.remainingUsdc} more in the next 24 hours`;
    return null;
  })();

  const wantsQuote = step === 'amount' && !!amount && !amountError;
  const quote: { state: 'idle' | 'loading' | 'ok' | 'error'; quote?: Quote; error?: string } = !wantsQuote
    ? { state: 'idle' }
    : quoted?.amount !== amount
      ? { state: 'loading' }
      : quoted.quote
        ? { state: 'ok', quote: quoted.quote }
        : { state: 'error', error: quoted.error };

  useEffect(() => {
    if (!wantsQuote) return;
    let cancelled = false;
    // Wait until typing finishes before quoting.
    const t = setTimeout(() => {
      api<{ quote: Quote }>(`/api/mx-withdrawals/quote?amountUsdc=${encodeURIComponent(amount)}`)
        .then((r) => !cancelled && setQuoted({ amount, quote: r.quote }))
        .catch((e) => !cancelled && setQuoted({ amount, error: message(e) }));
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [api, amount, wantsQuote]);

  // ------------------------------------------------------------------ inicio y Transak

  async function start(withDetails: boolean) {
    setFirstTime(withDetails);
    setError(null);
    setFieldErrors({});
    idempotencyKey.current ??= crypto.randomUUID();
    setBusy('Opening Transak');
    try {
      const r = await api<{ withdrawal: Withdrawal; widgetUrl: string }>('/api/mx-withdrawals', {
        method: 'POST',
        body: JSON.stringify({ amountUsdc: amount, idempotencyKey: idempotencyKey.current, details: withDetails ? details : undefined }),
      });
      setWithdrawal(r.withdrawal);
      setWidgetUrl(r.widgetUrl);
      setStep('transak');
    } catch (e) {
      if (e instanceof ApiError && e.body.code === 'invalid_details') {
        setFieldErrors((e.body.fields as Record<string, string>) ?? {});
        setStep('details');
      }
      setError(message(e));
      if (e instanceof ApiError && e.body.code !== 'invalid_details') idempotencyKey.current = null;
    } finally {
      setBusy(null);
    }
  }

  const attach = useCallback(
    async (orderId: string, w: Withdrawal | null = withdrawal): Promise<boolean> => {
      if (!w) return false;
      setBusy('Checking your Transak order');
      setError(null);
      try {
        const r = await api<{ withdrawal: Withdrawal; typedData: TypedData }>(`/api/mx-withdrawals/${w.id}/order`, { method: 'POST', body: JSON.stringify({ orderId }) });
        setWithdrawal(r.withdrawal);
        setTypedData(r.typedData);
        setStep('sign');
        return true;
      } catch (e) {
        setError(message(e));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [api, withdrawal],
  );

  const cancel = useCallback(
    async (reason: 'closed' | 'not_signed') => {
      if (!withdrawal) return onClose();
      setBusy('Cancelling');
      try {
        const r = await api<{ withdrawal: Withdrawal }>(`/api/mx-withdrawals/${withdrawal.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
        setWithdrawal(r.withdrawal);
      } catch {
        // If it already advanced, its real state is shown.
        const r = await api<{ withdrawal: Withdrawal }>(`/api/mx-withdrawals/${withdrawal.id}`).catch(() => null);
        if (r) setWithdrawal(r.withdrawal);
      } finally {
        setBusy(null);
        idempotencyKey.current = null;
        setStep('status');
      }
    },
    [api, onClose, withdrawal],
  );

  async function signAndSubmit() {
    if (!withdrawal || !typedData) return;
    setError(null);
    try {
      setBusy(WAITING_CONFIRMATION);
      const { signature } = await signTypedData(withDomainType(typedData), {
        uiOptions: mxPrompt(withdrawal.amountUsdc),
      });
      setBusy('Sending your USDC');
      const r = await api<{ withdrawal: Withdrawal }>(`/api/mx-withdrawals/${withdrawal.id}/submit`, { method: 'POST', body: JSON.stringify({ signature }) });
      setWithdrawal(r.withdrawal);
      setStep('status');
    } catch (e) {
      if (e instanceof ApiError && e.body.code === 'authorization_expired') {
        const r = await api<{ withdrawal: Withdrawal }>(`/api/mx-withdrawals/${withdrawal.id}`).catch(() => null);
        if (r) setWithdrawal(r.withdrawal);
        // That withdrawal finished: the next attempt carries a new key.
        idempotencyKey.current = null;
        setStep('status');
      } else setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  // In-progress state: polled until it ends (the server updates it against the chain and Transak).
  useEffect(() => {
    if (step !== 'status' || !withdrawal || !ACTIVE.includes(withdrawal.status)) return;
    const t = setInterval(() => {
      setNow(Date.now());
      api<{ withdrawal: Withdrawal }>(`/api/mx-withdrawals/${withdrawal.id}`)
        .then((r) => setWithdrawal(r.withdrawal))
        .catch(() => undefined);
    }, 4000);
    return () => clearInterval(t);
  }, [api, step, withdrawal]);

  async function openActive() {
    const a = limits?.active;
    if (!a) return;
    setWithdrawal(a);
    setAmount(a.amountUsdc);
    // Awaiting signature: the same authorization is requested again (the order is already verified).
    if (a.status === 'awaiting_signature' && a.transakOrderId) {
      if (await attach(a.transakOrderId, a)) return;
    }
    setStep('status');
  }

  // ------------------------------------------------------------------ screens

  const overlay = busy && busy !== WAITING_CONFIRMATION ? <BusyOverlay label={busy} /> : null;
  const errorBox = error ? <ErrorBox text={error} /> : null;
  const sub = <AvailableBalance balance={balance} />;
  // Visible steps: amount → (details, first time only) → Transak → confirm.
  const total = limits?.needsDetails || firstTime ? 4 : 3;
  const stepNo = (s: 'amount' | 'details' | 'transak' | 'sign'): [number, number] =>
    total === 4 ? [{ amount: 1, details: 2, transak: 3, sign: 4 }[s], 4] : [{ amount: 1, details: 1, transak: 2, sign: 3 }[s], 3];

  if (step === 'country') {
    // A withdrawal left in "created" (Transak opened without confirming) doesn't block: the server replaces it.
    const blocked = !!limits?.active && limits.active.status !== 'created';
    return (
      <SheetFrame title="Withdraw" subtitle={sub} mobileTitle="large" aside={sub} onClose={onClose} overlay={overlay}>
        <p className="-mt-3 text-base leading-relaxed text-muted lg:mt-0">Move your dollars to a card or account in your name.</p>
        {blocked && (
          <div role="status" className="mt-5 flex gap-2.5 rounded-[18px] bg-amber-tint px-3.5 py-3 text-amber">
            <InfoIcon className="mt-0.5 w-[18px] h-[18px] shrink-0" />
            <span className="text-sm text-body">
              You already have a withdrawal in progress. You can start a new one when it finishes.{' '}
              <button type="button" onClick={openActive} className="inline-flex min-h-11 items-center font-semibold text-hero underline">
                See it
              </button>
            </span>
          </div>
        )}
        <ul className="mt-6 flex flex-col gap-2.5">
          <li>
            {demo ? (
              <div aria-disabled className="flex items-center gap-3.5 rounded-[20px] bg-surface p-4">
                <Flag country="MX" size={40} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-lead font-semibold text-muted">Mexico</span>
                  <span className="text-sm text-muted">To your own debit card · via Transak</span>
                </span>
                <Pill tone="muted" className="shrink-0 whitespace-nowrap">Not available in demo</Pill>
              </div>
            ) : (
              <button
                type="button"
                disabled={blocked || !limits}
                onClick={() => setStep('amount')}
                className="b-press flex w-full items-center gap-3.5 rounded-[20px] border-[1.5px] border-line-strong bg-white p-4 text-left shadow-card transition-colors hover:border-hero disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-line-strong"
              >
                <Flag country="MX" size={40} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-lead font-semibold text-ink">Mexico</span>
                  <span className="text-sm text-muted">To your own debit card · via Transak</span>
                </span>
                {limits ? <ChevronRightIcon className="w-5 h-5 text-hero" strokeWidth={2.2} /> : <Spinner className="w-4 h-4 text-muted" />}
              </button>
            )}
          </li>
          <li>
            <div aria-disabled className="flex items-center gap-3.5 rounded-[20px] bg-surface p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-muted">
                <GlobeIcon className="w-5 h-5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-lead font-semibold text-muted">More countries</span>
                <span className="text-sm text-muted">We&apos;re adding new destinations</span>
              </span>
              <Pill tone="muted">Soon</Pill>
            </div>
          </li>
        </ul>
        {/* Withdrawing to a Colombian account lives in Send → Bank account: a button that leads there (before it was loose text). */}
        {onCashColombia && (
          <button type="button" onClick={onCashColombia} className="mt-4 flex min-h-11 w-full items-center justify-between gap-3 rounded-[18px] bg-surface px-4 py-3 text-left">
            <span className="flex items-center gap-3">
              <Flag country="CO" size={28} />
              <span className="flex flex-col">
                <span className="text-copy font-semibold text-ink">Pesos to a bank in Colombia?</span>
                <span className="text-meta text-muted">Use Bank account, in Send</span>
              </span>
            </span>
            <ChevronRightIcon className="w-5 h-5 shrink-0 text-muted" strokeWidth={2.2} />
          </button>
        )}
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'amount') {
    const ready = !!amount && !amountError && quote.state === 'ok';
    const max = limits && balance !== null ? Math.min(Number(balance), Number(limits.remainingUsdc)) : null;
    const q = quote.state === 'ok' ? quote.quote : undefined;
    return (
      <SheetFrame
        title="Withdraw to Mexico"
        subtitle={sub}
        // As in Colombia: pill with the flag in the center of the mobile header.
        center={
          <span className="flex h-10 items-center gap-2 rounded-full bg-surface pl-1.5 pr-3.5">
            <Flag country="MX" size={28} />
            <span className="text-sm font-semibold text-ink">Withdraw to Mexico</span>
          </span>
        }
        aside={<span className="w-11" />}
        onBack={() => setStep('country')}
        onClose={onClose}
        overlay={overlay}
        progress={stepNo('amount')}
        footer={
          <Button onClick={() => (limits?.needsDetails ? setStep('details') : start(false))} disabled={!ready || !!busy} className="w-full">
            Continue
          </Button>
        }
      >
        <section className="flex flex-col items-center pt-2">
          <AmountInput
            label="You withdraw"
            value={amount}
            onChange={(v) => {
              setAmount(v);
              idempotencyKey.current = null;
            }}
            maxDecimals={2}
            invalid={!!amountError}
            autoFocus
          />
          <p className={`mt-2 min-h-5 text-center text-sm ${amountError ? 'font-semibold text-danger' : 'text-muted'}`} aria-live="polite">
            {amountError ?? (limits ? `Min $${Number(limits.minUsdc)} · up to $${Number(limits.maxPerDayUsdc)} per 24 hours` : '')}
          </p>
          {balance !== null && (
            <div className="mt-1.5 flex items-center gap-2 text-sm text-muted tabular-nums">
              {/* On desktop the balance is already in the header ("$X available"): here only Max remains. */}
              <span className="lg:hidden">Balance ${usd(balance)}</span>
              {max !== null && max > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setAmount(floor2(String(max)));
                    // New amount, new attempt (as when typing it): otherwise the server treats it as a repeat.
                    idempotencyKey.current = null;
                  }}
                  className="-my-2 inline-flex min-h-11 items-center"
                >
                  <span className="rounded-full bg-surface px-3 py-1.5 text-meta font-bold text-hero">Max</span>
                </button>
              )}
            </div>
          )}
        </section>

        <div className="mt-7" aria-live="polite">
          {quote.state === 'loading' && (
            <p className="flex items-center justify-center gap-2 rounded-[22px] bg-surface px-5 py-5 text-sm text-muted">
              <Spinner className="w-4 h-4" /> Getting a quote from Transak…
            </p>
          )}
          {quote.state === 'error' && <ErrorBox text={quote.error ?? 'Could not get a quote. Try again.'} />}
          {q && (
            <>
              <dl className="b-rise flex flex-col rounded-[22px] bg-surface px-[18px] py-1">
                <Line label="Rate" value={`$1 ≈ ${q.rateMxn ?? '—'} MXN`} />
                <Line label="Transak fee" value={`${num2(q.feeMxn)} MXN`} />
                <Line label="Network fee" value="Covered by the app" positive />
                <Line label="You receive about" value={`${num2(q.receiveMxn)} MXN`} strong />
              </dl>
              <p className="mt-2.5 px-1 text-meta text-muted">Transak sets the final peso amount when it receives your dollars. It may vary slightly.</p>
            </>
          )}
        </div>

        <ol className="mt-5 flex flex-col gap-2.5 px-1">
          {[
            'Our partner Transak converts your dollars to pesos',
            'The first time, you add your debit card with them',
            'Pesos land on your card',
          ].map((t, i) => (
            <li key={t} className="flex items-start gap-3 text-sm leading-snug text-body">
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-tint text-xs font-bold text-hero">{i + 1}</span>
              {t}
            </li>
          ))}
        </ol>
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'details') {
    const set = (k: keyof Details) => (v: string) => {
      setDetails((d) => ({ ...d, [k]: v }));
      setFieldErrors((errs) => {
        const rest = { ...errs };
        delete rest[k];
        return rest;
      });
    };
    const field = (k: keyof Details, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
      <TextField {...props} label={label} value={details[k]} onChange={(e) => set(k)(e.target.value)} error={fieldErrors[k] ?? null} />
    );
    return (
      <SheetFrame
        title="Your details"
        aside={<Pill tone="tint">Only the first time</Pill>}
        onBack={() => setStep('amount')}
        onClose={onClose}
        overlay={overlay}
        progress={stepNo('details')}
        footer={
          <Button onClick={() => start(true)} busy={!!busy} className="w-full">
            Continue to Transak
          </Button>
        }
      >
        <p className="-mt-2 text-copy leading-relaxed text-muted lg:mt-0">Exactly as on your ID. Transak needs them to pay you, and the card must be in this name.</p>
        <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {field('firstName', 'First name(s)', { autoComplete: 'given-name' })}
          {field('lastName', 'Last name(s)', { autoComplete: 'family-name' })}
          <TextField
            label="Mobile phone"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="33 1234 5678"
            value={details.mobile}
            onChange={(e) => set('mobile')(e.target.value)}
            error={fieldErrors.mobile ?? null}
            trailing={<span className="order-first -ml-1 mr-1 shrink-0 text-copy font-semibold text-muted">+52</span>}
          />
          {field('dob', 'Date of birth', { type: 'date', autoComplete: 'bday' })}
        </div>
        <h3 className="mt-7 text-copy font-semibold text-ink">Home address in Mexico</h3>
        <div className="mt-3 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="sm:col-span-2">{field('addressLine1', 'Street and number', { autoComplete: 'address-line1', placeholder: 'Av. Chapultepec 123, Int. 4' })}</div>
          {field('addressLine2', 'Colonia (optional)', { autoComplete: 'address-line2' })}
          {field('city', 'City', { autoComplete: 'address-level2' })}
          <label className="flex flex-col gap-1.5">
            <span className="px-1 text-sm font-semibold text-ink">State</span>
            <span
              className={`relative flex h-14 items-center rounded-2xl border-[1.5px] bg-white transition-shadow focus-within:border-hero focus-within:shadow-[0_0_0_4px_rgba(27,78,155,0.12)] ${
                fieldErrors.state ? 'border-danger' : 'border-line-strong'
              }`}
            >
              <select
                value={details.state}
                onChange={(e) => set('state')(e.target.value)}
                aria-invalid={!!fieldErrors.state || undefined}
                className="h-full w-full appearance-none rounded-2xl bg-transparent pl-4 pr-10 text-base text-ink outline-none"
              >
                <option value="">Choose…</option>
                {MX_STATES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <ChevronDownIcon className="pointer-events-none absolute right-3.5 w-[18px] h-[18px] text-muted" strokeWidth={2.2} />
            </span>
            {fieldErrors.state && <span className="px-1 text-meta font-semibold text-danger">{fieldErrors.state}</span>}
          </label>
          {field('postCode', 'Postal code', { inputMode: 'numeric', maxLength: 5, autoComplete: 'postal-code', placeholder: '44160' })}
        </div>
        <p className="mt-5 flex gap-2.5 rounded-[18px] bg-surface px-4 py-3 text-sm text-body">
          <LockIcon className="mt-0.5 w-4 h-4 shrink-0 text-hero" strokeWidth={2.2} />
          We send these details only to Transak, so you don&apos;t type them again there. We don&apos;t keep them. Transak may also ask for an ID and a selfie.
        </p>
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'transak' && widgetUrl) {
    const guide = firstTime
      ? [
          'Enter the code Transak emails you',
          'Verify your identity (ID and a selfie)',
          'Wallet type: choose Private Wallet',
          'Add your debit card in your name',
          'Check the order and tap Confirm order',
        ]
      : ['Wallet type: choose Private Wallet. This wallet is yours.', 'Check your card and tap Confirm order.'];
    return (
      <SheetFrame
        title="Complete in Transak"
        subtitle={firstTime ? 'First time with Transak' : 'Secure screen · Transak'}
        onClose={() => cancel('closed')}
        overlay={overlay}
        progress={stepNo('transak')}
      >
        <ol className="flex flex-col gap-2.5 rounded-[22px] bg-surface px-[18px] py-4">
          {guide.map((t, i) => (
            <li key={t} className="flex items-start gap-3 text-sm text-body">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold text-hero">{i + 1}</span>
              <span className="pt-0.5">{t}</span>
            </li>
          ))}
        </ol>
        {firstTime && (
          <p className="mt-3 flex gap-2 px-1 text-meta leading-relaxed text-muted">
            <InfoIcon className="mt-0.5 w-4 h-4 shrink-0" />
            If Transak can&apos;t use your camera, tap Open Link there and finish the selfie in your browser. This screen updates by itself.
          </p>
        )}
        {/* The screen belongs to Transak (iframe): its content can't be redesigned from here. */}
        <TransakFrame url={widgetUrl} onOrder={(id) => attach(id)} onClose={() => cancel('closed')} />
        <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-meta text-muted">
          <LockIcon className="w-3.5 h-3.5" strokeWidth={2.2} />
          Your card goes straight to Transak. We&apos;ll continue as soon as Transak confirms.
        </p>
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'sign' && withdrawal) {
    const signing = busy === WAITING_CONFIRMATION;
    return (
      <SheetFrame
        title="Confirm withdrawal"
        subtitle={sub}
        onClose={() => cancel('not_signed')}
        disabled={!!busy && !signing}
        overlay={overlay}
        progress={stepNo('sign')}
        footer={
          <div className="flex flex-col gap-1.5">
            <Button onClick={signAndSubmit} busy={!!busy} className="w-full">
              {signing ? 'Waiting for your signature…' : 'Sign and withdraw'}
            </Button>
            <Button variant="ghost" size="md" onClick={() => cancel('not_signed')} disabled={!!busy} className="w-full">
              Cancel
            </Button>
            <p className="text-center text-meta text-muted">Signing is free. Your dollars only leave your wallet after you sign.</p>
          </div>
        }
      >
        <section className="flex flex-col items-center text-center">
          <span className="text-sm font-medium text-muted">You receive about</span>
          <p className="mt-1.5 text-amount font-semibold leading-none tracking-[-0.05em] tabular-nums">
            {num2(withdrawal.quote?.receiveMxn)}
            <span className="ml-1.5 text-xl font-bold tracking-normal text-hero">MXN</span>
          </p>
          <p className="mt-2.5 text-copy text-muted">
            for <span className="font-semibold text-ink">${usd(withdrawal.amountUsdc)}</span> from your balance
          </p>
        </section>
        {withdrawal.cardLast4 && (
          <div className="mt-6 flex items-center gap-3 rounded-[18px] border border-line px-4 py-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-tint text-hero">
              <CardIcon className="w-5 h-5" />
            </span>
            <span className="flex flex-col">
              <span className="text-copy font-semibold text-ink">Your debit card •••• {withdrawal.cardLast4}</span>
              <span className="text-meta text-muted">Added in Transak</span>
            </span>
          </div>
        )}
        <dl className="mt-3 flex flex-col divide-y divide-line-strong/60 rounded-[22px] bg-surface px-[18px] py-1">
          <Line label="Rate" value={`$1 ≈ ${withdrawal.quote?.rateMxn ?? '—'} MXN`} />
          <Line label="Transak fee" value={`${num2(withdrawal.quote?.feeMxn)} MXN`} />
          <Line label="Network fee" value="Covered by the app" positive />
          {withdrawal.transakOrderId && <Line label="Transak order" value={short(withdrawal.transakOrderId)} mono />}
        </dl>
        <p className="mt-3 flex gap-2 px-1 text-meta leading-relaxed text-muted">
          <InfoIcon className="mt-0.5 w-4 h-4 shrink-0" />
          Transak sets the final peso amount when it receives your dollars. It may vary slightly.
        </p>
        {errorBox}
      </SheetFrame>
    );
  }

  return (
    <StatusScreen
      withdrawal={withdrawal}
      now={now}
      onClose={onClose}
      onRetry={() => {
        setWithdrawal(null);
        setTypedData(null);
        idempotencyKey.current = null;
        setStep('amount');
      }}
    />
  );
}

/** Transak iframe: listens to its events (order created / close). Only accepts messages from the iframe itself. */
function TransakFrame({ url, onOrder, onClose }: { url: string; onOrder: (orderId: string) => Promise<boolean>; onClose: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== ref.current?.contentWindow) return;
      if (!/^https:\/\/([a-z0-9-]+\.)*transak\.com$/.test(e.origin)) return;
      const data = (e.data ?? {}) as { event_id?: string; data?: Record<string, unknown> };
      // The widget opens in "the app sends the crypto" mode: Transak reports the order instead of showing the address.
      if (data.event_id === 'TRANSAK_WALLET_REDIRECTION' || data.event_id === 'TRANSAK_ORDER_CREATED') {
        const d = data.data ?? {};
        const orderId = (d.orderId ?? d.id ?? (d.status as Record<string, unknown> | undefined)?.id) as string | undefined;
        if (orderId && !sent.current) {
          sent.current = true;
          // If the order couldn't be verified, a new notice (or the close) from the widget is accepted.
          onOrder(String(orderId)).then((ok) => {
            if (!ok) sent.current = false;
          });
        }
      }
      if (data.event_id === 'TRANSAK_WIDGET_CLOSE' && !sent.current) onClose();
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onOrder, onClose]);
  return (
    <div className="-mx-5 mt-4 overflow-hidden bg-white lg:mx-0 lg:rounded-3xl lg:border lg:border-line">
      <iframe ref={ref} src={url} title="Transak" allow="camera;microphone;payment" className="h-[640px] w-full border-0" />
    </div>
  );
}

function StatusScreen({ withdrawal: w, now, onClose, onRetry }: { withdrawal: Withdrawal | null; now: number; onClose: () => void; onRetry: () => void }) {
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
                <a href={`${EXPLORER}/tx/${w.depositTxHash}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-mono text-sm font-semibold text-hero">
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
                ? [{ label: 'Transaction', value: `${w.depositTxHash.slice(0, 6)}…${w.depositTxHash.slice(-6)}`, href: `${EXPLORER}/tx/${w.depositTxHash}`, copy: w.depositTxHash }]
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

function Line({ label, value, positive, strong, mono }: { label: string; value: string; positive?: boolean; strong?: boolean; mono?: boolean }) {
  return (
    // The total ("You receive about") is separated by a dotted line and larger, as on the canvas.
    <div className={`flex items-center justify-between gap-4 ${strong ? 'mt-0.5 border-t border-dashed border-line-strong pb-[13px] pt-[15px]' : 'py-[13px]'}`}>
      <dt className={`text-copy ${strong ? 'font-bold text-ink' : 'text-muted'}`}>{label}</dt>
      <dd className={`text-right tabular-nums ${strong ? 'text-title font-bold tracking-[-0.02em] text-ink' : 'text-copy font-semibold'} ${positive ? 'text-positive' : 'text-ink'} ${mono ? 'font-mono' : ''}`}>
        {value}
      </dd>
    </div>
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
