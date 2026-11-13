'use client';

import { useEffect, useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import {
  floor2,
  inputCls,
  message,
  PrimaryButton,
  ProcessingOverlay,
  ReceiptRow,
  smallBtnCls,
  Spinner,
  StatusBadge,
  TxRow,
  withDomainType,
  type TypedData,
} from './cash-out';
import { initialsOf, SheetFrame } from './sheet';

type TransferStatus = 'created' | 'pending' | 'confirmed' | 'failed';
type Transfer = {
  id: string;
  status: TransferStatus;
  amountUsdc: string;
  recipientEmail: string;
  txHash: string | null;
  failureReason: string | null;
  submittedAt: number | null;
  createdAt: number;
  updatedAt: number;
};
type Limits = { minUsdc: string; maxPerDayUsdc: string; usedUsdc: string; remainingUsdc: string; retryAt: number | null };
type LookupState = { state: 'idle' | 'checking' | 'found' | 'not_found' | 'self' | 'cannot_receive' | 'error'; email: string; error?: string };

type Step = 'recipient' | 'amount' | 'review' | 'status';

const WAITING_CONFIRMATION = 'waiting_confirmation';
// Pasado este tiempo sin confirmación se avisa que va a llegar (nunca se muestra como fallido por demora).
const SLOW_AFTER_MS = 2 * 60 * 1000;

const normalize = (v: string) => v.replace(/\s+/g, '').toLowerCase();
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalize(v));
const isWalletAddress = (v: string) => /^0x[0-9a-f]{40}$/i.test(v.trim());
const newKey = () => crypto.randomUUID();

