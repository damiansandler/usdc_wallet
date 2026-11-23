'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { useDialog } from '@/lib/use-dialog';
import {
  DownloadReceiptButton,
  iconBtnCls,
  PrimaryButton,
  ProcessingOverlay,
  ReceiptRow,
  StatusBadge,
  TxRow,
} from './legacy-flow';

type Fees = { card: string; chargebackProtection: string; gas: string; network: string; fx: string; total: string };

type Quote = { amountUsdc: string; fees: Fees; totalUsd: string; remainingTodayUsdc: string; maxPerPurchaseUsdc?: string };

type PurchaseStatus =
  | 'created'
  | 'processing'
  | 'in_review'
  | 'paid'
  | 'forwarding'
  | 'deposited'
  | 'failed'
  | 'delayed'
  | 'refunded'
  | 'charged_back';

type Purchase = {
  id: string;
  status: PurchaseStatus;
  amountUsdc: string;
  totalUsd: string;
  fees: Fees;
  coinflowPaymentId: string | null;
  forwardTxHash: string | null;
  failure: { category: string; message: string } | null;
  notice: string | null;
  createdAt: number;
  depositedAt: number | null;
};

const PRESETS = ['10', '25', '50'];
const MIN = 5;
const TERMINAL: PurchaseStatus[] = ['deposited', 'failed', 'refunded', 'charged_back'];

type Step = 'amount' | 'pay' | 'status';

