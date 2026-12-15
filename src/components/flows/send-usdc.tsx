'use client';

import { useEffect, useRef, useState } from 'react';
import { useSignTypedData } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { floor2, message, messageAfterSigning, withDomainType, type TypedData, WAITING_CONFIRMATION } from '@/lib/ui/flow';
import { usdcPrompt } from '@/lib/ui/sign';
import { AvailableBalance, initialsOf, SheetFrame } from '../sheet';
import { Button, Pill } from '../ui/button';
import { AlertIcon, CheckIcon, ChevronRightIcon, InfoIcon, MailIcon, Spinner } from '../ui/icons';
import { AmountInput } from '../ui/inputs';
import { DoneScreen, NoticeScreen, WaitingScreen } from '../ui/outcome';
import { useReceiptDownload } from '../ui/use-receipt';
import { txUrl } from '@/lib/explorer';
import { ErrorBox } from '@/components/ui/error-box';

const money = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type TransferStatus = 'created' | 'pending' | 'confirmed' | 'failed';
type Transfer = {
  id: string;
  status: TransferStatus;
  amountUsdc: string;
  /** null on the demo account: all visitors share it. */
  recipientEmail: string | null;
  txHash: string | null;
  failureReason: string | null;
  submittedAt: number | null;
  createdAt: number;
  updatedAt: number;
};
type Limits = { minUsdc: string; maxPerDayUsdc: string; usedUsdc: string; remainingUsdc: string; retryAt: number | null };
type LookupState = { state: 'idle' | 'checking' | 'found' | 'not_found' | 'self' | 'cannot_receive' | 'error'; email: string; error?: string };

type Step = 'recipient' | 'amount' | 'review' | 'status';
// After this long without confirmation, tell the user it will arrive (never shown as failed because of a delay).
const SLOW_AFTER_MS = 2 * 60 * 1000;

const normalize = (v: string) => v.replace(/\s+/g, '').toLowerCase();
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalize(v));
const isWalletAddress = (v: string) => /^0x[0-9a-f]{40}$/i.test(v.trim());