/** Send → USDC: email del destinatario → monto → revisión → firma (Privy) → estado. */
export function SendUsdcSheet({
  balance,
  initialEmail,
  skipToAmount,
  onBack,
  onClose,
}: {
  balance: string | null;
  initialEmail?: string;
  /** Desde un destinatario reciente: si la búsqueda lo encuentra, se salta al monto. */
  skipToAmount?: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  const api = useApi();
  const { signTypedData } = useSignTypedData();

  const [step, setStep] = useState<Step>('recipient');
  const [emailInput, setEmailInput] = useState(initialEmail ?? '');
  const [lookup, setLookup] = useState<LookupState>(
    initialEmail && isEmail(initialEmail) ? { state: 'checking', email: normalize(initialEmail) } : { state: 'idle', email: '' },
  );
  const [amount, setAmount] = useState('');
  const [limits, setLimits] = useState<Limits | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(newKey);
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Límites vigentes y cupo restante en 24 h.
  useEffect(() => {
    let cancelled = false;
    api<Limits>('/api/transfers/limits')
      .then((l) => !cancelled && setLimits(l))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Email precargado (buscador o reciente): se busca apenas abre la pantalla.
  useEffect(() => {
    if (!initialEmail || !isEmail(initialEmail)) return;
    let cancelled = false;
    api<{ status: LookupState['state']; email: string }>('/api/transfers/lookup', { method: 'POST', body: JSON.stringify({ email: initialEmail }) })
      .then((r) => {
        if (cancelled) return;
        setLookup({ state: r.status, email: r.email });
        if (r.status === 'found' && skipToAmount) setStep('amount');
      })
      .catch((e) => !cancelled && setLookup({ state: 'error', email: normalize(initialEmail), error: message(e) }));
    return () => {
      cancelled = true;
    };
  }, [api, initialEmail, skipToAmount]);

  async function find() {
    if (isWalletAddress(emailInput)) {
      setLookup({ state: 'error', email: '', error: "Wallet addresses aren't accepted. Enter the recipient's email." });
      return;
    }
    if (!isEmail(emailInput)) return;
    const email = normalize(emailInput);
    setLookup({ state: 'checking', email });
    try {
      const r = await api<{ status: LookupState['state']; email: string }>('/api/transfers/lookup', { method: 'POST', body: JSON.stringify({ email }) });
      setLookup({ state: r.status, email: r.email });
    } catch (e) {
      setLookup({ state: 'error', email, error: message(e) });
    }
  }

  // Seguimiento del envío hasta un estado final; el reloj alimenta el contador y el aviso de demora.
  useEffect(() => {
    if (step !== 'status' || !transfer || transfer.status !== 'pending') return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setTimeout(async () => {
      try {
        const r = await api<{ transfer: Transfer }>(`/api/transfers/${transfer.id}`);
        setTransfer(r.transfer);
      } catch {
        setTransfer((t) => (t ? { ...t } : t)); // se reintenta en el próximo ciclo
      }
    }, 2000);
    return () => {
      clearInterval(tick);
      clearTimeout(poll);
    };
  }, [api, step, transfer]);

  const recipientEmail = lookup.state === 'found' ? lookup.email : '';
  const amountOk = /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;
  const overBalance = amountOk && balance !== null && Number(amount) > Number(balance);
  const belowMin = amountOk && limits !== null && Number(amount) < Number(limits.minUsdc);
  const overDaily = amountOk && limits !== null && Number(amount) > Number(limits.remainingUsdc);
  const amountReady = amountOk && !overBalance && !belowMin && !overDaily;
  // Se elige el menor de los dos strings (sin pasar el resultado por number, que podría dar notación científica).
  const maxAmount =
    balance === null ? null : floor2(limits && Number(limits.remainingUsdc) < Number(balance) ? limits.remainingUsdc : balance);

  function toReview() {
    setError(null);
    setIdempotencyKey(newKey()); // una clave por intento: un doble toque en Confirm reusa la misma
    setStep('review');
  }

  async function confirm() {
    setError(null);
    let createdId: string | null = null;
    try {
      setBusy('Preparing your transfer');
      const created = await api<{ transfer: Transfer; typedData: TypedData }>('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({ email: recipientEmail, amountUsdc: amount, idempotencyKey }),
      });
      setTransfer(created.transfer);
      createdId = created.transfer.id;
      if (created.transfer.status !== 'created') {
        // Ya se había enviado con esta clave (reintento): se muestra su estado.
        setStep('status');
        return;
      }

      // Mientras Privy muestra su ventana de confirmación no se tapa la pantalla.
      setBusy(WAITING_CONFIRMATION);
      const { signature } = await signTypedData(withDomainType(created.typedData), {
        uiOptions: { title: 'Confirm transfer', description: `Send ${amount} USDC to ${recipientEmail}`, buttonText: 'Confirm & send' },
      });

      setBusy('Sending your USDC');
      const sent = await api<{ transfer: Transfer }>(`/api/transfers/${created.transfer.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ signature }),
      });
      setTransfer(sent.transfer);
      setNow(Date.now());
      setStep('status');
    } catch (e) {
      // La autorización venció mientras firmaba: el envío quedó fallido; se muestra la pantalla de falla.
      if (e instanceof ApiError && e.body.code === 'authorization_expired' && createdId) {
        const id = createdId;
        const r = await api<{ transfer: Transfer }>(`/api/transfers/${id}`).catch(() => null);
        if (r) {
          setTransfer(r.transfer);
          setStep('status');
          return;
        }
      }
      setError(errorText(e));
      // Un rechazo del límite actualiza el cupo mostrado.
      if (e instanceof ApiError && e.body.code === 'daily_limit') api<Limits>('/api/transfers/limits').then(setLimits).catch(() => undefined);
    } finally {
      setBusy(null);
    }
  }

  function tryAgain() {
    setTransfer(null);
    toReview();
  }

  // ------------------------------------------------------------------ pantallas

  const back =
    step === 'recipient' ? onBack : step === 'amount' ? () => setStep('recipient') : step === 'review' ? () => setStep('amount') : undefined;
  const overlay = busy && busy !== WAITING_CONFIRMATION ? <ProcessingOverlay detail={busy} /> : null;

  if (step === 'status' && transfer) {
    const pendingFor = now - (transfer.submittedAt ?? transfer.createdAt);
    const slow = transfer.status === 'pending' && pendingFor > SLOW_AFTER_MS;
    const waiting = transfer.status === 'pending' && !slow;
    return (
      <SheetFrame
        title="Send USDC"
        subtitle="Transfer status"
        onClose={onClose}
        footer={
          transfer.status === 'failed' ? (
            <div className="flex flex-col gap-2">
              <PrimaryButton onClick={tryAgain} disabled={false}>
                Try again
              </PrimaryButton>
              <button type="button" onClick={onClose} className="h-12 rounded-2xl text-sm font-semibold text-slate-600 hover:bg-slate-100">
                Back to home
              </button>
            </div>
          ) : (
            <PrimaryButton onClick={onClose} disabled={false}>
              {transfer.status === 'confirmed' ? 'Done' : 'Close (keeps processing)'}
            </PrimaryButton>
          )
        }
        overlay={waiting ? <ProcessingOverlay detail={`Confirming on Polygon… ${Math.max(0, Math.round(pendingFor / 1000))}s`} /> : null}
      >
        <TransferResult t={transfer} slow={slow} />
      </SheetFrame>
    );
  }

  if (step === 'review') {
    return (
      <SheetFrame
        title="Send USDC"
        subtitle="Review"
        onBack={back}
        onClose={onClose}
        disabled={!!busy}
        progress={[3, 3]}
        overlay={overlay}
        footer={
          <PrimaryButton onClick={confirm} disabled={!!busy}>
            Confirm &amp; send
          </PrimaryButton>
        }
      >
        <section className="rounded-3xl bg-white border border-slate-200 shadow-glow-blue p-6 text-center">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 truncate">{recipientEmail} gets</p>
          <p className="mt-2 text-5xl font-extrabold tracking-tighter text-slate-900 tabular-nums">
            {Number(amount).toFixed(2)} <span className="text-xl text-usdc">USDC</span>
          </p>
        </section>
        <section className="mt-3 rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
          <ReceiptRow label="To" value={recipientEmail} />
          <ReceiptRow label="You send" value={`${Number(amount).toFixed(2)} USDC`} mono />
          <ReceiptRow label="Fee" value="0.00 USDC" />
          <ReceiptRow label="Network fee" value="Covered by the app" valueClass="text-emerald-700" />
          <ReceiptRow label="Arrives" value="In seconds" />
        </section>
        <p className="mt-3 text-[11px] text-slate-500 leading-relaxed">Transfers between USDC Wallet users can&apos;t be reversed. Check the email before you confirm.</p>
        <p className="mt-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">Testnet: USDC on Polygon Amoy has no real value.</p>
        {error && <ErrorBox text={error} />}
      </SheetFrame>
    );
  }

  if (step === 'amount') {
    return (
      <SheetFrame
        title="Send USDC"
        subtitle="Amount"
        onBack={back}
        onClose={onClose}
        progress={[2, 3]}
        footer={
          <PrimaryButton onClick={toReview} disabled={!amountReady}>
            Continue
          </PrimaryButton>
        }
      >
        <RecipientCard email={recipientEmail} label="To" action={{ text: 'Change', onClick: () => setStep('recipient') }} />
        <div className="text-center py-8">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">You send</p>
          <div className="mt-2 flex items-baseline justify-center gap-2">
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value.trim())}
              aria-label="Amount in USDC"
              // field-sizing: content → el ancho sigue al texto, así "USDC" queda pegado al número.
              className="field-sizing-content min-w-[1ch] max-w-[70vw] bg-transparent text-center text-6xl font-extrabold tracking-tighter text-slate-900 tabular-nums placeholder:text-slate-300 focus:outline-none"
            />
            <span className="text-2xl font-extrabold text-usdc">USDC</span>
          </div>
          <div className="mt-2 flex items-center justify-center gap-2 text-[11px] font-medium">
            {overBalance ? (
              <span className="text-rose-600">More than your balance</span>
            ) : belowMin ? (
              <span className="text-rose-600">The minimum is {limits!.minUsdc} USDC</span>
            ) : overDaily ? (
              <span className="text-rose-600">
                You can send up to {limits!.remainingUsdc} USDC more today
                {limits!.retryAt ? ` · more from ${new Date(limits!.retryAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}` : ''}
              </span>
            ) : (
              balance !== null && <span className="text-slate-500">Balance: {balance} USDC</span>
            )}
            {maxAmount !== null && Number(maxAmount) > 0 && (
              <button
                type="button"
                onClick={() => setAmount(maxAmount)}
                className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 font-bold text-slate-700"
              >
                Max
              </button>
            )}
          </div>
          {limits && (
            <p className="mt-3 text-[11px] text-slate-400">
              Min {limits.minUsdc} USDC · up to {limits.maxPerDayUsdc} USDC per 24 h
            </p>
          )}
        </div>
      </SheetFrame>
    );
  }

  // Paso 1: email del destinatario.
  const typedEmail = normalize(emailInput);
  const result = lookup.email === typedEmail || lookup.state === 'error' ? lookup : { state: 'idle' as const, email: '' };
  return (
    <SheetFrame
      title="Send USDC"
      subtitle="To another USDC Wallet user"
      onBack={back}
      onClose={onClose}
      progress={[1, 3]}
      footer={
        <PrimaryButton onClick={() => setStep('amount')} disabled={!(result.state === 'found' && lookup.email === typedEmail)}>
          Continue
        </PrimaryButton>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          find();
        }}
        className="flex flex-col gap-1"
      >
        <label htmlFor="recipient-email" className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Recipient&apos;s email
        </label>
        <div className="flex gap-2">
          <input
            id="recipient-email"
            // type="text": con type="email" el navegador bloquea el envío de una dirección 0x… y el
            // usuario no ve nuestro aviso de que las wallets no se aceptan.
            type="text"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            placeholder="name@example.com"
            value={emailInput}
            onChange={(e) => {
              setEmailInput(e.target.value);
              if (lookup.state === 'error') setLookup({ state: 'idle', email: '' });
            }}
            className={inputCls}
          />
          <button type="submit" disabled={!(isEmail(emailInput) || isWalletAddress(emailInput)) || lookup.state === 'checking'} className={smallBtnCls}>
            {lookup.state === 'checking' ? <Spinner /> : 'Find'}
          </button>
        </div>
        <span className="text-[11px] font-medium text-slate-400">They must already have a USDC Wallet account. Wallet addresses aren&apos;t accepted.</span>
      </form>

      <div className="mt-4">
        {result.state === 'checking' && (
          <div className="flex items-center gap-3 rounded-2xl bg-white border border-slate-200 px-4 py-4 text-sm text-slate-500">
            <Spinner /> Looking up {result.email}…
          </div>
        )}
        {result.state === 'found' && <RecipientCard email={result.email} label="USDC Wallet user" found />}
        {result.state === 'not_found' && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3">
            <p className="text-sm font-semibold text-amber-900">No USDC Wallet account with this email</p>
            <p className="mt-0.5 text-xs text-amber-800">You can only send to people who already signed up. Ask them to create an account with {result.email}.</p>
          </div>
        )}
        {result.state === 'self' && <ErrorBox text="That's your own email. Enter someone else's." />}
        {result.state === 'cannot_receive' && <ErrorBox text="This account can't receive transfers." />}
        {result.state === 'error' && <ErrorBox text={result.error ?? 'Could not look up this email'} />}
      </div>
    </SheetFrame>
  );
}

function RecipientCard({ email, label, found, action }: { email: string; label: string; found?: boolean; action?: { text: string; onClick: () => void } }) {
  return (
    <div className={`flex items-center gap-3 rounded-2xl px-4 py-3 border ${found ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-slate-200'}`}>
      <span className="w-10 h-10 rounded-full bg-usdc text-white text-xs font-bold flex items-center justify-center shrink-0">{initialsOf(email)}</span>
      <span className="min-w-0">
        <span className={`block text-[11px] font-bold uppercase tracking-wider ${found ? 'text-emerald-800' : 'text-slate-500'}`}>{label}</span>
        <span className="block text-sm font-semibold text-slate-900 truncate">{email}</span>
      </span>
      {found && <span className="ml-auto w-7 h-7 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shrink-0">✓</span>}
      {action && (
        <button type="button" onClick={action.onClick} className="ml-auto text-xs font-bold text-usdc hover:underline">
          {action.text}
        </button>
      )}
    </div>
  );
}

function TransferResult({ t, slow }: { t: Transfer; slow: boolean }) {
  const done = t.status === 'confirmed';
  const failed = t.status === 'failed';
  return (
    <div className="flex flex-col gap-4">
      <section className="relative overflow-hidden rounded-3xl bg-white border border-slate-200 shadow-glow-blue px-6 pt-8 pb-6 text-center">
        <div
          className={`pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full blur-3xl ${
            done ? 'bg-emerald-400/25' : failed ? 'bg-rose-400/20' : 'bg-blue-500/15'
          }`}
        />
        <div className="relative flex flex-col items-center">
          <StatusBadge state={done ? 'done' : failed ? 'failed' : 'working'} />
          <p className="mt-5 text-2xl font-bold tracking-tight text-slate-900">
            {done ? `Sent ${Number(t.amountUsdc).toFixed(2)} USDC` : failed ? 'Transfer failed' : `Sending ${Number(t.amountUsdc).toFixed(2)} USDC`}
          </p>
          <p className="mt-1 text-sm text-slate-500 truncate max-w-full">
            {failed ? (t.failureReason ?? 'The transfer could not be sent.') : `to ${t.recipientEmail}`}
          </p>
          {failed && (
            <p className="mt-4 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-full px-3 py-1.5">No funds left your wallet</p>
          )}
        </div>
      </section>

      {slow && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">
          This is taking longer than usual. Your transfer will arrive; you can close this screen and follow it on Polygonscan.
        </p>
      )}

      {!failed && (
        <section className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 animate-[fade-up_0.5s_ease-out]">
          <ReceiptRow label="Amount" value={`${Number(t.amountUsdc).toFixed(2)} USDC`} mono />
          <ReceiptRow label="To" value={t.recipientEmail} />
          <ReceiptRow label="Fee" value="0.00 USDC · gas covered" />
          {t.txHash && <TxRow hash={t.txHash} />}
          <ReceiptRow label="Date" value={new Date(t.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} />
        </section>
      )}
    </div>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-4 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
      {text}
    </p>
  );
}

function errorText(e: unknown) {
  if (e instanceof ApiError && e.body.code === 'insufficient_balance') return 'Not enough balance';
  return message(e);
}