/** Add funds: monto (con fees al instante) → pantalla de pago de Coinflow → estado → recibo. */
export function AddFundsSheet({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const [step, setStep] = useState<Step>('amount');
  const [amount, setAmount] = useState('');
  const [remaining, setRemaining] = useState<string | null>(null);
  /** Máximo por compra (lo informa el servidor; Coinflow sandbox no acepta más de 100). */
  const [maxPer, setMaxPer] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  /** Error de la última cotización, con el monto al que corresponde. */
  const [quoteError, setQuoteError] = useState<{ amount: string; message: string } | null>(null);
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const value = amount.trim();
  const amountValid = /^\d+(\.\d{1,2})?$/.test(value) && Number(value) >= MIN;
  const overMax = amountValid && maxPer !== null && Number(value) > Number(maxPer);
  const overLimit = amountValid && !overMax && remaining !== null && Number(value) > Number(remaining);
  const amountError = !value
    ? null
    : !/^\d*(\.\d{0,2})?$/.test(value)
      ? 'Use up to 2 decimals'
      : Number(value) < MIN
        ? `The minimum is ${MIN} USDC`
        : overMax
          ? `The maximum per purchase is ${maxPer} USDC`
          : overLimit
          ? `You can add up to ${remaining} USDC more today`
          : null;
  // La cotización vale solo si es del monto que se ve ahora.
  const quoteReady = !!quote && amountValid && Number(quote.amountUsdc) === Number(value);
  const currentQuoteError = quoteError && quoteError.amount === value ? quoteError.message : null;
  const quoting = amountValid && !overLimit && !overMax && !quoteReady && !currentQuoteError;

  // Cupo restante del día (la cotización mínima lo informa).
  useEffect(() => {
    api<Quote>('/api/purchases/quote', { method: 'POST', body: JSON.stringify({ amountUsdc: String(MIN) }) })
      .then((q) => {
        setRemaining(q.remainingTodayUsdc);
        if (q.maxPerPurchaseUsdc) setMaxPer(q.maxPerPurchaseUsdc);
      })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.body.code === 'limit') setRemaining('0');
      });
  }, [api]);

  // Fees al instante: se cotiza un momento después de que el usuario deja de escribir.
  useEffect(() => {
    if (step !== 'amount' || !amountValid || overLimit || overMax) return;
    let cancelled = false;
    const id = setTimeout(async () => {
      try {
        const q = await api<Quote>('/api/purchases/quote', { method: 'POST', body: JSON.stringify({ amountUsdc: value }) });
        if (cancelled) return;
        setQuote(q);
        setRemaining(q.remainingTodayUsdc);
      } catch (e) {
        if (!cancelled) setQuoteError({ amount: value, message: message(e) });
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [api, step, value, amountValid, overLimit, overMax]);

  async function startPayment() {
    setBusy('Opening secure checkout');
    setError(null);
    try {
      const r = await api<{ purchase: Purchase; checkoutUrl: string }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({ amountUsdc: value }),
      });
      setPurchase(r.purchase);
      setCheckoutUrl(r.checkoutUrl);
      setStep('pay');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  // Aviso de la pantalla de Coinflow: el pago terminó (trae el paymentId).
  const reported = useRef(false);
  useEffect(() => {
    if (step !== 'pay' || !checkoutUrl || !purchase) return;
    const origin = new URL(checkoutUrl).origin;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      const { success, paymentId } = readCoinflowMessage(event.data);
      if (!success && !paymentId) return;
      setStep('status');
      if (paymentId && !reported.current) {
        reported.current = true;
        api<{ purchase: Purchase }>(`/api/purchases/${purchase.id}/payment`, { method: 'POST', body: JSON.stringify({ paymentId }) })
          .then((r) => setPurchase(r.purchase))
          .catch(() => undefined); // el webhook o la consulta a Coinflow lo resuelven igual
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [api, step, checkoutUrl, purchase]);

  // Seguimiento: mientras paga (por si Coinflow no avisa) y después, hasta un estado final.
  useEffect(() => {
    if ((step !== 'pay' && step !== 'status') || !purchase || TERMINAL.includes(purchase.status)) return;
    const every = step === 'pay' ? 4000 : purchase.status === 'delayed' || purchase.status === 'in_review' ? 8000 : 2500;
    const id = setTimeout(async () => {
      try {
        const r = await api<{ purchase: Purchase }>(`/api/purchases/${purchase.id}`);
        setPurchase(r.purchase);
        if (step === 'pay' && r.purchase.status !== 'created') setStep('status');
      } catch {
        setPurchase((p) => (p ? { ...p } : p)); // reintenta en el próximo ciclo
      }
    }, every);
    return () => clearTimeout(id);
  }, [api, step, purchase]);

  const restart = () => {
    setPurchase(null);
    setCheckoutUrl(null);
    reported.current = false;
    setStep('amount');
  };

  const back = () => (step === 'pay' ? setStep('amount') : onClose());
  const dialogRef = useDialog<HTMLDivElement>(onClose, !busy);
  const subtitle = { amount: 'Pay with card', pay: 'Secure checkout · Coinflow', status: 'Purchase status' }[step];

  return (
    <div ref={dialogRef} tabIndex={-1} className="fixed inset-0 lg:left-64 z-50 flex justify-center bg-slate-100 lg:bg-slate-50 outline-none" role="dialog" aria-modal aria-label="Add funds">
      <div className="relative w-full max-w-md lg:max-w-none h-full flex flex-col bg-slate-50 border-x border-slate-200/80 shadow-xl lg:border-0 lg:shadow-none lg:overflow-y-auto">
        <header className="flex items-center justify-between gap-3 px-5 pt-safe pb-3 bg-slate-50/90 backdrop-blur border-b border-slate-200/70 lg:justify-start lg:gap-5 lg:px-10 lg:pt-8 lg:pb-6 lg:border-0 lg:bg-transparent lg:backdrop-blur-none">
          {step === 'status' ? (
            <span className="w-9" />
          ) : (
            <button type="button" onClick={back} disabled={!!busy} aria-label="Back" className={`${iconBtnCls} lg:w-12 lg:h-12`}>
              ←
            </button>
          )}
          <div className="text-center lg:text-left min-w-0">
            <p className="text-sm font-bold text-slate-900 lg:text-3xl lg:font-semibold lg:tracking-tight">Add funds</p>
            <p className="text-[11px] text-slate-500 lg:text-sm lg:mt-1">{subtitle}</p>
          </div>
          <button type="button" onClick={onClose} disabled={!!busy} aria-label="Close" className={`${iconBtnCls} lg:ml-auto lg:w-11 lg:h-11`}>
            ✕
          </button>
        </header>

        <div className={`flex-1 overflow-y-auto flex flex-col lg:flex-none lg:overflow-visible lg:pt-6 lg:pb-6 lg:px-[max(2.5rem,calc((100%-600px)/2))] ${step === 'pay' ? '' : 'px-5 pt-5 pb-4'}`}>
          {step === 'amount' && (
            <div className="flex flex-col gap-4">
              {/* Un solo panel: monto + atajos arriba y el resumen de fees abajo, separados por una línea. */}
              <section className="rounded-[28px] bg-white border border-slate-200/80 shadow-glow-blue overflow-hidden">
                <div className="px-5 pt-8 pb-6 text-center bg-gradient-to-b from-blue-50/60 to-white">
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">You receive</p>
                  <div className="mt-3 flex items-baseline justify-center gap-2">
                    <input
                      autoFocus
                      inputMode="decimal"
                      placeholder="0"
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value.replace(',', '.'));
                        setError(null);
                      }}
                      aria-label="Amount in USDC"
                      // field-sizing: content: el ancho sigue al texto, así "USDC" queda pegado al número.
                      className="field-sizing-content min-w-[1ch] max-w-[60vw] bg-transparent text-center text-7xl font-extrabold tracking-tighter text-slate-900 tabular-nums caret-usdc placeholder:text-slate-200 focus:outline-none"
                    />
                    <span className="text-2xl font-extrabold text-usdc">USDC</span>
                  </div>
                  <p className={`mt-2 h-4 text-[11px] font-medium ${amountError ? 'text-rose-600' : 'text-slate-500'}`}>
                    {amountError ?? (remaining === null ? '' : `Min ${MIN} · up to ${formatPlain(remaining)} USDC today`)}
                  </p>

                  <div className="mt-5 flex justify-center gap-2">
                    {PRESETS.map((p) => {
                      const on = Number(value) === Number(p);
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            setAmount(p);
                            setError(null);
                          }}
                          className={`min-w-[76px] px-4 py-2 rounded-full text-sm font-bold transition-all active:scale-[0.96] ${
                            on
                              ? 'bg-usdc text-white shadow-[0_6px_16px_-6px_rgba(39,117,202,0.7)]'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="border-t border-slate-100 px-5">
                  {amountValid && !overLimit && !overMax ? (
                    <FeesSummary quote={quoteReady ? quote : null} loading={quoting} error={currentQuoteError} />
                  ) : (
                    <p className="py-5 text-center text-xs text-slate-500">Enter an amount to see the fees</p>
                  )}
                </div>
              </section>
            </div>
          )}

          {step === 'pay' && checkoutUrl && (
            <iframe
              src={checkoutUrl}
              title="Coinflow secure checkout"
              allow="payment *; clipboard-write"
              className="flex-1 w-full min-h-[560px] lg:min-h-[640px] border-0 bg-white lg:rounded-3xl lg:border lg:border-slate-200"
            />
          )}

          {step === 'status' && purchase && <PurchaseProgress p={purchase} />}

          {error && (
            <p role="alert" className="mt-4 mx-5 lg:mx-0 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
        </div>

        <footer className="px-5 pt-3 pb-safe border-t border-slate-200/70 bg-slate-50 lg:border-0 lg:bg-transparent lg:pt-2 lg:pb-12 lg:px-[max(2.5rem,calc((100%-600px)/2))]">
          {step === 'amount' && (
            <div className="flex flex-col gap-2.5">
              <PrimaryButton onClick={startPayment} disabled={!quoteReady || quoting || overLimit || overMax || !!busy}>
                {quoteReady ? `Pay $${quote!.totalUsd}` : 'Continue'}
              </PrimaryButton>
              <div className="flex items-center justify-center gap-1.5 pb-1 text-[11px] font-medium text-slate-500">
                <LockIcon className="w-3 h-3" />
                <span>Secure card payment by Coinflow</span>
                <InfoTip label="Test cards">
                  Sandbox: use a Coinflow test card such as <span className="font-mono font-semibold">4242 4242 4242 4242</span>, any future
                  date and CVV 123. No real money is charged.
                </InfoTip>
              </div>
            </div>
          )}
          {step === 'pay' && <p className="pb-2 text-center text-[11px] text-slate-500">Card details go directly to Coinflow. We never see them.</p>}
          {step === 'status' && purchase && (
            <div className="flex flex-col gap-2">
              {purchase.status === 'failed' && (
                <PrimaryButton onClick={restart} disabled={false}>
                  Try again
                </PrimaryButton>
              )}
              <button
                type="button"
                onClick={onClose}
                className="w-full py-3.5 rounded-2xl bg-white hover:bg-slate-50 border-2 border-slate-200 text-sm font-bold text-slate-900"
              >
                {TERMINAL.includes(purchase.status) ? 'Done' : 'Close (keeps processing)'}
              </button>
            </div>
          )}
        </footer>

        {busy && <ProcessingOverlay detail={busy} />}
      </div>
    </div>
  );
}

/** Recibís · Fees (desplegable) · Pagás, calculado con la cotización de Coinflow. */
function FeesSummary({ quote, loading, error }: { quote: Quote | null; loading: boolean; error: string | null }) {
  const [open, setOpen] = useState(false);
  if (error) {
    return <p className="my-4 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3">{error}</p>;
  }
  const extra = quote
    ? [
        ['Card processing', quote.fees.card],
        ['Chargeback protection', quote.fees.chargebackProtection],
        ['Network gas', quote.fees.gas],
        ['Network', quote.fees.network],
        ['Currency conversion', quote.fees.fx],
      ].filter(([, v]) => Number(v) > 0)
    : [];
  const ready = !!quote && !loading;
  const shimmer = <span className="inline-block h-3 w-16 rounded-full bg-slate-100 animate-pulse align-middle" />;

  return (
    <div className="py-2 animate-[fade-up_0.35s_ease-out]">
      <div className="flex items-center justify-between py-3">
        <span className="text-sm text-slate-500">You receive</span>
        <span className="text-sm font-semibold text-slate-900 tabular-nums">{ready ? `${quote.amountUsdc} USDC` : shimmer}</span>
      </div>
      <button
        type="button"
        disabled={!ready}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between py-3 text-left"
      >
        <span className="text-sm text-slate-500 flex items-center gap-1.5">
          Fees
          <svg viewBox="0 0 24 24" className={`w-3.5 h-3.5 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
        <span className="text-sm font-semibold text-slate-900 tabular-nums">{ready ? `$${quote.fees.total}` : shimmer}</span>
      </button>
      {open && ready && (
        <div className="mb-2 rounded-2xl bg-slate-50 px-3.5 py-1">
          {extra.map(([label, v]) => (
            <div key={label} className="flex items-center justify-between py-1.5">
              <span className="text-xs text-slate-500">{label}</span>
              <span className="text-xs font-medium text-slate-700 tabular-nums">${v}</span>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between py-3.5 border-t border-dashed border-slate-200">
        <span className="text-sm font-bold text-slate-900">You pay</span>
        <span className="text-lg font-extrabold text-slate-900 tabular-nums">{ready ? `$${quote.totalUsd}` : shimmer}</span>
      </div>
    </div>
  );
}

/** Ícono de información con un mensaje que aparece al pasar el mouse o al tocarlo. */
function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
        className="w-4 h-4 rounded-full border border-slate-300 text-slate-500 hover:text-slate-700 hover:border-slate-400 text-[10px] font-bold leading-none inline-flex items-center justify-center"
      >
        i
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full right-0 mb-2 w-60 rounded-xl bg-slate-900 px-3 py-2.5 text-left text-[11px] font-medium leading-relaxed text-slate-100 shadow-xl animate-[fade-up_0.15s_ease-out] z-20"
        >
          {children}
        </span>
      )}
    </span>
  );
}

function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** "150.00" a "150"; "150.50" a "150.5". */
function formatPlain(v: string) {
  return String(Number(v));
}

const STATUS_COPY: Record<PurchaseStatus, { eyebrow: string; caption: string }> = {
  created: { eyebrow: 'Waiting for payment', caption: 'Complete the payment on the checkout page' },
  processing: { eyebrow: 'Payment processing', caption: "Your payment is still being processed. Don't retry." },
  in_review: { eyebrow: 'In review', caption: "Coinflow is reviewing the payment. We'll let you know when it's done." },
  paid: { eyebrow: 'Payment approved', caption: 'Your USDC is on the way' },
  forwarding: { eyebrow: 'Payment approved', caption: 'Sending to your wallet' },
  deposited: { eyebrow: 'Funds added', caption: 'added to your wallet' },
  failed: { eyebrow: 'Payment failed', caption: 'You were not charged' },
  delayed: { eyebrow: 'Delayed', caption: 'This is taking longer than usual. Your funds are safe.' },
  refunded: { eyebrow: 'Refunded', caption: 'The card payment was refunded' },
  charged_back: { eyebrow: 'Charged back', caption: 'The card payment was disputed' },
};

/** Títulos de los 4 mensajes de error (specs/001-add-funds/spec.md, Errores). */
const ERROR_TITLES: Record<string, string> = {
  incorrect_card_details: 'Incorrect card details',
  insufficient_funds: 'Insufficient funds',
  contact_bank: 'Contact your bank',
  card_declined: 'Card declined',
};

const STEPS: { label: string; activeLabel: string; doneWhen: PurchaseStatus[] }[] = [
  { label: 'Payment approved', activeLabel: 'Processing your card', doneWhen: ['paid', 'forwarding', 'deposited', 'delayed'] },
  { label: 'USDC received from Coinflow', activeLabel: 'Waiting for the USDC', doneWhen: ['forwarding', 'deposited'] },
  { label: 'Sent to your wallet', activeLabel: 'Sending to your wallet', doneWhen: ['deposited'] },
];

function PurchaseProgress({ p }: { p: Purchase }) {
  const done = p.status === 'deposited';
  const bad = p.status === 'failed' || p.status === 'refunded' || p.status === 'charged_back';
  const copy = STATUS_COPY[p.status];
  const current = STEPS.findIndex((s) => !s.doneWhen.includes(p.status));
  const completed = current === -1 ? STEPS.length : current;

  return (
    <div className="flex flex-col gap-4">
      <section className="relative overflow-hidden rounded-3xl bg-white border border-slate-200 shadow-glow-blue px-6 pt-8 pb-6 text-center">
        <div
          className={`pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full blur-3xl transition-colors duration-700 ${
            done ? 'bg-emerald-400/25' : bad ? 'bg-rose-400/20' : 'bg-blue-500/15'
          }`}
        />
        <div className="relative flex flex-col items-center">
          <StatusBadge state={done ? 'done' : bad ? 'failed' : 'working'} />
          <p className="mt-5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">{copy.eyebrow}</p>
          <p className="mt-1 text-5xl font-extrabold tracking-tighter text-slate-900 tabular-nums animate-[fade-up_0.5s_ease-out]">
            {p.amountUsdc}
            <span className="ml-1.5 text-xl font-bold text-slate-500">USDC</span>
          </p>
          <p className="mt-2 text-sm text-slate-600">{copy.caption}</p>

          {!done && !bad && (
            <div className="mt-5 w-full">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 mb-1.5">
                <span className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                  {STEPS[Math.max(current, 0)].activeLabel}…
                </span>
                <span className="font-mono">
                  {completed}/{STEPS.length}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-[width] duration-700 ease-out"
                  style={{ width: `${Math.max(8, (completed / STEPS.length) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {p.failure && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3">
          <p className="text-sm font-bold text-rose-900">{ERROR_TITLES[p.failure.category] ?? 'Card declined'}</p>
          <p className="mt-0.5 text-xs text-rose-800">{p.failure.message}</p>
        </div>
      )}
      {p.status === 'delayed' && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">
          {p.notice ?? 'The USDC have not arrived yet.'} Coinflow payment: <span className="font-mono">{p.coinflowPaymentId ?? '—'}</span>
        </p>
      )}
      {p.notice && p.status !== 'delayed' && !done && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">{p.notice}</p>
      )}

      {done ? (
        <>
          <section className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 animate-[fade-up_0.5s_ease-out]">
            <ReceiptRow label="You received" value={`${p.amountUsdc} USDC`} strong />
            <ReceiptRow label="Fees" value={`USD ${p.fees.total}`} />
            <ReceiptRow label="Total paid" value={`USD ${p.totalUsd}`} />
            {p.forwardTxHash && <TxRow hash={p.forwardTxHash} />}
            <ReceiptRow
              label="Date"
              value={new Date(p.depositedAt ?? p.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            />
          </section>
          <DownloadReceiptButton url={`/api/purchases/${p.id}/receipt`} filename={`purchase-receipt-${p.id.slice(0, 8)}.pdf`} />
        </>
      ) : (
        !bad && (
          <section className="rounded-2xl bg-white border border-slate-200 px-4 py-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-3">Timeline</p>
            <ol className="flex flex-col gap-3">
              {STEPS.map((s, i) => {
                const stepDone = s.doneWhen.includes(p.status);
                const active = i === current;
                return (
                  <li key={s.label} className="flex items-center gap-3">
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px] font-bold ${
                        stepDone ? 'bg-emerald-500 text-white' : active ? 'bg-white ring-2 ring-blue-500' : 'bg-white ring-2 ring-slate-200'
                      }`}
                    >
                      {stepDone ? '✓' : active ? <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" /> : null}
                    </span>
                    <span className={`text-xs ${stepDone ? 'font-semibold text-slate-900' : active ? 'font-semibold text-blue-700' : 'text-slate-500'}`}>
                      {active ? `${s.activeLabel}…` : s.label}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>
        )
      )}
    </div>
  );
}

/** Lee el aviso de la pantalla de pago de Coinflow (puede llegar como texto JSON u objeto). */
function readCoinflowMessage(raw: unknown): { success: boolean; paymentId: string | null } {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return { success: raw === 'success', paymentId: null };
    }
  }
  if (!data || typeof data !== 'object') return { success: false, paymentId: null };
  const d = data as Record<string, unknown>;
  const info = (d.info && typeof d.info === 'object' ? d.info : {}) as Record<string, unknown>;
  const paymentId = [info.paymentId, d.paymentId].find((v): v is string => typeof v === 'string' && v.length > 0) ?? null;
  return { success: d.data === 'success' || d.method === 'success' || !!paymentId, paymentId };
}

function message(e: unknown) {
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}