/** Send → USDC: recipient email → amount → review → signature (Privy) → status. */
export function SendUsdcSheet({
  balance,
  initialEmail,
  skipToAmount,
  onBack,
  onClose,
}: {
  balance: string | null;
  initialEmail?: string;
  /** From a recent recipient: if the lookup finds them, skip to the amount. */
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
  // One idempotency key per recipient and amount: confirming the same send again, even after going back, finds the
  // first transfer instead of starting another one. Only a transfer that certainly failed frees its key.
  const attempts = useRef(new Map<string, string>());
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const receipt = useReceiptDownload();
  // Each search has a number: if the response of an old one arrives, it is discarded (it doesn't change the recipient).
  const lookupSeq = useRef(0);
  const [recents, setRecents] = useState<string[]>([]);

  // Current limits and remaining allowance in 24 h.
  useEffect(() => {
    let cancelled = false;
    api<Limits>('/api/transfers/limits')
      .then((l) => !cancelled && setLimits(l))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Recent USDC recipients, to pick with one tap on the first step.
  useEffect(() => {
    let cancelled = false;
    api<{ recipients: { kind: string; email?: string }[] }>('/api/send/recents')
      .then((r) => !cancelled && setRecents(r.recipients.filter((x) => x.kind === 'usdc' && x.email).map((x) => x.email!)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Pre-filled email (search box or recent): looked up as soon as the screen opens.
  useEffect(() => {
    if (!initialEmail || !isEmail(initialEmail)) return;
    let cancelled = false;
    const seq = ++lookupSeq.current;
    const current = () => !cancelled && seq === lookupSeq.current;
    api<{ status: LookupState['state']; email: string }>('/api/transfers/lookup', { method: 'POST', body: JSON.stringify({ email: initialEmail }) })
      .then((r) => {
        if (!current()) return;
        setLookup({ state: r.status, email: r.email });
        if (r.status === 'found' && skipToAmount) setStep('amount');
      })
      .catch((e) => current() && setLookup({ state: 'error', email: normalize(initialEmail), error: message(e) }));
    return () => {
      cancelled = true;
    };
  }, [api, initialEmail, skipToAmount]);

  async function find(value = emailInput) {
    if (isWalletAddress(value)) {
      setLookup({ state: 'error', email: '', error: "Wallet addresses aren't accepted. Enter the recipient's email." });
      return;
    }
    if (!isEmail(value)) return;
    const email = normalize(value);
    const seq = ++lookupSeq.current;
    setLookup({ state: 'checking', email });
    try {
      const r = await api<{ status: LookupState['state']; email: string }>('/api/transfers/lookup', { method: 'POST', body: JSON.stringify({ email }) });
      if (seq === lookupSeq.current) setLookup({ state: r.status, email: r.email });
    } catch (e) {
      if (seq === lookupSeq.current) setLookup({ state: 'error', email, error: message(e) });
    }
  }

  // Track the transfer until a final status; the clock drives the counter and the delay notice.
  useEffect(() => {
    if (step !== 'status' || !transfer || transfer.status !== 'pending') return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setTimeout(async () => {
      try {
        const r = await api<{ transfer: Transfer }>(`/api/transfers/${transfer.id}`);
        setTransfer(r.transfer);
      } catch {
        setTransfer((t) => (t ? { ...t } : t)); // retried on the next cycle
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
  const attemptId = `${recipientEmail} ${Number(amount)}`; // "10" and "10.00" are the same send
  const amountReady = amountOk && !overBalance && !belowMin && !overDaily;
  // Pick the smaller of the two strings (without passing the result through number, which could give scientific notation).
  const maxAmount =
    balance === null ? null : floor2(limits && Number(limits.remainingUsdc) < Number(balance) ? limits.remainingUsdc : balance);

  function toReview() {
    setError(null);
    setStep('review');
  }

  async function confirm() {
    setError(null);
    const idempotencyKey = attempts.current.get(attemptId) ?? crypto.randomUUID();
    attempts.current.set(attemptId, idempotencyKey);
    let signedId: string | null = null;
    try {
      setBusy('Preparing your transfer');
      const created = await api<{ transfer: Transfer; typedData: TypedData }>('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({ email: recipientEmail, amountUsdc: amount, idempotencyKey }),
      });
      setTransfer(created.transfer);
      if (created.transfer.status !== 'created') {
        // Already sent with this key (retry): show its status.
        setStep('status');
        return;
      }

      // While Privy shows its confirmation window, the screen is not covered.
      setBusy(WAITING_CONFIRMATION);
      const { signature } = await signTypedData(withDomainType(created.typedData), {
        uiOptions: usdcPrompt(amount, recipientEmail),
      });
      signedId = created.transfer.id;

      setBusy('Sending your USDC');
      const sent = await api<{ transfer: Transfer }>(`/api/transfers/${created.transfer.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ signature }),
      });
      setTransfer(sent.transfer);
      setNow(Date.now());
      setStep('status');
    } catch (e) {
      if (signedId) {
        // The request may have arrived even if its answer didn't, or the authorization expired: the server knows.
        const now = await api<{ transfer: Transfer }>(`/api/transfers/${signedId}`).catch(() => null);
        if (now && now.transfer.status !== 'created') {
          setTransfer(now.transfer);
          setNow(Date.now());
          setStep('status');
          return;
        }
        setError(messageAfterSigning(e));
        return;
      }
      setError(errorText(e));
      // A limit rejection updates the allowance shown.
      if (e instanceof ApiError && e.body.code === 'daily_limit') api<Limits>('/api/transfers/limits').then(setLimits).catch(() => undefined);
    } finally {
      setBusy(null);
    }
  }

  /** Only offered when the transfer failed and no money moved: the next one is a new attempt. */
  function tryAgain() {
    attempts.current.delete(attemptId);
    setTransfer(null);
    toReview();
  }

  // ------------------------------------------------------------------ screens

  const back =
    step === 'recipient' ? onBack : step === 'amount' ? () => setStep('recipient') : step === 'review' ? () => setStep('amount') : undefined;
  const sub = <AvailableBalance balance={balance} />;

  if (step === 'status' && transfer) {
    const pendingFor = now - (transfer.submittedAt ?? transfer.createdAt);
    const slow = transfer.status === 'pending' && pendingFor > SLOW_AFTER_MS;
    const amountText = money(transfer.amountUsdc);
    const to = transfer.recipientEmail ?? recipientEmail; // on the demo, the one just typed here

    if (transfer.status === 'confirmed') {
      return (
        <SheetFrame title="USDC sent" onClose={onClose} hero>
          <DoneScreen
            title="USDC sent"
            subtitle={`to ${to}`}
            via="person"
            ticket={{
              label: 'They got',
              amount: amountText,
              unit: 'USDC',
              rows: [
                { label: 'To', value: to },
                { label: 'Fee', value: '$0.00 · network covered' },
                ...(transfer.txHash
                  ? [{ label: 'Transaction', value: `${transfer.txHash.slice(0, 6)}…${transfer.txHash.slice(-6)}`, href: txUrl(transfer.txHash), copy: transfer.txHash }]
                  : []),
                { label: 'Date', value: new Date(transfer.submittedAt ?? transfer.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) },
              ],
            }}
            onDone={onClose}
            onDownload={() => receipt.download(`/api/transfers/${transfer.id}/receipt`, `usdc-receipt-${transfer.id.slice(0, 8)}.pdf`)}
            downloading={receipt.downloading}
            downloadError={receipt.error}
          />
        </SheetFrame>
      );
    }

    if (transfer.status === 'failed') {
      return (
        <SheetFrame title="Send USDC" onClose={onClose} mobileTitle="none">
          <NoticeScreen
            kind="failed"
            title="Transfer failed"
            body={transfer.failureReason ?? 'The transfer could not be sent.'}
            // A USDC send becomes failed only if it never went out (it reverted or the authorization wasn't used).
            moneyMoved={false}
            actions={
              <>
                <Button onClick={tryAgain} className="w-full">
                  Try again
                </Button>
                <Button variant="ghost" size="md" onClick={onClose} className="w-full">
                  Back to home
                </Button>
              </>
            }
          />
        </SheetFrame>
      );
    }

    if (slow) {
      return (
        <SheetFrame title="Send USDC" onClose={onClose} mobileTitle="none">
          <NoticeScreen
            kind="delayed"
            title="Taking longer than usual"
            body={`Your ${amountText} USDC to ${to} will arrive. You can close this; it keeps going and shows in Activity.`}
            details={transfer.txHash ? <TechnicalHash hash={transfer.txHash} /> : undefined}
            actions={
              <Button onClick={onClose} className="w-full">
                Close
              </Button>
            }
          />
        </SheetFrame>
      );
    }

    return (
      <SheetFrame title="Send USDC" onClose={onClose} hero>
        <WaitingScreen
          title={`Sending $${amountText}`}
          subtitle={`To ${to}. This only takes a few seconds.`}
          steps={[
            { label: 'Approved by you', state: 'done' },
            { label: 'Sending', state: 'active', detail: `${Math.max(0, Math.round(pendingFor / 1000))}s` },
            { label: 'Delivered', state: 'todo' },
          ]}
          onClose={onClose}
        />
      </SheetFrame>
    );
  }

  if (step === 'review') {
    // While Privy shows its signing window the button isn't changed.
    const working = busy && busy !== WAITING_CONFIRMATION ? busy : null;
    return (
      <SheetFrame
        title="Send USDC"
        subtitle={sub}
        center={<span className="text-base font-semibold text-ink">Review</span>}
        onBack={back}
        onClose={onClose}
        disabled={!!busy}
        progress={[3, 3]}
        footer={
          <Button onClick={confirm} busy={!!busy} className="w-full">
            {working ? `${working}…` : 'Confirm & send'}
          </Button>
        }
      >
        <section className="flex flex-col items-center text-center">
          <div aria-hidden className="flex items-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full border-[3px] border-white bg-hero text-copy font-bold text-white">You</span>
            <span className="-mx-0.5 h-0.5 w-[34px] bg-[repeating-linear-gradient(90deg,#C4CEDD_0_4px,transparent_4px_8px)]" />
            <span className="flex h-14 w-14 items-center justify-center rounded-full border-[3px] border-white bg-tint text-lg font-bold text-hero">{initialsOf(recipientEmail)}</span>
          </div>
          <p className="mt-5 text-amount font-semibold leading-none tracking-[-0.05em] tabular-nums">${money(amount)}</p>
          <p className="mt-2.5 max-w-full truncate text-copy text-muted">
            to <span className="font-semibold text-ink">{recipientEmail}</span>
          </p>
        </section>
        <dl className="mt-7 flex flex-col divide-y divide-line-strong/60 rounded-[22px] bg-surface px-[18px] py-1">
          <Line label="They get" value={`${money(amount)} USDC`} />
          <Line label="Fee" value="$0.00" />
          <Line label="Network fee" value="Covered by the app" positive />
          <Line label="Arrives" value="In seconds" />
        </dl>
        <p className="mt-3.5 flex gap-2 px-1 text-meta leading-relaxed text-muted">
          <InfoIcon className="mt-0.5 w-4 h-4 shrink-0" />
          Transfers can&apos;t be reversed. Check the email before you send.
        </p>
        {error && <ErrorBox text={error} />}
      </SheetFrame>
    );
  }

  if (step === 'amount') {
    const hint = overBalance
      ? 'More than your balance'
      : belowMin
        ? `The minimum is $${limits!.minUsdc}`
        : overDaily
          ? `You can send up to $${limits!.remainingUsdc} more today${
              limits!.retryAt ? ` · more from ${new Date(limits!.retryAt).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })}` : ''
            }`
          : null;
    return (
      <SheetFrame
        title="Send USDC"
        subtitle={sub}
        center={<RecipientChip email={recipientEmail} onClick={() => setStep('recipient')} />}
        aside={<span className="w-11" />}
        onBack={back}
        onClose={onClose}
        progress={[2, 3]}
        footer={
          <div className="flex flex-col items-center gap-3">
            {limits && (
              <span className="text-meta text-muted">
                Min ${limits.minUsdc} · up to ${limits.maxPerDayUsdc} per 24 hours
              </span>
            )}
            <Button onClick={toReview} disabled={!amountReady} className="w-full">
              Continue
            </Button>
          </div>
        }
      >
        <div className="hidden lg:block">
          <RecipientChip email={recipientEmail} onClick={() => setStep('recipient')} />
        </div>
        <section className="flex flex-col items-center pt-10 lg:pt-8">
          <AmountInput label="You send" value={amount} onChange={setAmount} maxDecimals={2} invalid={!!hint} autoFocus />
          <p className={`mt-2 min-h-5 text-sm ${hint ? 'font-semibold text-danger' : 'text-muted'}`} aria-live="polite">
            {hint ?? ''}
          </p>
          {balance !== null && (
            <div className="mt-2 flex items-center gap-2 text-sm text-muted tabular-nums">
              {/* On desktop the balance is already in the header ("$X available"): here only Max remains. */}
              <span className="lg:hidden">Balance ${money(balance)}</span>
              {maxAmount !== null && Number(maxAmount) > 0 && (
                <button type="button" onClick={() => setAmount(maxAmount)} className="-my-2 inline-flex min-h-11 items-center">
                  <span className="rounded-full bg-surface px-3 py-1.5 text-meta font-bold text-hero">Max</span>
                </button>
              )}
            </div>
          )}
        </section>
      </SheetFrame>
    );
  }

  // Step 1: recipient email.
  const typedEmail = normalize(emailInput);
  const result = lookup.email === typedEmail || lookup.state === 'error' ? lookup : { state: 'idle' as const, email: '' };
  const pickRecent = (email: string) => {
    setEmailInput(email);
    void find(email);
  };
  return (
    <SheetFrame
      title="Send USDC"
      subtitle={sub}
      mobileTitle="none"
      aside={<Pill tone="positive">Free · arrives in seconds</Pill>}
      onBack={back}
      onClose={onClose}
      progress={[1, 3]}
      footer={
        <Button onClick={() => setStep('amount')} disabled={!(result.state === 'found' && lookup.email === typedEmail)} className="w-full">
          Continue
        </Button>
      }
    >
      <h2 className="-mt-2 text-heading font-semibold leading-tight tracking-[-0.03em] text-ink lg:mt-0 lg:text-2xl">Who are you sending to?</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void find();
        }}
        className="mt-5"
      >
        <label htmlFor="recipient-email" className="sr-only">
          Recipient email
        </label>
        <div className="flex h-14 items-center gap-2 rounded-[18px] border-[1.5px] border-line-strong bg-white pl-4 pr-2 transition-shadow focus-within:border-hero focus-within:shadow-[0_0_0_4px_rgba(27,78,155,0.12)]">
          <MailIcon className="w-[18px] h-[18px] shrink-0 text-faint" />
          <input
            id="recipient-email"
            // type="text": with type="email" the browser blocks submitting a 0x… address and the
            // user never sees our notice that wallets are not accepted.
            type="text"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            autoFocus={!initialEmail}
            placeholder="name@example.com"
            value={emailInput}
            onChange={(e) => {
              setEmailInput(e.target.value);
              if (lookup.state === 'error') setLookup({ state: 'idle', email: '' });
            }}
            onBlur={() => {
              if (isEmail(emailInput) && lookup.email !== normalize(emailInput)) void find();
            }}
            className="min-w-0 flex-1 border-0 bg-transparent text-base text-ink outline-none placeholder:text-muted"
          />
          <button
            type="submit"
            disabled={!(isEmail(emailInput) || isWalletAddress(emailInput)) || lookup.state === 'checking'}
            className="flex h-11 min-w-16 items-center justify-center rounded-xl bg-surface px-3.5 text-sm font-semibold text-ink disabled:text-muted"
          >
            {lookup.state === 'checking' ? <Spinner className="w-4 h-4" /> : 'Find'}
          </button>
        </div>
      </form>

      <div aria-live="polite">
        {result.state === 'idle' && <p className="mt-2 px-1 text-meta text-muted">They need an account here. Wallet addresses aren&apos;t accepted.</p>}
        {result.state === 'checking' && (
          <p className="mt-3 flex items-center gap-2 px-1 text-sm text-muted">
            <Spinner className="w-4 h-4" /> Looking up {result.email}…
          </p>
        )}
        {result.state === 'found' && (
          <div className="b-rise mt-3 flex items-center gap-3 rounded-[18px] bg-positive-tint px-3.5 py-3">
            <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-tint text-copy font-bold text-hero">
              {initialsOf(result.email)}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-xs font-semibold text-positive">Has an account · ready to receive</span>
              <span className="truncate text-copy font-semibold text-ink">{result.email}</span>
            </span>
            <CheckIcon className="w-5 h-5 shrink-0 text-positive" strokeWidth={2.6} />
          </div>
        )}
        {result.state === 'not_found' && (
          <Notice tone="amber" title="No account with this email" body={`You can only send to people who already signed up. Ask them to create an account with ${result.email}.`} />
        )}
        {result.state === 'self' && <Notice tone="danger" title="That's your own email" body="Enter someone else's email." />}
        {result.state === 'cannot_receive' && <Notice tone="danger" title="This account can't receive transfers" body="Try another email." />}
        {result.state === 'error' && <Notice tone="danger" title="Could not look up this email" body={result.error ?? 'Try again in a moment.'} />}
      </div>

      {recents.length > 0 && (
        <section className="mt-7">
          <h3 className="px-1 text-meta font-semibold text-muted">Recent</h3>
          <ul className="mt-1">
            {recents.slice(0, 5).map((email) => (
              <li key={email}>
                <button type="button" onClick={() => pickRecent(email)} className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-3.5 rounded-2xl px-1 py-2.5 text-left hover:bg-surface">
                  <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-tint text-sm font-bold text-hero">
                    {initialsOf(email)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-copy font-semibold text-ink">{email}</span>
                  <ChevronRightIcon className="w-[18px] h-[18px] text-faint" strokeWidth={2} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </SheetFrame>
  );
}

function RecipientChip({ email, onClick }: { email: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={`Change recipient: ${email}`} className="flex h-11 min-w-0 items-center gap-2 rounded-full bg-surface pl-1 pr-3.5 text-ink">
      <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tint text-meta font-bold text-hero">
        {initialsOf(email)}
      </span>
      <span className="truncate text-sm font-semibold">{email}</span>
    </button>
  );
}

function Line({ label, value, positive }: { label: string; value: string; positive?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-[13px]">
      <dt className="text-copy text-muted">{label}</dt>
      <dd className={`text-right text-copy font-semibold tabular-nums ${positive ? 'text-positive' : 'text-ink'}`}>{value}</dd>
    </div>
  );
}

function Notice({ tone, title, body }: { tone: 'amber' | 'danger'; title: string; body: string }) {
  const cls = tone === 'amber' ? 'bg-amber-tint text-amber' : 'bg-danger-tint text-danger';
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={`b-rise mt-3 flex gap-2.5 rounded-[18px] px-3.5 py-3 ${cls}`}>
      <AlertIcon className="mt-0.5 w-[18px] h-[18px] shrink-0" strokeWidth={2.1} />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-meta text-body">{body}</span>
      </span>
    </div>
  );
}

/** Send hash inside "Technical details" (spec rule 7). */
function TechnicalHash({ hash }: { hash: string }) {
  return (
    <details className="rounded-3xl border border-line bg-white px-5 text-left">
      <summary className="flex min-h-12 cursor-pointer list-none items-center text-sm font-semibold text-ink">Technical details</summary>
      <a href={txUrl(hash)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-between border-t border-line text-sm">
        <span className="text-muted">Transaction</span>
        <span className="font-mono font-semibold text-hero">
          {hash.slice(0, 8)}…{hash.slice(-6)} ↗
        </span>
      </a>
    </details>
  );
}

function errorText(e: unknown) {
  if (e instanceof ApiError && e.body.code === 'insufficient_balance') return 'Not enough balance';
  return message(e);
}
