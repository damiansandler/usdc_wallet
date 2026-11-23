'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { message, withDomainType, type TypedData } from '@/lib/ui/flow';
import { DownloadReceiptButton, inputCls, PrimaryButton, ProcessingOverlay, ReceiptRow, Spinner, StatusBadge, TxRow } from './legacy-flow';
import { SheetFrame, UsdcLogo } from './sheet';

/**
 * Withdraw → México (specs/003-cash-out-mexico-transak): el usuario vende sus USDC con Transak y cobra
 * pesos en su propia tarjeta. La tarjeta se carga SOLO dentro del iframe de Transak: la app nunca la ve.
 * Los datos personales se mandan a Transak y no se guardan.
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
const SLOW_MS = 2 * 60 * 1000;
const WAITING_CONFIRMATION = 'waiting_confirmation';

const mxn = (v: string | null | undefined) => (v ? `${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN` : '—');

export function WithdrawMxSheet({ balance, onClose }: { balance: string | null; onClose: () => void }) {
  const api = useApi();
  const { signTypedData } = useSignTypedData();
  const [step, setStep] = useState<Step>('country');
  const [limits, setLimits] = useState<Limits | null>(null);
  const [amount, setAmount] = useState('');
  // Resultado de la última cotización, atado al monto que se cotizó (el estado "cargando" se deriva).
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

  const loadLimits = useCallback(() => api<Limits>('/api/mx-withdrawals/limits').then(setLimits).catch((e) => setError(message(e))), [api]);
  useEffect(() => {
    loadLimits();
  }, [loadLimits]);

  // ------------------------------------------------------------------ monto y cotización

  const amountError = (() => {
    if (!amount || !limits) return null;
    if (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) return 'Enter a valid amount (up to 2 decimals).';
    if (balance !== null && Number(amount) > Number(balance)) return `You only have ${Number(balance).toFixed(2)} USDC.`;
    if (Number(amount) < Number(limits.minUsdc)) return `The minimum withdrawal is ${limits.minUsdc} USDC.`;
    if (Number(amount) > Number(limits.remainingUsdc)) return `You can withdraw up to ${limits.remainingUsdc} USDC more in the next 24 h (limit ${limits.maxPerDayUsdc} USDC).`;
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
    // Espera a que termine de escribir antes de cotizar.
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
        // Si ya avanzó, se muestra su estado real.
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
        uiOptions: { title: 'Confirm withdrawal', description: `Withdraw ${withdrawal.amountUsdc} USDC to your card in Mexico`, buttonText: 'Sign and withdraw' },
      });
      setBusy('Sending your USDC');
      const r = await api<{ withdrawal: Withdrawal }>(`/api/mx-withdrawals/${withdrawal.id}/submit`, { method: 'POST', body: JSON.stringify({ signature }) });
      setWithdrawal(r.withdrawal);
      setStep('status');
    } catch (e) {
      if (e instanceof ApiError && e.body.code === 'authorization_expired') {
        const r = await api<{ withdrawal: Withdrawal }>(`/api/mx-withdrawals/${withdrawal.id}`).catch(() => null);
        if (r) setWithdrawal(r.withdrawal);
        setStep('status');
      } else setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  // Estado en curso: se consulta hasta que termina (el servidor lo actualiza contra la red y Transak).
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
    // Esperando firma: se pide de nuevo la misma autorización (la orden ya está verificada).
    if (a.status === 'awaiting_signature' && a.transakOrderId) {
      if (await attach(a.transakOrderId, a)) return;
    }
    setStep('status');
  }

  // ------------------------------------------------------------------ pantallas

  const overlay = busy && busy !== WAITING_CONFIRMATION ? <ProcessingOverlay detail={busy} /> : null;
  const errorBox = error ? <p className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p> : null;

  if (step === 'country') {
    // Un retiro que quedó en "created" (Transak abierto sin confirmar) no bloquea: el servidor lo reemplaza.
    const blocked = !!limits?.active && limits.active.status !== 'created';
    return (
      <SheetFrame title="Withdraw" subtitle="Move your USDC to your own card or account" onClose={onClose} overlay={overlay}>
        {blocked && (
          <p className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            You already have a withdrawal in progress.{' '}
            <button type="button" onClick={openActive} className="font-semibold underline">
              See it
            </button>{' '}
            — you can start a new one when it finishes.
          </p>
        )}
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">Where to</p>
        <button
          type="button"
          disabled={blocked || !limits}
          onClick={() => setStep('amount')}
          className="w-full flex items-center gap-4 rounded-2xl bg-white border border-slate-200 px-5 py-4 text-left hover:border-usdc disabled:opacity-50 disabled:hover:border-slate-200"
        >
          <span className="text-3xl" aria-hidden>
            🇲🇽
          </span>
          <span className="min-w-0">
            <span className="block font-semibold text-slate-900">Mexico</span>
            <span className="block text-xs text-slate-500">Mexican pesos to a debit card in your name · via Transak</span>
          </span>
          <span className="ml-auto text-slate-500">{limits ? '→' : <Spinner />}</span>
        </button>
        <div className="mt-3 flex items-center gap-4 rounded-2xl bg-white/60 border border-dashed border-slate-200 px-5 py-4 text-slate-500">
          <span className="text-3xl grayscale" aria-hidden>
            🌎
          </span>
          <span>
            <span className="block font-semibold">More countries</span>
            <span className="block text-xs">Soon</span>
          </span>
        </div>
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'amount') {
    const ready = !!amount && !amountError && quote.state === 'ok';
    const max = limits && balance !== null ? Math.min(Number(balance), Number(limits.remainingUsdc)) : null;
    return (
      <SheetFrame
        title="Withdraw to Mexico"
        subtitle="To a Mexican debit card in your name"
        onBack={() => setStep('country')}
        onClose={onClose}
        overlay={overlay}
        footer={
          <>
            <PrimaryButton onClick={() => (limits?.needsDetails ? setStep('details') : start(false))} disabled={!ready || !!busy}>
              Continue
            </PrimaryButton>
            {limits && <p className="mt-3 text-center text-xs text-slate-500">Min {limits.minUsdc} USDC · max {limits.maxPerDayUsdc} USDC per 24 h</p>}
          </>
        }
      >
        <div className="rounded-3xl bg-white border border-slate-200 p-6">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Amount</p>
          <div className="mt-2 flex items-baseline gap-2">
            <input
              inputMode="decimal"
              autoFocus
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value.replace(',', '.').trim());
                idempotencyKey.current = null;
              }}
              placeholder="0.00"
              aria-label="Amount in USDC"
              className="w-full min-w-0 text-5xl font-extrabold tracking-tighter tabular-nums bg-transparent focus:outline-none placeholder:text-slate-300"
            />
            <span className="text-xl font-bold text-usdc">USDC</span>
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span>
              Available: <b className="text-slate-700">{balance === null ? '—' : `${Number(balance).toFixed(2)} USDC`}</b>
            </span>
            {max !== null && max > 0 && (
              <button type="button" onClick={() => setAmount((Math.floor(max * 100) / 100).toFixed(2))} className="font-semibold text-usdc">
                Max
              </button>
            )}
          </div>
          {amountError && <p className="mt-3 text-sm text-rose-600">{amountError}</p>}
        </div>

        <div className="mt-4">
          {quote.state === 'loading' && (
            <p className="flex items-center gap-2 py-4 text-sm text-slate-500">
              <Spinner /> Getting a quote from Transak…
            </p>
          )}
          {quote.state === 'error' && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{quote.error}</p>}
          {quote.state === 'ok' && quote.quote && (
            <>
              <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
                <ReceiptRow label="You withdraw" value={`${quote.quote.amountUsdc} USDC`} />
                <ReceiptRow label="Rate" value={`1 USDC ≈ ${quote.quote.rateMxn} MXN`} />
                <ReceiptRow label="Transak fee" value={mxn(quote.quote.feeMxn)} />
                <ReceiptRow label="Network fee" value="Free — the app pays it" />
                <ReceiptRow label="You receive (approx.)" value={mxn(quote.quote.receiveMxn)} strong />
              </div>
              <p className="mt-2 text-xs text-slate-500">The final peso amount is set by Transak when it receives your USDC and may vary slightly.</p>
            </>
          )}
        </div>
        <p className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          <b>How it works:</b> Transak, our payments partner, converts your USDC to pesos and pays them to <b>your own</b> Mexican debit card. The first time, Transak will
          send you an email code and ask you to add your card.
          <span className="mt-2 block">
            When Transak asks <i>&quot;Where are you sending funds from?&quot;</i>, choose <b>Private Wallet</b>: your USDC Wallet is your own wallet.
          </span>
        </p>
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'details') {
    const set = (k: keyof Details) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setDetails((d) => ({ ...d, [k]: e.target.value }));
      setFieldErrors((errs) => {
        const rest = { ...errs };
        delete rest[k];
        return rest;
      });
    };
    const F = ({ k, label, cls = '', ...rest }: { k: keyof Details; label: string; cls?: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
      <label className={`flex flex-col gap-1 ${cls}`}>
        <span className="text-xs font-semibold text-slate-600">{label}</span>
        <input {...rest} value={details[k]} onChange={set(k)} className={`${inputCls} ${fieldErrors[k] ? 'border-rose-400' : ''}`} />
        {fieldErrors[k] && <span className="text-[11px] font-medium text-rose-600">{fieldErrors[k]}</span>}
      </label>
    );
    return (
      <SheetFrame
        title="Your details"
        subtitle="Needed by Transak to pay you · only the first time"
        onBack={() => setStep('amount')}
        onClose={onClose}
        overlay={overlay}
        footer={
          <PrimaryButton onClick={() => start(true)} disabled={!!busy}>
            Continue to Transak
          </PrimaryButton>
        }
      >
        <div className="rounded-3xl bg-white border border-slate-200 p-6">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">About you</p>
          <p className="mt-1 text-xs text-slate-500">Exactly as on your ID. The debit card must be in this name.</p>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {F({ k: 'firstName', label: 'First name(s)', autoComplete: 'given-name' })}
            {F({ k: 'lastName', label: 'Last name(s)', autoComplete: 'family-name' })}
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-slate-600">Mobile phone</span>
              <span className="flex">
                <span className="shrink-0 whitespace-nowrap rounded-l-xl border border-r-0 border-slate-200 bg-slate-50 px-3 text-sm flex items-center">🇲🇽 +52</span>
                <input
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="33 1234 5678"
                  value={details.mobile}
                  onChange={set('mobile')}
                  className={`${inputCls} rounded-l-none ${fieldErrors.mobile ? 'border-rose-400' : ''}`}
                />
              </span>
              {fieldErrors.mobile && <span className="text-[11px] font-medium text-rose-600">{fieldErrors.mobile}</span>}
            </label>
            {F({ k: 'dob', label: 'Date of birth', type: 'date', autoComplete: 'bday' })}
          </div>
          <p className="mt-6 text-[11px] font-bold uppercase tracking-wider text-slate-500">Home address in Mexico</p>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {F({ k: 'addressLine1', label: 'Street and number', cls: 'sm:col-span-2', autoComplete: 'address-line1', placeholder: 'Av. Chapultepec 123, Int. 4' })}
            {F({ k: 'addressLine2', label: 'Neighborhood (colonia) — optional', autoComplete: 'address-line2' })}
            {F({ k: 'city', label: 'City', autoComplete: 'address-level2' })}
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-slate-600">State</span>
              <select value={details.state} onChange={set('state')} className={`${inputCls} ${fieldErrors.state ? 'border-rose-400' : ''}`}>
                <option value="">Choose…</option>
                {MX_STATES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              {fieldErrors.state && <span className="text-[11px] font-medium text-rose-600">{fieldErrors.state}</span>}
            </label>
            {F({ k: 'postCode', label: 'Postal code', inputMode: 'numeric', maxLength: 5, autoComplete: 'postal-code', placeholder: '44160' })}
          </div>
        </div>
        <p className="mt-4 rounded-2xl border border-slate-200 bg-slate-100 px-4 py-3 text-sm text-slate-700">
          🔒 We send these details only to Transak, so you don&apos;t have to type them again there. We don&apos;t keep them. For small amounts this is usually all
          Transak needs; it may also ask for an ID and a selfie.
        </p>
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'transak' && widgetUrl) {
    return (
      <SheetFrame title="Withdraw to Mexico" subtitle="Complete the steps with Transak" onClose={() => cancel('closed')} overlay={overlay}>
        <TransakFrame url={widgetUrl} onOrder={(id) => attach(id)} onClose={() => cancel('closed')} />
        <p className="mt-3 text-center text-xs text-slate-500">This is Transak&apos;s secure screen. Your card goes straight to Transak; USDC Wallet never sees it.</p>
        {errorBox}
      </SheetFrame>
    );
  }

  if (step === 'sign' && withdrawal) {
    return (
      <SheetFrame
        title="Confirm withdrawal"
        subtitle="Last step: sign to send your USDC"
        onClose={() => cancel('not_signed')}
        overlay={overlay}
        footer={
          <>
            <PrimaryButton onClick={signAndSubmit} disabled={!!busy}>
              {busy === WAITING_CONFIRMATION ? (
                <>
                  <Spinner /> Waiting for your signature…
                </>
              ) : (
                'Sign and withdraw'
              )}
            </PrimaryButton>
            <button type="button" onClick={() => cancel('not_signed')} disabled={!!busy} className="mt-3 w-full py-3 rounded-2xl text-sm font-semibold bg-white border border-slate-200 hover:bg-slate-100">
              Cancel
            </button>
            <p className="mt-3 text-center text-xs text-slate-500">Signing is free. Your USDC only leaves your wallet after you sign.</p>
          </>
        }
      >
        <div className="rounded-3xl bg-white border border-slate-200 p-6 text-center">
          <UsdcLogo className="w-14 h-14 mx-auto" />
          <p className="mt-4 text-4xl font-extrabold tracking-tighter tabular-nums">
            {withdrawal.amountUsdc} <span className="text-lg text-usdc">USDC</span>
          </p>
          <p className="mt-1 text-sm text-slate-500">≈ {mxn(withdrawal.quote?.receiveMxn)} to your card</p>
        </div>
        <div className="mt-4 rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
          <ReceiptRow label="Transak order" value={withdrawal.transakOrderId ?? '—'} mono />
          <ReceiptRow label="Rate" value={`1 USDC ≈ ${withdrawal.quote?.rateMxn ?? '—'} MXN`} />
          <ReceiptRow label="Transak fee" value={mxn(withdrawal.quote?.feeMxn)} />
          <ReceiptRow label="Network fee" value="Free — the app pays it" />
        </div>
        {errorBox}
      </SheetFrame>
    );
  }

  return <StatusScreen withdrawal={withdrawal} now={now} onClose={onClose} onRetry={() => (setWithdrawal(null), setTypedData(null), setStep('amount'))} />;
}

/** Iframe de Transak: escucha sus eventos (orden creada / cerrar). Solo acepta mensajes del propio iframe. */
function TransakFrame({ url, onOrder, onClose }: { url: string; onOrder: (orderId: string) => Promise<boolean>; onClose: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== ref.current?.contentWindow) return;
      if (!/^https:\/\/([a-z0-9-]+\.)*transak\.com$/.test(e.origin)) return;
      const data = (e.data ?? {}) as { event_id?: string; data?: Record<string, unknown> };
      // El widget se abre en modo "la app envía la cripto": Transak avisa la orden en vez de mostrar la dirección.
      if (data.event_id === 'TRANSAK_WALLET_REDIRECTION' || data.event_id === 'TRANSAK_ORDER_CREATED') {
        const d = data.data ?? {};
        const orderId = (d.orderId ?? d.id ?? (d.status as Record<string, unknown> | undefined)?.id) as string | undefined;
        if (orderId && !sent.current) {
          sent.current = true;
          // Si la orden no se pudo verificar, se acepta un nuevo aviso (o el cierre) del widget.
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
    <div className="rounded-3xl bg-white border border-slate-200 overflow-hidden">
      <iframe ref={ref} src={url} title="Transak" allow="camera;microphone;payment" className="w-full h-[640px] border-0" />
    </div>
  );
}

function StatusScreen({ withdrawal: w, now, onClose, onRetry }: { withdrawal: Withdrawal | null; now: number; onClose: () => void; onRetry: () => void }) {
  if (!w) return null;
  const done = (
    <PrimaryButton onClick={onClose} disabled={false}>
      Done
    </PrimaryButton>
  );

  if (w.status === 'cancelled' || w.status === 'created' || w.status === 'awaiting_signature') {
    const why =
      w.status !== 'cancelled'
        ? "We couldn't resume it. Try again in a moment. If you don't sign it, it expires on its own in a few minutes."
        : w.cancelReason === 'closed'
          ? 'You closed Transak before confirming.'
          : w.cancelReason === 'not_signed'
            ? "You didn't sign the withdrawal."
            : w.cancelReason === 'expired'
              ? 'The withdrawal expired.'
              : (w.failureReason ?? 'The withdrawal was cancelled.');
    return (
      <SheetFrame title="Withdraw to Mexico" onClose={onClose}>
        <div className="flex flex-col items-center text-center pt-6">
          <div className="w-20 h-20 rounded-full bg-slate-200 text-slate-600 text-3xl flex items-center justify-center">✕</div>
          <p className="mt-5 text-2xl font-bold tracking-tight text-slate-900">{w.status === 'cancelled' ? 'Withdrawal cancelled' : 'Withdrawal not completed'}</p>
          <p className="mt-2 text-sm text-slate-500">
            {why} <b>No money was moved.</b>
          </p>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-3">
          <button type="button" onClick={onClose} className="py-4 rounded-2xl text-sm font-semibold bg-white border border-slate-200 hover:bg-slate-100">
            Back to home
          </button>
          <PrimaryButton onClick={onRetry} disabled={false}>
            Try again
          </PrimaryButton>
        </div>
      </SheetFrame>
    );
  }

  if (w.status === 'failed' || w.status === 'refunded') {
    const refunded = w.status === 'refunded';
    return (
      <SheetFrame title="Withdraw to Mexico" onClose={onClose} footer={done}>
        <div className="flex flex-col items-center text-center pt-6">
          {refunded ? <div className="w-20 h-20 rounded-full bg-amber-500 text-white text-4xl flex items-center justify-center">↺</div> : <StatusBadge state="failed" />}
          <p className="mt-5 text-2xl font-bold tracking-tight text-slate-900">{refunded ? 'Transak is returning your USDC' : 'The withdrawal failed'}</p>
          <p className="mt-2 max-w-md text-sm text-slate-500">
            {refunded
              ? `Transak couldn't pay your card, so it is sending the ${w.amountUsdc} USDC back. If they don't reach your wallet, contact support with the order number.`
              : (w.failureReason ?? 'Something went wrong.')}
          </p>
        </div>
        <div className="mt-6 rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
          <ReceiptRow label="Amount" value={`${w.amountUsdc} USDC`} />
          {w.transakOrderId && <ReceiptRow label="Transak order" value={w.transakOrderId} mono />}
          {w.depositTxHash && <TxRow hash={w.depositTxHash} />}
        </div>
      </SheetFrame>
    );
  }

  if (w.status === 'completed') {
    const f = w.final ?? w.quote;
    return (
      <SheetFrame
        title="Withdraw to Mexico"
        onClose={onClose}
        footer={
          <div className="flex flex-col gap-3">
            <DownloadReceiptButton url={`/api/mx-withdrawals/${w.id}/receipt`} filename={`withdrawal-receipt-${w.id.slice(0, 8)}.pdf`} />
            {done}
          </div>
        }
      >
        <div className="flex flex-col items-center text-center pt-6">
          <StatusBadge state="done" />
          <p className="mt-5 text-2xl font-bold tracking-tight text-slate-900">Pesos sent to your card</p>
          <p className="mt-1 text-sm text-slate-500">
            {mxn(f?.receiveMxn)} to {w.cardLast4 ? `card •••• ${w.cardLast4}` : 'your card'}
          </p>
          {w.testnetAssumed && (
            <p className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
              Testnet: Transak staging didn&apos;t confirm the payment, so the app marked it as sent after 30 seconds. No real pesos were paid.
            </p>
          )}
        </div>
        <div className="mt-8 rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
          <ReceiptRow label="Withdrawn" value={`${w.amountUsdc} USDC`} />
          <ReceiptRow label="Received" value={mxn(f?.receiveMxn)} strong />
          <ReceiptRow label="Rate" value={`1 USDC = ${f?.rateMxn ?? '—'} MXN`} />
          <ReceiptRow label="Transak fee" value={mxn(f?.feeMxn)} />
          <ReceiptRow label="Network fee" value="Free — paid by the app" />
          <ReceiptRow label="Card" value={w.cardLast4 ? `•••• ${w.cardLast4}` : 'Your card'} />
          {w.transakOrderId && <ReceiptRow label="Transak order" value={w.transakOrderId} mono />}
          {w.depositTxHash && <TxRow hash={w.depositTxHash} />}
          <ReceiptRow label="Date" value={new Date(w.completedAt ?? w.updatedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} />
        </div>
      </SheetFrame>
    );
  }

  // En curso
  const steps = ['Sending your USDC', 'Transak is processing', 'Pesos sent to your card'];
  const doneSteps = w.status === 'sending' ? 0 : 1;
  const slow = now - w.updatedAt > SLOW_MS;
  const notice = w.status === 'on_hold' ? w.notice : w.notice ?? (slow ? 'This is taking longer than usual. Your withdrawal is still on its way — no need to do anything.' : null);
  return (
    <SheetFrame title="Withdrawal in progress" subtitle={`${w.amountUsdc} USDC → Mexico`} onClose={onClose}>
      <div className="rounded-3xl bg-white border border-slate-200 p-6">
        <ol className="space-y-5">
          {steps.map((s, i) => {
            const state = i < doneSteps ? 'done' : i === doneSteps ? 'now' : 'todo';
            return (
              <li key={s} className="flex items-center gap-3">
                {state === 'done' ? (
                  <span className="w-7 h-7 rounded-full bg-emerald-500 text-white flex items-center justify-center text-sm">✓</span>
                ) : state === 'now' ? (
                  <span className="w-7 h-7 rounded-full bg-usdc/10 text-usdc flex items-center justify-center">
                    <Spinner />
                  </span>
                ) : (
                  <span className="w-7 h-7 rounded-full border-2 border-slate-200" />
                )}
                <span className={state === 'todo' ? 'text-slate-500' : 'font-semibold text-slate-900'}>{s}</span>
              </li>
            );
          })}
        </ol>
      </div>
      {notice && <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{notice}</p>}
      <button type="button" onClick={onClose} className="mt-6 w-full py-3 rounded-2xl text-sm font-semibold bg-white border border-slate-200 hover:bg-slate-100">
        Back to home
      </button>
    </SheetFrame>
  );
}
