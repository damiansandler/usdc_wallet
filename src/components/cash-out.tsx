'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { formatCop } from '@/lib/format';
import { floor2, message, messageAfterSigning, withDomainType, type TypedData } from '@/lib/ui/flow';
import { cashFailureMoney, cashNoticeKind, cleanProviderText, exactUsd } from '@/lib/ui/cash';
import { cashSteps } from '@/lib/ui/steps';
import { cashPrompt } from '@/lib/ui/sign';
import { AvailableBalance, SheetFrame } from './sheet';
import { Button } from './ui/button';
import { AlertIcon, BankIcon, CheckIcon, Flag, InfoIcon, Spinner } from './ui/icons';
import { AmountInput, TextField } from './ui/inputs';
import { DoneScreen, NoticeScreen, WaitingScreen } from './ui/outcome';
import { StatusSteps } from './ui/progress';
import { useReceiptDownload } from './ui/use-receipt';

const EXPLORER = 'https://amoy.polygonscan.com';
const usd = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
  /** Llave y titular: null en la cuenta demo, que comparten todos los visitantes. */
  keyValue: string | null;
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
 * Retiro a COP por Bre-B: formulario → revisión → firma → progreso. Se abre desde Send → Bank account → Colombia.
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
  const [holder, setHolder] = useState<{ status: 'idle' | 'checking' | 'valid' | 'invalid'; name?: string }>({ status: initialKey?.trim() ? 'checking' : 'idle' });
  const [quote, setQuote] = useState<Extract<Quote, { ok: true }> | null>(null);
  const [withdrawal, setWithdrawal] = useState<Withdrawal | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Cotización en vivo mientras escribe el monto ("They get ≈ … COP"); la de la revisión se pide de nuevo.
  const [live, setLive] = useState<{ amount: string; cop: string | null; error: string | null } | null>(null);
  const receipt = useReceiptDownload();

  // One key per attempt: confirming again after a lost response finds the same cash-out instead of sending
  // another one. Changing the amount or the recipient is a new attempt.
  const attempt = useRef<string | null>(null);
  // Only the last key check counts: a late answer for the previous key must not validate the new one.
  const keyCheck = useRef(0);

  const setAmount = (v: string) => {
    attempt.current = null;
    setForm((f) => ({ ...f, amountUsdc: v }));
    setError(null);
  };
  const setKey = (v: string) => {
    attempt.current = null;
    keyCheck.current++;
    setForm((f) => ({ ...f, keyValue: v }));
    setHolder({ status: 'idle' });
    setError(null);
  };

  function verifyKey() {
    if (!form.keyValue.trim()) return;
    setHolder({ status: 'checking' });
    void checkKey(form.keyValue);
  }

  const checkKey = useCallback(async (keyValue: string) => {
    const check = ++keyCheck.current;
    const latest = () => check === keyCheck.current;
    try {
      const r = await api<{ valid: boolean; holderName?: string; reason?: string }>('/api/withdrawals/validate-key', {
        method: 'POST',
        body: JSON.stringify({ keyValue }),
      });
      if (!latest()) return;
      if (r.valid && r.holderName) {
        setHolder({ status: 'valid', name: r.holderName });
      } else {
        setHolder({ status: 'invalid' });
      }
    } catch (e) {
      if (!latest()) return;
      setHolder({ status: 'idle' });
      setError(message(e));
    }
  }, [api]);

  // A recent recipient comes with the key already filled in: it's checked without asking for another tap.
  useEffect(() => {
    if (initialKey?.trim()) void checkKey(initialKey);
  }, [checkKey, initialKey]);

  const amountOk = /^\d+(\.\d{1,2})?$/.test(form.amountUsdc) && Number(form.amountUsdc) > 0;

  // Cotización en vivo (solo lectura), con una pausa para no pedir una por tecla.
  useEffect(() => {
    if (step !== 'form' || !amountOk) return;
    const amount = form.amountUsdc;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const q = await api<Quote>('/api/withdrawals/quote', { method: 'POST', body: JSON.stringify({ amountUsdc: amount }) });
        if (cancelled) return;
        if (!q.ok) setLive({ amount, cop: null, error: q.message });
        else if (q.minAmountUsdc && Number(amount) < Number(q.minAmountUsdc)) setLive({ amount, cop: null, error: `The minimum is $${q.minAmountUsdc}` });
        else setLive({ amount, cop: q.estimatedCop, error: null });
      } catch {
        if (!cancelled) setLive(null);
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [api, step, amountOk, form.amountUsdc]);
  const liveNow = live && live.amount === form.amountUsdc ? live : null;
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
        throw new Error(`The minimum is $${q.minAmountUsdc}`);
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
    attempt.current ??= crypto.randomUUID();
    let signedId: string | null = null;
    try {
      setBusy('Preparing your transfer');
      const created = await api<{ withdrawal: Withdrawal; typedData: TypedData }>('/api/withdrawals', {
        method: 'POST',
        body: JSON.stringify({ amountUsdc: form.amountUsdc, keyValue: form.keyValue, idempotencyKey: attempt.current }),
      });
      setWithdrawal(created.withdrawal);
      if (created.withdrawal.status !== 'payout_created') {
        // This attempt had already been sent: show how it's going, never sign again.
        setStep('progress');
        return;
      }

      // Mientras Privy muestra su ventana de confirmación no se tapa la pantalla.
      setBusy(WAITING_CONFIRMATION);
      const { signature } = await signTypedData(withDomainType(created.typedData), {
        uiOptions: cashPrompt(created.withdrawal.amountUsdc, created.withdrawal.holderName ?? holder.name ?? form.keyValue),
      });
      signedId = created.withdrawal.id;

      setBusy('Sending your USDC');
      const deposited = await api<{ withdrawal: Withdrawal }>(`/api/withdrawals/${created.withdrawal.id}/deposit`, {
        method: 'POST',
        body: JSON.stringify({ signature }),
      });
      setWithdrawal(deposited.withdrawal);
      setStep('progress');
    } catch (e) {
      if (signedId) {
        // The request may have arrived even if its answer didn't: the server knows.
        const now = await api<{ withdrawal: Withdrawal }>(`/api/withdrawals/${signedId}`).catch(() => null);
        if (now && now.withdrawal.status !== 'payout_created') {
          setWithdrawal(now.withdrawal);
          setStep('progress');
          return;
        }
        setError(messageAfterSigning(e));
        return;
      }
      // The provider refused it and nothing moved: confirming again is a new attempt.
      if (e instanceof ApiError && e.body.code === 'provider_rejected') attempt.current = null;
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

  function tryAgain() {
    attempt.current = null;
    setWithdrawal(null);
    setQuote(null);
    setError(null);
    setStep('form');
  }

  const goBack = () => (step === 'review' ? setStep('form') : (onBack ?? onClose)());
  const sub = <AvailableBalance balance={balance} />;
  const working = busy && busy !== WAITING_CONFIRMATION ? busy : null;

  // ------------------------------------------------------------------ estado del envío
  if (step === 'progress' && withdrawal) {
    const w = withdrawal;
    const cop = formatCop(w.copAmount ?? w.quote.estimatedCop);
    const key = w.keyValue ?? form.keyValue; // en la demo, la que se acaba de escribir acá
    const recipient = w.holderName ?? holder.name ?? key;
    const rate = formatCop(w.exchangeRate ?? w.quote.exchangeRate);
    const steps = cashSteps(w.status, w.failedStep);

    if (w.status === 'completed') {
      return (
        <SheetFrame title="Money sent" onClose={onClose} hero>
          <DoneScreen
            title="Money sent"
            subtitle={`to ${recipient} via Bre-B`}
            via="bank"
            ticket={{
              label: 'They got about',
              amount: cop,
              unit: 'COP',
              // La tasa final la fija el proveedor al pagar: el monto en pesos es una estimación.
              approx: true,
              rows: [
                { label: 'You sent', value: `$${usd(w.amountUsdc)}` },
                // La tasa de Colombia es la de la cotización: una estimación, como el monto en pesos.
                { label: 'Rate', value: `$1 ≈ ${rate} COP` },
                { label: 'Fees', value: `$${exactUsd(w.quote.feeTotalUsdc)}` },
                { label: 'Network fee', value: 'Covered', tone: 'positive' },
                { label: 'Bre-B key', value: key, mono: true },
                ...(w.depositTxHash
                  ? [{ label: 'Transaction', value: `${w.depositTxHash.slice(0, 6)}…${w.depositTxHash.slice(-6)}`, href: `${EXPLORER}/tx/${w.depositTxHash}`, copy: w.depositTxHash }]
                  : []),
                { label: 'Date', value: new Date(w.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) },
              ],
            }}
            onDone={onClose}
            onDownload={() => receipt.download(`/api/withdrawals/${w.id}/receipt`, `transfer-receipt-${w.id.slice(0, 8)}.pdf`)}
            downloading={receipt.downloading}
            downloadError={receipt.error}
          />
        </SheetFrame>
      );
    }

    if (w.status === 'failed') {
      // Qué pasó con la plata, solo con certeza (src/lib/ui/cash.ts, probado).
      const money = cashFailureMoney(w);
      return (
        <SheetFrame title="To a bank in Colombia" onClose={onClose} mobileTitle="none">
          <NoticeScreen
            kind="failed"
            title="The payout didn't go through"
            body={
              <>
                {cleanProviderText(w.failureReason ?? 'The transfer could not be completed.')}
                {money?.moved && <span className="mt-2 block font-semibold text-ink">{money.text}</span>}
              </>
            }
            moneyMoved={money?.moved === false ? false : undefined}
            details={<StatusSteps steps={steps} tone="light" />}
            actions={
              <>
                {/* Reintentar solo si no salió plata: si no, invitaría a mandarla dos veces. */}
                {money?.moved === false && (
                  <Button onClick={tryAgain} className="w-full">
                    Try again
                  </Button>
                )}
                <Button variant={money?.moved === false ? 'ghost' : 'primary'} size={money?.moved === false ? 'md' : 'lg'} onClick={onClose} className="w-full">
                  Back to home
                </Button>
              </>
            }
          />
        </SheetFrame>
      );
    }

    const noticeKind = cashNoticeKind(w.notice);
    if (w.notice && noticeKind !== 'waiting') {
      const refund = noticeKind === 'refund';
      return (
        <SheetFrame title="To a bank in Colombia" onClose={onClose} mobileTitle="none">
          <NoticeScreen
            kind={refund ? 'failed' : 'delayed'}
            title={refund ? 'The payout is being refunded' : 'Taking longer than usual'}
            body={
              refund ? (
                <>
                  {cleanProviderText(w.notice)}. The bank didn&apos;t accept the payout.
                  <span className="mt-2 block font-semibold text-ink">Your ${usd(w.amountUsdc)} already left your wallet. Contact support if you need help.</span>
                </>
              ) : (
                <>
                  {cleanProviderText(w.notice)}. We&apos;re still checking. You can close this; it keeps going and shows in Activity.
                </>
              )
            }
            details={<StatusSteps steps={steps} tone="light" />}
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
      <SheetFrame title="To a bank in Colombia" onClose={onClose} hero>
        <WaitingScreen
          title={`Sending $${usd(w.amountUsdc)}`}
          // Una espera normal del proveedor ("Waiting for the provider…") se cuenta acá, sin patrón de demora.
          subtitle={w.notice ? `${cleanProviderText(w.notice)}.` : `${cop} COP on its way to ${recipient}.`}
          steps={steps}
          onClose={onClose}
        />
      </SheetFrame>
    );
  }

  // ------------------------------------------------------------------ revisión
  if (step === 'review' && quote) {
    return (
      <SheetFrame
        title="To a bank in Colombia"
        subtitle={sub}
        center={<span className="text-base font-semibold text-ink">Review</span>}
        onBack={goBack}
        onClose={onClose}
        disabled={!!busy}
        progress={[2, 2]}
        footer={
          <Button onClick={confirm} busy={!!busy} className="w-full">
            {working ? `${working}…` : 'Confirm & send'}
          </Button>
        }
      >
        <section className="flex flex-col items-center text-center">
          <span className="text-sm font-medium text-muted">They get</span>
          <p className="mt-1.5 text-amount font-semibold leading-none tracking-[-0.05em] tabular-nums">
            {/* "≈" como en el monto y en la pantalla de éxito: la tasa final la fija el proveedor al pagar. */}
            <span className="text-muted">≈ </span>
            {formatCop(quote.estimatedCop)}
            <span className="ml-2 text-title font-semibold tracking-[-0.01em] text-muted">COP</span>
          </p>
        </section>
        {/* Lienzo: el destinatario con el ícono del banco y la banderita de Colombia en la esquina. */}
        <div className="mt-6 flex items-center gap-3.5 rounded-[20px] bg-surface px-4 py-3.5">
          <span aria-hidden className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-hero">
            <BankIcon className="w-5 h-5" strokeWidth={1.8} />
            <span className="absolute -bottom-0.5 -right-0.5 flex rounded-full border-2 border-surface">
              <Flag country="CO" size={16} />
            </span>
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-copy font-semibold text-ink">{holder.name}</span>
            <span className="truncate text-meta text-muted">Bre-B key · {form.keyValue}</span>
          </span>
          <button type="button" onClick={goBack} disabled={!!busy} className="min-h-11 px-2 text-sm font-semibold text-hero disabled:text-muted">
            Change
          </button>
        </div>
        <dl className="mt-4 flex flex-col divide-y divide-line px-1">
          <Line label="You send" value={`$${usd(form.amountUsdc)}`} />
          <Line label="Fees" value={`$${exactUsd(quote.feeTotalUsdc)}`} note={Number(quote.transactionFeeUsdc) > 0 ? `(${quote.exchangeFeePercent}% + $${quote.transactionFeeUsdc})` : `(${quote.exchangeFeePercent}%)`} />
          <Line label="Rate" value={`$1 ≈ ${formatCop(quote.exchangeRate)} COP`} />
          <Line label="Network fee" value="Covered by the app" positive />
          <Line label="Arrives" value="In minutes" />
        </dl>
        <p className="mt-3.5 flex gap-2 px-1 text-meta leading-relaxed text-muted">
          <InfoIcon className="mt-0.5 w-4 h-4 shrink-0" />
          An estimate: the final rate is set when the payout runs. When you confirm, ${usd(form.amountUsdc)} in USDC leaves your wallet.
        </p>
        {error && <ErrorBox text={error} />}
      </SheetFrame>
    );
  }

  // ------------------------------------------------------------------ monto + llave
  const amountHint = overBalance ? 'More than your balance' : (liveNow?.error ?? null);
  return (
    <SheetFrame
      title="To a bank in Colombia"
      subtitle={sub}
      // Lienzo: en el celular, una pastilla con la bandera en el centro (sin la X).
      center={
        <span className="flex h-10 items-center gap-2 rounded-full bg-surface pl-1.5 pr-3.5">
          <Flag country="CO" size={28} />
          <span className="text-sm font-semibold text-ink">To a bank in Colombia</span>
        </span>
      }
      aside={<span className="w-11" />}
      onBack={goBack}
      onClose={onClose}
      disabled={!!busy}
      progress={[1, 2]}
      footer={
        <Button onClick={review} disabled={!formOk || !!busy} busy={!!working} className="w-full">
          {working ? `${working}…` : 'Continue'}
        </Button>
      }
    >
      <section className="flex flex-col items-center pt-2">
        <AmountInput label="You send" value={form.amountUsdc} onChange={setAmount} maxDecimals={2} invalid={!!amountHint} autoFocus={!initialKey} />
        <p className={`mt-2 min-h-5 text-sm tabular-nums ${amountHint ? 'font-semibold text-danger' : 'text-muted'}`} aria-live="polite">
          {amountHint ?? (amountOk && liveNow?.cop ? <>They get ≈ <span className="font-semibold text-ink">{formatCop(liveNow.cop)} COP</span></> : '')}
        </p>
        {balance !== null && (
          <div className="mt-1.5 flex items-center gap-2 text-sm text-muted tabular-nums">
            {/* En el escritorio el saldo ya está en el encabezado ("$X available"): acá queda solo Max. */}
            <span className="lg:hidden">Balance ${usd(balance)}</span>
            <button type="button" onClick={() => setAmount(floor2(balance))} className="-my-2 inline-flex min-h-11 items-center">
              <span className="rounded-full bg-surface px-3 py-1.5 text-meta font-bold text-hero">Max</span>
            </button>
          </div>
        )}
      </section>

      <div className="mt-8">
        <TextField
          label="Bre-B key"
          placeholder="@alias, phone, email…"
          autoCapitalize="none"
          spellCheck={false}
          value={form.keyValue}
          onChange={(e) => setKey(e.target.value)}
          onBlur={verifyKey}
          // Enter verifica, como el botón (antes no hacía nada).
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void verifyKey();
            }
          }}
          error={holder.status === 'invalid' ? "We couldn't find this key. Check it and try again." : null}
          hint={holder.status === 'valid' ? undefined : 'The key the recipient registered with their bank in Bre-B.'}
          trailing={
            <button
              type="button"
              onClick={verifyKey}
              disabled={!form.keyValue.trim() || holder.status === 'checking'}
              className="flex h-11 min-w-16 items-center justify-center rounded-xl bg-surface px-3.5 text-sm font-semibold text-ink disabled:text-muted"
            >
              {holder.status === 'checking' ? <Spinner className="w-4 h-4" /> : 'Verify'}
            </button>
          }
        />
        {holder.status === 'valid' && (
          <div className="b-rise mt-3 flex items-center gap-3 rounded-[18px] bg-positive-tint px-3.5 py-3" aria-live="polite">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-positive text-white">
              <CheckIcon className="w-[18px] h-[18px]" strokeWidth={2.6} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-xs font-semibold text-positive">Sending to</span>
              <span className="truncate text-copy font-semibold text-ink">{holder.name}</span>
            </span>
          </div>
        )}
      </div>
      {error && <ErrorBox text={error} />}
    </SheetFrame>
  );
}

const WAITING_CONFIRMATION = 'waiting_confirmation';

function Line({ label, value, note, positive }: { label: string; value: string; note?: string; positive?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-[13px]">
      <dt className="text-copy text-muted">{label}</dt>
      <dd className={`text-right text-copy font-semibold tabular-nums ${positive ? 'text-positive' : 'text-ink'}`}>
        {value}
        {note && <span className="ml-1.5 text-meta font-medium text-muted">{note}</span>}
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
