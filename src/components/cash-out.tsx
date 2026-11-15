'use client';

import { useEffect, useState } from 'react';
import { usePrivy, useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { useDialog } from '@/lib/use-dialog';

const EXPLORER = 'https://amoy.polygonscan.com';

type WithdrawalStatus =
  | 'quoted'
  | 'payout_created'
  | 'awaiting_deposit'
  | 'deposit_confirmed'
  | 'executed_pending'
  | 'completed'
  | 'failed';

type Withdrawal = {
  id: string;
  status: WithdrawalStatus;
  amountUsdc: string;
  keyValue: string;
  holderName: string | null;
  quote: { exchangeRate: string; feeTotalUsdc: string; estimatedCop: string };
  copAmount: string | null;
  exchangeRate: string | null;
  depositTxHash: string | null;
  sandbox: boolean;
  notice: string | null;
  failureReason: string | null;
  failedStep: 'payout' | 'deposit' | 'confirmed' | 'executed' | 'sent' | null;
  createdAt: number;
  updatedAt: number;
};

type Quote =
  | {
      ok: true;
      exchangeRate: string;
      exchangeFeePercent: string;
      transactionFeeUsdc: string;
      feeTotalUsdc: string;
      estimatedCop: string;
      minAmountUsdc: string | null;
    }
  | { ok: false; message: string };

type Form = { amountUsdc: string; keyValue: string };

const EMPTY_FORM: Form = { amountUsdc: '', keyValue: '' };
const TERMINAL: WithdrawalStatus[] = ['completed', 'failed'];

// ============================================================================ sheet

type Step = 'form' | 'review' | 'progress';

/**
 * Retiro a COP por Bre-B: formulario → revisión → firma → progreso. Se abre desde Send → Cash → Colombia.
 * `onBack` vuelve a la lista de países; `initialKey` precarga una llave (destinatario reciente).
 */
export function CashOutSheet({
  balance,
  onClose,
  onBack,
  initialKey,
}: {
  balance: string | null;
  onClose: () => void;
  onBack?: () => void;
  initialKey?: string;
}) {
  const api = useApi();
  const { signTypedData } = useSignTypedData();

  const [step, setStep] = useState<Step>('form');
  const [form, setForm] = useState<Form>({ ...EMPTY_FORM, keyValue: initialKey ?? '' });
  const [holder, setHolder] = useState<{ status: 'idle' | 'checking' | 'valid' | 'invalid'; name?: string }>({ status: 'idle' });
  const [quote, setQuote] = useState<Extract<Quote, { ok: true }> | null>(null);
  const [withdrawal, setWithdrawal] = useState<Withdrawal | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (k === 'keyValue') setHolder({ status: 'idle' });
    setError(null);
  };

  async function verifyKey() {
    if (!form.keyValue.trim()) return;
    setHolder({ status: 'checking' });
    try {
      const r = await api<{ valid: boolean; holderName?: string; reason?: string }>('/api/withdrawals/validate-key', {
        method: 'POST',
        body: JSON.stringify({ keyValue: form.keyValue }),
      });
      if (r.valid && r.holderName) {
        setHolder({ status: 'valid', name: r.holderName });
      } else {
        setHolder({ status: 'invalid' });
      }
    } catch (e) {
      setHolder({ status: 'idle' });
      setError(message(e));
    }
  }

  const amountOk = /^\d+(\.\d{1,2})?$/.test(form.amountUsdc) && Number(form.amountUsdc) > 0;
  const overBalance = amountOk && balance !== null && Number(form.amountUsdc) > Number(balance);
  // Bre-B no pide datos del destinatario: alcanza con una llave válida (el titular lo informa la red).
  const formOk = amountOk && !overBalance && holder.status === 'valid';

  async function review() {
    setBusy('Getting the latest rate');
    setError(null);
    try {
      const q = await api<Quote>('/api/withdrawals/quote', { method: 'POST', body: JSON.stringify({ amountUsdc: form.amountUsdc }) });
      if (!q.ok) throw new Error(q.message);
      if (q.minAmountUsdc && Number(form.amountUsdc) < Number(q.minAmountUsdc)) {
        throw new Error(`The minimum is ${q.minAmountUsdc} USDC`);
      }
      setQuote(q);
      setStep('review');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    setError(null);
    try {
      setBusy('Preparing your transfer');
      const created = await api<{ withdrawal: Withdrawal; typedData: TypedData }>('/api/withdrawals', {
        method: 'POST',
        body: JSON.stringify({ amountUsdc: form.amountUsdc, keyValue: form.keyValue }),
      });
      setWithdrawal(created.withdrawal);

      // Mientras Privy muestra su ventana de confirmación no se tapa la pantalla.
      setBusy(WAITING_CONFIRMATION);
      const { signature } = await signTypedData(withDomainType(created.typedData), {
        uiOptions: {
          title: 'Confirm transfer',
          description: `Send ${form.amountUsdc} USDC to ${holder.name ?? form.keyValue} (Bre-B)`,
          buttonText: 'Confirm & send',
        },
      });

      setBusy('Sending your USDC');
      const deposited = await api<{ withdrawal: Withdrawal }>(`/api/withdrawals/${created.withdrawal.id}/deposit`, {
        method: 'POST',
        body: JSON.stringify({ signature }),
      });
      setWithdrawal(deposited.withdrawal);
      setStep('progress');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  // Seguimiento del retiro hasta un estado final.
  useEffect(() => {
    if (step !== 'progress' || !withdrawal || TERMINAL.includes(withdrawal.status)) return;
    const id = setTimeout(async () => {
      try {
        const r = await api<{ withdrawal: Withdrawal }>(`/api/withdrawals/${withdrawal.id}`);
        setWithdrawal(r.withdrawal);
      } catch {
        // se reintenta en el próximo ciclo
        setWithdrawal((w) => (w ? { ...w } : w));
      }
    }, 2000);
    return () => clearTimeout(id);
  }, [api, step, withdrawal]);

  const goBack = () => (step === 'review' ? setStep('form') : (onBack ?? onClose)());
  const dialogRef = useDialog<HTMLDivElement>(onClose, !busy);

  return (
    <div ref={dialogRef} tabIndex={-1} className="fixed inset-0 lg:left-64 z-50 flex justify-center bg-slate-100 lg:bg-slate-50 outline-none" role="dialog" aria-modal aria-label="Send">
      <div className="relative w-full max-w-md lg:max-w-none h-full flex flex-col bg-slate-50 border-x border-slate-200/80 shadow-xl lg:border-0 lg:shadow-none lg:overflow-y-auto">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 px-5 pt-safe pb-3 bg-slate-50/90 backdrop-blur border-b border-slate-200/70 lg:justify-start lg:gap-5 lg:px-10 lg:pt-8 lg:pb-6 lg:border-0 lg:bg-transparent lg:backdrop-blur-none">
          {step === 'progress' ? (
            <span className="w-9" />
          ) : (
            <button type="button" onClick={goBack} disabled={!!busy} aria-label="Back" className={`${iconBtnCls} lg:w-12 lg:h-12`}>
              ←
            </button>
          )}
          <div className="text-center lg:text-left min-w-0">
            <p className="text-sm font-bold text-slate-900 lg:text-3xl lg:font-semibold lg:tracking-tight">Send</p>
            <p className="text-[11px] text-slate-500 lg:text-sm lg:mt-1">
              {step === 'form' ? 'Cash out to COP · Bre-B' : step === 'review' ? 'Review' : 'Transfer status'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={!!busy} aria-label="Close" className={`${iconBtnCls} lg:ml-auto lg:w-11 lg:h-11`}>
            ✕
          </button>
        </header>

        {step !== 'progress' && (
          <div className="flex gap-1.5 px-5 pt-3 lg:px-[max(2.5rem,calc((100%-600px)/2))]" aria-hidden>
            <span className="h-1 flex-1 rounded-full bg-slate-900" />
            <span className={`h-1 flex-1 rounded-full ${step === 'review' ? 'bg-slate-900' : 'bg-slate-200'}`} />
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 pt-5 pb-4 flex flex-col lg:flex-none lg:overflow-visible lg:pt-6 lg:pb-6 lg:px-[max(2.5rem,calc((100%-600px)/2))]">
          {step === 'form' && (
            <div className="flex flex-col gap-5">
              <div className="text-center py-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">You send</p>
                <div className="mt-2 flex items-baseline justify-center gap-2">
                  <input
                    inputMode="decimal"
                    placeholder="0.00"
                    value={form.amountUsdc}
                    onChange={set('amountUsdc')}
                    aria-label="Amount in USDC"
                    // field-sizing: content → el ancho sigue al texto, así "USDC" queda pegado al número.
                    className="field-sizing-content min-w-[1ch] max-w-[70vw] bg-transparent text-center text-6xl font-extrabold tracking-tighter text-slate-900 tabular-nums placeholder:text-slate-300 focus:outline-none"
                  />
                  <span className="text-2xl font-extrabold text-usdc">USDC</span>
                </div>
                <div className="mt-2 flex items-center justify-center gap-2 text-[11px] font-medium">
                  {overBalance ? (
                    <span className="text-rose-600">More than your balance</span>
                  ) : (
                    balance !== null && <span className="text-slate-500">Balance: {balance} USDC</span>
                  )}
                  {balance !== null && (
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, amountUsdc: floor2(balance) }))}
                      className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 font-bold text-slate-700"
                    >
                      Max
                    </button>
                  )}
                </div>
              </div>

              <Field
                label="To · Bre-B key"
                hint={holder.status === 'valid' ? undefined : 'Phone, email, ID or @alias registered in Bre-B'}
                error={holder.status === 'invalid' ? 'Key not found' : undefined}
                ok={holder.status === 'valid'}
              >
                <div className="flex gap-2">
                  <input placeholder="@alias, phone, email…" value={form.keyValue} onChange={set('keyValue')} onBlur={verifyKey} className={inputCls} />
                  <button type="button" onClick={verifyKey} disabled={!form.keyValue.trim() || holder.status === 'checking'} className={smallBtnCls}>
                    {holder.status === 'checking' ? <Spinner /> : 'Verify'}
                  </button>
                </div>
              </Field>

              {holder.status === 'valid' && (
                <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3">
                  <span className="w-8 h-8 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shrink-0">✓</span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">Recipient</p>
                    <p className="text-sm font-semibold text-slate-900 truncate">{holder.name}</p>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'review' && quote && (
            <div className="flex flex-col gap-3">
              <section className="rounded-3xl bg-white border border-slate-200 shadow-glow-blue p-6 text-center">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Recipient gets about</p>
                <p className="mt-2 text-5xl font-extrabold tracking-tighter text-slate-900 tabular-nums">
                  {formatCop(quote.estimatedCop)} <span className="text-xl text-slate-500">COP</span>
                </p>
                <p className="text-xs text-slate-500 mt-2">
                  {holder.name} · <span className="font-mono">{form.keyValue}</span>
                </p>
              </section>
              <dl className="rounded-2xl bg-white border border-slate-200 p-4 text-xs grid grid-cols-2 gap-y-2.5">
                <dt className="text-slate-500">You send</dt>
                <dd className="text-right font-mono font-semibold">{form.amountUsdc} USDC</dd>
                <dt className="text-slate-500">Fees</dt>
                <dd className="text-right font-mono font-semibold">
                  {quote.feeTotalUsdc} USDC <span className="text-slate-500">({quote.exchangeFeePercent}% + {quote.transactionFeeUsdc})</span>
                </dd>
                <dt className="text-slate-500">Rate</dt>
                <dd className="text-right font-mono font-semibold">1 USDC ≈ {formatCop(quote.exchangeRate)} COP</dd>
                <dt className="text-slate-500">Network fee</dt>
                <dd className="text-right font-semibold text-emerald-700">Covered by the app</dd>
              </dl>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                This is an estimate: the final rate is set when the payout executes. When you confirm, {form.amountUsdc} USDC
                leave your wallet to the payout provider.
              </p>
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                Testnet: the payout provider is simulated. No real pesos are delivered.
              </p>
            </div>
          )}

          {step === 'progress' && withdrawal && <Progress w={withdrawal} />}

          {error && (
            <p role="alert" className="mt-4 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
        </div>

        {/* Footer: acción principal siempre abajo, como en apps de envío */}
        <footer className="px-5 pt-3 pb-safe border-t border-slate-200/70 bg-slate-50 lg:border-0 lg:bg-transparent lg:pt-2 lg:pb-12 lg:px-[max(2.5rem,calc((100%-600px)/2))]">
          {step === 'form' && (
            <PrimaryButton onClick={review} disabled={!formOk || !!busy}>
              Continue
            </PrimaryButton>
          )}
          {step === 'review' && (
            <PrimaryButton onClick={confirm} disabled={!!busy}>
              Confirm & send
            </PrimaryButton>
          )}
          {step === 'progress' && withdrawal && (
            <PrimaryButton onClick={onClose} disabled={false}>
              {TERMINAL.includes(withdrawal.status) ? 'Done' : 'Close (keeps processing)'}
            </PrimaryButton>
          )}
        </footer>

        {busy && busy !== WAITING_CONFIRMATION && <ProcessingOverlay detail={busy} />}
      </div>
    </div>
  );
}

const WAITING_CONFIRMATION = 'waiting_confirmation';

/** Pantalla completa de "Processing" para esperas del servidor. */
export function ProcessingOverlay({ detail }: { detail: string }) {
  return (
    <div role="status" aria-live="polite" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-5 bg-slate-50/95 backdrop-blur-sm">
      <div className="relative w-16 h-16">
        <div className="absolute inset-0 rounded-full border-4 border-slate-200" />
        <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-slate-900 animate-spin" />
      </div>
      <div className="text-center">
        <p className="text-lg font-bold text-slate-900">Processing…</p>
        <p className="mt-1 text-xs font-medium text-slate-500">{detail}</p>
      </div>
    </div>
  );
}

// ============================================================================ progress

const STEPS: { key: string; label: string; activeLabel: string; doneWhen: WithdrawalStatus[] }[] = [
  { key: 'payout', label: 'Payout created', activeLabel: 'Creating payout', doneWhen: ['payout_created', 'awaiting_deposit', 'deposit_confirmed', 'executed_pending', 'completed'] },
  { key: 'deposit', label: 'USDC sent', activeLabel: 'Sending your USDC', doneWhen: ['awaiting_deposit', 'deposit_confirmed', 'executed_pending', 'completed'] },
  { key: 'confirmed', label: 'Deposit confirmed on Polygon', activeLabel: 'Confirming on Polygon', doneWhen: ['deposit_confirmed', 'executed_pending', 'completed'] },
  { key: 'executed', label: 'Converted to COP', activeLabel: 'Converting to COP', doneWhen: ['executed_pending', 'completed'] },
  { key: 'sent', label: 'Sent via Bre-B', activeLabel: 'Sending via Bre-B', doneWhen: ['completed'] },
];

/** Estado del envío: hero animado + recibo + línea de tiempo. */
function Progress({ w }: { w: Withdrawal }) {
  const failed = w.status === 'failed';
  const done = w.status === 'completed';
  // En una falla, el paso actual es donde se cortó (lo informa el servidor).
  const current = failed
    ? Math.max(0, STEPS.findIndex((s) => s.key === w.failedStep))
    : STEPS.findIndex((s) => !s.doneWhen.includes(w.status));
  const fundsLeft = !!w.depositTxHash;
  const completedCount = current === -1 ? STEPS.length : current;
  const cop = formatCop(w.copAmount ?? w.quote.estimatedCop);
  const recipient = w.holderName ?? w.keyValue;
  const rate = w.exchangeRate ?? w.quote.exchangeRate;

  return (
    <div className="flex flex-col gap-4">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl bg-white border border-slate-200 shadow-glow-blue px-6 pt-8 pb-6 text-center">
        <div
          className={`pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full blur-3xl transition-colors duration-700 ${
            done ? 'bg-emerald-400/25' : failed ? 'bg-rose-400/20' : 'bg-blue-500/15'
          }`}
        />
        <div className="relative flex flex-col items-center">
          <StatusBadge state={done ? 'done' : failed ? 'failed' : 'working'} />

          <p className="mt-5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
            {done ? (w.sandbox ? 'Sent' : 'Delivered') : failed ? 'Transfer failed' : 'In progress'}
          </p>
          <p className="mt-1 text-5xl font-extrabold tracking-tighter text-slate-900 tabular-nums animate-[fade-up_0.5s_ease-out]">
            {failed ? `${w.amountUsdc}` : cop}
            <span className="ml-1.5 text-xl font-bold text-slate-500">{failed ? 'USDC' : 'COP'}</span>
          </p>
          <p className="mt-2 text-sm text-slate-600">
            {failed ? (
              'could not be sent'
            ) : (
              <>
                {done ? 'sent to ' : 'on its way to '}
                <span className="font-semibold text-slate-900">{recipient}</span>
              </>
            )}
          </p>

          {!done && !failed && (
            <div className="mt-5 w-full">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 mb-1.5">
                <span className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                  {STEPS[Math.max(current, 0)].activeLabel}…
                </span>
                <span className="font-mono">
                  {completedCount}/{STEPS.length}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-500 transition-[width] duration-700 ease-out"
                  style={{ width: `${Math.max(8, (completedCount / STEPS.length) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {done && w.sandbox && (
            <span className="mt-4 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              Sandbox · no real pesos delivered
            </span>
          )}
        </div>
      </section>

      {/* Avisos */}
      {w.notice && !failed && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">{w.notice}</p>
      )}
      {failed && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3">
          <p className="text-xs font-semibold text-rose-800">{w.failureReason}</p>
          {!fundsLeft && <p className="mt-1 text-[11px] text-rose-700">No funds left your wallet.</p>}
        </div>
      )}

      {/* Éxito: recibo + comprobante PDF. Mientras está en curso o si falló, solo hero + línea de tiempo. */}
      {done && (
        <>
      <section className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 animate-[fade-up_0.5s_ease-out]">
        <ReceiptRow label={failed && !fundsLeft ? 'Amount' : 'You sent'} value={`${w.amountUsdc} USDC`} />
        {!failed && <ReceiptRow label={done ? 'Recipient got' : 'Recipient gets'} value={`≈ ${cop} COP`} strong />}
        <ReceiptRow label="Rate" value={`1 USDC = ${formatCop(rate)} COP`} />
        <ReceiptRow label="Fees" value={`${w.quote.feeTotalUsdc} USDC`} />
        <ReceiptRow label="Network fee" value="Covered" valueClass="text-emerald-700" />
        <ReceiptRow label="Bre-B key" value={w.keyValue} mono />
        {w.depositTxHash && <TxRow hash={w.depositTxHash} />}
        <ReceiptRow label="Date" value={new Date(w.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} />
      </section>
      <DownloadReceiptButton url={`/api/withdrawals/${w.id}/receipt`} filename={`transfer-receipt-${w.id.slice(0, 8)}.pdf`} />
        </>
      )}

      {/* Línea de tiempo */}
      {!done && (
      <section className="rounded-2xl bg-white border border-slate-200 px-4 py-4">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-3">Timeline</p>
        <ol>
          {STEPS.map((s, i) => {
            const stepDone = failed ? i < current : s.doneWhen.includes(w.status);
            const active = !failed && i === current;
            const failedHere = failed && i === current;
            const last = i === STEPS.length - 1;
            return (
              <li key={s.key} className="relative flex gap-3 pb-4 last:pb-0">
                {!last && (
                  <span
                    className={`absolute left-[9px] top-5 bottom-0 w-0.5 rounded-full transition-colors duration-500 ${
                      stepDone ? 'bg-emerald-400' : 'bg-slate-200'
                    }`}
                  />
                )}
                <span
                  className={`relative z-10 mt-0.5 w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-all duration-500 ${
                    stepDone
                      ? 'bg-emerald-500 text-white scale-100'
                      : failedHere
                        ? 'bg-rose-500 text-white'
                        : active
                          ? 'bg-white ring-2 ring-blue-500'
                          : 'bg-white ring-2 ring-slate-200'
                  }`}
                >
                  {stepDone ? (
                    <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  ) : failedHere ? (
                    <span className="text-[10px] font-bold">!</span>
                  ) : active ? (
                    <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                  ) : null}
                </span>
                <p
                  className={`text-xs pt-0.5 ${
                    stepDone ? 'font-semibold text-slate-900' : active ? 'font-semibold text-blue-700' : failedHere ? 'font-semibold text-rose-700' : 'text-slate-500'
                  }`}
                >
                  {active ? `${s.activeLabel}…` : s.key === 'sent' && stepDone && w.sandbox ? 'Sent via Bre-B (sandbox)' : s.label}
                </p>
              </li>
            );
          })}
        </ol>
      </section>
      )}
    </div>
  );
}

/** Descarga un comprobante PDF generado por el servidor. */
export function DownloadReceiptButton({ url: path, filename }: { url: string; filename: string }) {
  const { getAccessToken } = usePrivy();
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');

  async function download() {
    setState('loading');
    try {
      const token = await getAccessToken();
      const res = await fetch(path, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState('idle');
    } catch {
      setState('error');
    }
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={download}
        disabled={state === 'loading'}
        className="w-full py-3.5 rounded-2xl bg-white hover:bg-slate-50 border-2 border-slate-200 text-sm font-bold text-slate-900 inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
      >
        {state === 'loading' ? (
          <Spinner />
        ) : (
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14" />
          </svg>
        )}
        {state === 'loading' ? 'Preparing PDF…' : 'Download receipt'}
      </button>
      {state === 'error' && <p className="text-[11px] text-rose-600">Could not download the receipt. Try again.</p>}
    </div>
  );
}

/** Ícono grande del estado: check animado, error o trabajando. */
export function StatusBadge({ state }: { state: 'done' | 'failed' | 'working' }) {
  if (state === 'done') {
    return (
      <div className="relative w-20 h-20">
        <span className="absolute inset-0 rounded-full bg-emerald-400/30 animate-[ring-out_1.4s_ease-out_1]" />
        <div className="relative w-20 h-20 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 shadow-[0_12px_30px_-8px_rgba(16,185,129,0.6)] flex items-center justify-center animate-[pop-in_0.45s_cubic-bezier(0.34,1.56,0.64,1)]">
          <svg viewBox="0 0 24 24" className="w-10 h-10 text-white" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" className="check-draw" />
          </svg>
        </div>
      </div>
    );
  }
  if (state === 'failed') {
    return (
      <div className="w-20 h-20 rounded-full bg-gradient-to-br from-rose-400 to-rose-600 shadow-[0_12px_30px_-8px_rgba(244,63,94,0.55)] flex items-center justify-center animate-[pop-in_0.45s_cubic-bezier(0.34,1.56,0.64,1)]">
        <svg viewBox="0 0 24 24" className="w-9 h-9 text-white" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" aria-hidden>
          <path d="M12 7v6M12 17h.01" />
        </svg>
      </div>
    );
  }
  return (
    <div className="relative w-20 h-20">
      <div className="absolute inset-0 rounded-full border-[3px] border-slate-100" />
      <div className="absolute inset-0 rounded-full border-[3px] border-transparent border-t-blue-500 border-r-emerald-400 animate-spin [animation-duration:1.1s]" />
      <div className="absolute inset-[10px] rounded-full bg-slate-900 flex items-center justify-center shadow-lg">
        <svg viewBox="0 0 24 24" className="w-7 h-7 text-white" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M7 17L17 7M17 7H8M17 7v9" />
        </svg>
      </div>
    </div>
  );
}

export function ReceiptRow({ label, value, strong, mono, valueClass }: { label: string; value: string; strong?: boolean; mono?: boolean; valueClass?: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <span className="text-xs text-slate-500">{label}</span>
      <span
        className={`text-right text-xs truncate ${strong ? 'text-sm font-extrabold' : 'font-semibold'} ${valueClass ?? (strong ? 'text-slate-900' : 'text-slate-800')} ${mono ? 'font-mono' : ''}`}
      >
        {value}
      </span>
    </div>
  );
}

export function TxRow({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <span className="text-xs text-slate-500">Transaction</span>
      <span className="flex items-center gap-2">
        <a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noopener noreferrer" className="text-xs font-mono font-semibold text-slate-800 hover:text-usdc">
          {hash.slice(0, 8)}…{hash.slice(-6)} ↗
        </a>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(hash);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </span>
    </div>
  );
}

// ============================================================================ helpers

export type TypedData = {
  domain: { name: string; version: string; chainId: number; verifyingContract: string };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
};

/** eth_signTypedData_v4 espera el tipo EIP712Domain declarado. */
export function withDomainType(t: TypedData) {
  return {
    ...t,
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      ...t.types,
    },
  };
}

export function message(e: unknown) {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return /reject|denied|cancel/i.test(e.message) ? 'Signature cancelled. Nothing was sent.' : e.message;
  return 'Something went wrong';
}

export function floor2(v: string) {
  const [i, d = ''] = v.split('.');
  return d ? `${i}.${d.slice(0, 2)}`.replace(/\.?0+$/, '') || '0' : i;
}

function formatCop(v: string) {
  return Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });
}

export const inputCls =
  'w-full min-w-0 rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:border-usdc focus:ring-3 focus:ring-usdc/15';
export const iconBtnCls =
  'w-9 h-9 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-slate-900 disabled:opacity-40 inline-flex items-center justify-center text-base';
export const smallBtnCls =
  'shrink-0 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-bold text-slate-800 disabled:opacity-40 inline-flex items-center';

function Field({ label, hint, error, ok, children }: { label: string; hint?: string; error?: string; ok?: boolean; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      {children}
      {(error || hint) && (
        <span className={`text-[11px] font-medium ${error ? 'text-rose-600' : ok ? 'text-emerald-700' : 'text-slate-500'}`}>{error ?? hint}</span>
      )}
    </label>
  );
}

export function PrimaryButton({ onClick, disabled, children }: { onClick: () => void; disabled: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full py-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-base font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg disabled:bg-slate-300 disabled:shadow-none disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
