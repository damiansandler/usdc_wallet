'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { addNotice } from '@/lib/ui/add';
import { message } from '@/lib/ui/flow';
import { addPattern, addSteps } from '@/lib/ui/steps';
import { SheetFrame } from '../sheet';
import { Button } from '../ui/button';
import { AlertIcon, ChevronDownIcon, LockIcon } from '../ui/icons';
import { AmountInput } from '../ui/inputs';
import { DoneScreen, NoticeScreen, WaitingScreen } from '../ui/outcome';
import { StatusSteps } from '../ui/progress';
import { useReceiptDownload } from '../ui/use-receipt';
import { txUrl } from '@/lib/explorer';
import { usd } from '@/lib/ui/format';
import { tabMemory } from '@/lib/tab-memory';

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
  /** The server stopped it for review: it won't move on its own. */
  held: boolean;
  createdAt: number;
  depositedAt: number | null;
};

const PRESETS = ['10', '25', '50'];
const MIN = 5;
const TERMINAL: PurchaseStatus[] = ['deposited', 'failed', 'refunded', 'charged_back'];

type Step = 'amount' | 'pay' | 'status';

/**
 * Checkouts opened in this tab whose result the user hasn't seen. They're sent with the next purchase so the server
 * checks they weren't paid. A link can be paid for 30 minutes, plus a margin for a payment that finishes late.
 */
const unseen = tabMemory<{ at: number; failed?: boolean }>('open-checkouts', 45 * 60 * 1000);

/**
 * Forgets a checkout only when the server knows how it ended up: until then it may have a payment. A failed one is
 * kept (without following it) because another card may have gone through on the same checkout.
 */
function settle(p: Purchase) {
  const kept = unseen.read()[p.id];
  if (p.status === 'created' || !kept) return;
  if (p.status === 'failed') unseen.set(p.id, { ...kept, failed: true });
  else unseen.remove(p.id);
}

/** Add funds: amount (with instant fees) → Coinflow payment screen → status → receipt. */
export function AddMoneySheet({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const [step, setStep] = useState<Step>('amount');
  const [amount, setAmount] = useState('');
  const [remaining, setRemaining] = useState<string | null>(null);
  /** Maximum per purchase (reported by the server; Coinflow sandbox accepts no more than 100). */
  const [maxPer, setMaxPer] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteTry, setQuoteTry] = useState(0);
  /** Error from the last quote, with the amount it belongs to. */
  const [quoteError, setQuoteError] = useState<{ amount: string; message: string } | null>(null);
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The status shown belongs to a payment made before, not to the last tap on Pay. */
  const [earlier, setEarlier] = useState(false);
  const receipt = useReceiptDownload();

  const value = amount.trim();
  const amountValid = /^\d+(\.\d{1,2})?$/.test(value) && Number(value) >= MIN;
  const overMax = amountValid && maxPer !== null && Number(value) > Number(maxPer);
  const overLimit = amountValid && !overMax && remaining !== null && Number(value) > Number(remaining);
  const amountError = !value
    ? null
    : !/^\d*(\.\d{0,2})?$/.test(value)
      ? 'Use up to 2 decimals'
      : Number(value) < MIN
        ? `The minimum is $${MIN}`
        : overMax
          ? `The maximum per purchase is $${formatPlain(maxPer!)}`
          : overLimit
          ? `You can add up to $${formatPlain(remaining!)} more today`
          : null;
  // The quote only counts if it is for the amount shown now.
  const quoteReady = !!quote && amountValid && Number(quote.amountUsdc) === Number(value);
  const currentQuoteError = quoteError && quoteError.amount === value ? quoteError.message : null;
  const quoting = amountValid && !overLimit && !overMax && !quoteReady && !currentQuoteError;

  // Remaining allowance for the day (the minimum quote reports it).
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

  // Instant fees: quote a moment after the user stops typing.
  useEffect(() => {
    if (step !== 'amount' || !amountValid || overLimit || overMax) return;
    let cancelled = false;
    const id = setTimeout(async () => {
      try {
        const q = await api<Quote>('/api/purchases/quote', { method: 'POST', body: JSON.stringify({ amountUsdc: value }) });
        if (cancelled) return;
        setQuote(q);
        setQuoteError(null);
        setRemaining(q.remainingTodayUsdc);
      } catch (e) {
        if (!cancelled) setQuoteError({ amount: value, message: message(e) });
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [api, step, value, amountValid, overLimit, overMax, quoteTry]);

  function retryQuote() {
    setQuoteError(null);
    setQuoteTry((n) => n + 1);
  }

  const update = useCallback((p: Purchase) => {
    settle(p);
    setPurchase(p);
  }, []);

  const showStatus = useCallback(
    (p: Purchase, isEarlier = false) => {
      update(p);
      setEarlier(isEarlier);
      setStep('status');
    },
    [update],
  );

  async function startPayment() {
    setBusy('Opening secure checkout');
    setError(null);
    try {
      const r = await api<{ purchase: Purchase; checkoutUrl: string }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({ amountUsdc: value, unfinished: Object.keys(unseen.read()).slice(-40) }),
      });
      unseen.set(r.purchase.id, { at: Date.now() });
      setPurchase(r.purchase);
      setCheckoutUrl(r.checkoutUrl);
      setStep('pay');
    } catch (e) {
      if (e instanceof ApiError && e.body.code === 'payment_found' && e.body.purchase) return showStatus(e.body.purchase as Purchase, true);
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  // Notice from Coinflow's screen: the payment finished (it carries the paymentId).
  const reported = useRef(false);
  useEffect(() => {
    if (step !== 'pay' || !checkoutUrl || !purchase) return;
    const origin = new URL(checkoutUrl).origin;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      const { success, paymentId } = readCoinflowMessage(event.data);
      if (!success && !paymentId) return;
      showStatus(purchase);
      if (paymentId && !reported.current) {
        reported.current = true;
        api<{ purchase: Purchase }>(`/api/purchases/${purchase.id}/payment`, { method: 'POST', body: JSON.stringify({ paymentId }) })
          .then((r) => update(r.purchase))
          .catch(() => undefined); // the webhook or the Coinflow query will resolve it anyway
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [api, step, checkoutUrl, purchase, update, showStatus]);

  // Tracking: once paid, that purchase until a final status. Before that, every checkout this tab left without a result
  // (Coinflow may not notify, or the user went back after paying): paying again would charge the card twice.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (step === 'amount' && busy) return;
    if (step === 'status' && (!purchase || TERMINAL.includes(purchase.status))) return;
    const open = Object.entries(unseen.read()).flatMap(([id, c]) => (c.failed ? [] : [id]));
    const ids = step === 'status' ? [purchase!.id] : open.slice(-3);
    if (ids.length === 0) return;
    let cancelled = false;
    const every = step === 'amount' ? 8000 : step === 'pay' ? 4000 : purchase!.status === 'delayed' || purchase!.status === 'in_review' ? 8000 : 2500;
    const timer = setTimeout(async () => {
      for (const id of ids) {
        const p = await api<{ purchase: Purchase }>(`/api/purchases/${id}`).then((r) => r.purchase, () => null); // retried in the next round
        if (cancelled) return;
        if (!p) continue;
        const current = step === 'pay' && id === purchase?.id;
        if (step === 'status') update(p);
        else if (p.status === 'failed' && !current) settle(p);
        else if (p.status !== 'created') return showStatus(p, !current);
      }
      setRound((n) => n + 1);
    }, every);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, step, purchase, busy, round, update, showStatus]);

  const restart = () => {
    setPurchase(null);
    setCheckoutUrl(null);
    reported.current = false;
    setStep('amount');
  };

  const back = () => (step === 'pay' ? setStep('amount') : onClose());

  // ------------------------------------------------------------------ purchase state
  if (step === 'status' && purchase) {
    const p = purchase;
    const steps = addSteps(p.status);
    const lead = earlier ? 'This is your earlier payment, not a new one. ' : '';
    const tryAgainActions = (
      <>
        <Button onClick={restart} className="w-full">
          Try again
        </Button>
        <Button variant="ghost" size="md" onClick={onClose} className="w-full">
          Back to home
        </Button>
      </>
    );
    const homeAction = (
      <Button onClick={onClose} className="w-full">
        Back to home
      </Button>
    );

    const notice = addNotice(p.notice, p.held);
    // A problem that doesn't advance on its own (mismatched amounts) uses the delay pattern even if the purchase is still
    // "in progress": the waiting screen would say "It keeps going".
    const basePattern = addPattern(p.status);
    const pattern = basePattern === 'waiting' && notice && !notice.progressing ? 'delayed' : basePattern;

    if (pattern === 'done') {
      return (
        <SheetFrame title="Funds added" onClose={onClose} hero>
          <DoneScreen
            title="Funds added"
            subtitle={earlier ? 'This is your earlier payment, not a new one' : 'Paid with your card'}
            ticket={{
              label: 'You received',
              amount: usd(p.amountUsdc),
              unit: 'USDC',
              rows: [
                { label: 'Fees', value: `$${p.fees.total}` },
                { label: 'Total paid', value: `$${p.totalUsd}` },
                ...(p.forwardTxHash
                  ? [{ label: 'Transaction', value: `${p.forwardTxHash.slice(0, 6)}…${p.forwardTxHash.slice(-6)}`, href: txUrl(p.forwardTxHash), copy: p.forwardTxHash }]
                  : []),
                { label: 'Date', value: new Date(p.depositedAt ?? p.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) },
              ],
            }}
            onDone={onClose}
            onDownload={() => receipt.download(`/api/purchases/${p.id}/receipt`, `purchase-receipt-${p.id.slice(0, 8)}.pdf`)}
            downloading={receipt.downloading}
            downloadError={receipt.error}
          />
        </SheetFrame>
      );
    }

    if (pattern === 'failed') {
      return (
        <SheetFrame title="Add money" onClose={onClose} mobileTitle="none">
          <NoticeScreen
            kind="failed"
            title={p.failure ? (ERROR_TITLES[p.failure.category] ?? 'Card declined') : 'Payment failed'}
            body={`${lead}${p.failure?.message ?? 'The payment did not go through. You were not charged.'}`}
            // A purchase becomes failed before being charged (specs/001-add-funds): no money moved.
            moneyMoved={false}
            actions={tryAgainActions}
          />
        </SheetFrame>
      );
    }

    // Technical data (Coinflow id and the server notice, which may contain jargon): collapsed (rule 7).
    // Once refunded or reversed, the notice is hidden: it could promise a retry that won't happen.
    const showNote = pattern !== 'cancelled' && !!p.notice;
    const technical =
      p.coinflowPaymentId || showNote ? (
        <details className="rounded-3xl border border-line bg-white px-5 text-left">
          <summary className="flex min-h-12 cursor-pointer list-none items-center text-sm font-semibold text-ink">Technical details</summary>
          <dl className="border-t border-line text-sm">
            {p.coinflowPaymentId && (
              <div className="flex min-h-11 items-center justify-between gap-4">
                <dt className="text-muted">Coinflow payment</dt>
                <dd className="truncate font-mono font-semibold text-ink">{p.coinflowPaymentId}</dd>
              </div>
            )}
            {showNote && (
              <div className="flex items-start justify-between gap-4 py-3">
                <dt className="shrink-0 text-muted">Status note</dt>
                <dd className="text-right text-body">{p.notice}</dd>
              </div>
            )}
          </dl>
        </details>
      ) : undefined;

    if (pattern === 'cancelled') {
      const refunded = p.status === 'refunded';
      return (
        <SheetFrame title="Add money" onClose={onClose} mobileTitle="none">
          <NoticeScreen
            kind="cancelled"
            title={refunded ? 'Payment refunded' : 'Payment reversed by your bank'}
            body={`${lead}${refunded ? 'The card payment was refunded to your card.' : 'Your bank disputed the card payment and reversed it.'}`}
            details={technical}
            actions={homeAction}
          />
        </SheetFrame>
      );
    }

    if (pattern === 'delayed') {
      const review = p.status === 'in_review';
      return (
        <SheetFrame title="Add money" onClose={onClose} mobileTitle="none">
          <NoticeScreen
            kind="delayed"
            title={review ? 'Your payment is in review' : 'Taking longer than usual'}
            body={
              <>
                {lead}
                {review ? (
                  "Coinflow is reviewing the payment. We'll let you know when it's done. You can close this; it keeps going and shows in Activity."
                ) : notice && !notice.progressing ? (
                  // A problem that doesn't advance on its own: don't promise that it "keeps going".
                  notice.line
                ) : (
                  <>
                    The USDC haven&apos;t reached your wallet yet. {notice?.line ?? "We're still checking."} You can close this; it keeps going and shows in Activity.
                  </>
                )}
              </>
            }
            details={
              <div className="flex flex-col gap-3">
                <StatusSteps steps={steps} tone="light" />
                {technical}
              </div>
            }
            actions={homeAction}
          />
        </SheetFrame>
      );
    }

    return (
      <SheetFrame title="Add money" onClose={onClose} hero>
        <WaitingScreen
          title={`Adding $${usd(p.amountUsdc)}`}
          // A server notice while still in progress ("Retrying…") is put in plain words.
          subtitle={`${lead}${notice?.line ?? "Your payment is processing. Please don't pay again."}`}
          steps={steps}
          onClose={onClose}
        />
      </SheetFrame>
    );
  }

  // ------------------------------------------------------------------ payment (Coinflow)
  if (step === 'pay' && checkoutUrl) {
    return (
      <SheetFrame
        title="Pay with card"
        subtitle={purchase ? `Total $${purchase.totalUsd} · you get ${usd(purchase.amountUsdc)} USDC` : undefined}
        onBack={back}
        onClose={onClose}
        progress={[2, 2]}
        footer={
          <p className="flex items-center justify-center gap-1.5 pb-2 text-meta text-muted">
            <LockIcon className="w-3.5 h-3.5" strokeWidth={2.2} />
            Card details go straight to Coinflow. We never see them.
          </p>
        }
      >
        {purchase && (
          <div className="mb-4 flex items-center justify-between rounded-[18px] bg-surface px-4 py-3 lg:hidden">
            <span className="flex flex-col">
              <span className="text-meta text-muted">Total to pay</span>
              <span className="text-xl font-semibold tracking-[-0.02em] text-ink tabular-nums">${purchase.totalUsd}</span>
            </span>
            <span className="flex flex-col items-end">
              <span className="text-meta text-muted">You get</span>
              <span className="text-copy font-semibold text-ink tabular-nums">{usd(purchase.amountUsdc)} USDC</span>
            </span>
          </div>
        )}
        {/* The payment screen belongs to Coinflow (iframe): its content can't be redesigned from here. */}
        <iframe
          src={checkoutUrl}
          title="Coinflow secure checkout"
          allow="payment *; clipboard-write"
          className="-mx-5 min-h-[560px] w-[calc(100%+2.5rem)] flex-1 border-0 bg-white lg:mx-0 lg:min-h-[640px] lg:w-full lg:rounded-3xl lg:border lg:border-line"
        />
      </SheetFrame>
    );
  }

  // ------------------------------------------------------------------ amount
  return (
    <SheetFrame
      title="Add money"
      onClose={onClose}
      disabled={!!busy}
      progress={[1, 2]}
      footer={
        <div className="flex flex-col gap-2.5">
          <Button onClick={startPayment} disabled={!quoteReady || quoting || overLimit || overMax} busy={!!busy} className="w-full">
            {busy ? `${busy}…` : quoteReady ? `Pay $${quote!.totalUsd}` : 'Pay'}
          </Button>
          <p className="flex items-center justify-center gap-1.5 pb-1 text-meta text-muted">
            <LockIcon className="w-3.5 h-3.5" strokeWidth={2.2} />
            Secure card payment by Coinflow
          </p>
        </div>
      }
    >
      <section className="flex flex-col items-center pt-2">
        <AmountInput
          label="You get"
          value={amount}
          onChange={(v) => {
            setAmount(v);
            setError(null);
          }}
          maxDecimals={2}
          invalid={!!amountError}
          // While the payment opens, the amount is already decided.
          disabled={!!busy}
          autoFocus
        />
        <p className={`mt-2 min-h-5 text-sm ${amountError ? 'font-semibold text-danger' : 'text-muted'}`} aria-live="polite">
          {amountError ?? (remaining === null ? '' : `Min $${MIN} · up to $${formatPlain(remaining)} today`)}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          {PRESETS.map((p) => {
            const on = Number(value) === Number(p);
            return (
              <button
                key={p}
                type="button"
                aria-pressed={on}
                disabled={!!busy}
                onClick={() => {
                  setAmount(p);
                  setError(null);
                }}
                className={`b-press h-11 min-w-[76px] rounded-full px-4 text-copy font-semibold transition-colors ${on ? 'bg-hero text-white' : 'bg-surface text-ink hover:bg-line'}`}
              >
                ${p}
              </button>
            );
          })}
        </div>
      </section>

      <div className="mt-7">
        {amountValid && !overLimit && !overMax ? (
          <FeesSummary quote={quoteReady ? quote : null} loading={quoting} error={currentQuoteError} onRetry={retryQuote} />
        ) : (
          <p className="rounded-[22px] bg-surface px-5 py-5 text-center text-sm text-muted">Enter an amount to see the fees</p>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-4 flex gap-2 rounded-2xl bg-danger-tint px-3.5 py-3 text-sm font-medium text-danger">
          <AlertIcon className="mt-0.5 w-4 h-4 shrink-0" strokeWidth={2.2} />
          {error}
        </p>
      )}
    </SheetFrame>
  );
}

/** You get · Fees (collapsible) · You pay, computed from the Coinflow quote. */
function FeesSummary({ quote, loading, error, onRetry }: { quote: Quote | null; loading: boolean; error: string | null; onRetry: () => void }) {
  const [open, setOpen] = useState(false);
  if (error) {
    return (
      <p role="alert" className="flex gap-2 rounded-[22px] bg-danger-tint px-4 py-3.5 text-sm font-medium text-danger">
        <AlertIcon className="mt-0.5 w-4 h-4 shrink-0" strokeWidth={2.2} />
        <span className="flex-1">{error}</span>
        <button type="button" onClick={onRetry} className="-my-3.5 min-h-11 shrink-0 font-semibold underline">
          Try again
        </button>
      </p>
    );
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
  const shimmer = <span aria-hidden className="b-shimmer inline-block h-3.5 w-16 rounded-full bg-line align-middle" />;

  return (
    <div className="b-rise rounded-[22px] bg-surface px-[18px] py-1" aria-busy={!ready}>
      <div className="flex items-center justify-between py-[13px]">
        <span className="text-copy text-muted">You get</span>
        <span className="text-copy font-semibold text-ink tabular-nums">{ready ? `${usd(quote.amountUsdc)} USDC` : shimmer}</span>
      </div>
      <button type="button" disabled={!ready} onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between border-t border-line-strong/60 py-[13px] text-left">
        <span className="flex items-center gap-1.5 text-copy text-muted">
          Fees
          <ChevronDownIcon className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={2.2} />
        </span>
        <span className="text-copy font-semibold text-ink tabular-nums">{ready ? `$${quote.fees.total}` : shimmer}</span>
      </button>
      {open && ready && (
        <div className="mb-2 rounded-2xl bg-white px-3.5 py-1">
          {extra.map(([label, v]) => (
            <div key={label} className="flex items-center justify-between py-1.5">
              <span className="text-meta text-muted">{label}</span>
              <span className="text-meta font-medium text-body tabular-nums">${v}</span>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between border-t border-line-strong/60 py-3.5">
        <span className="text-copy font-semibold text-ink">You pay</span>
        <span className="text-xl font-semibold tracking-[-0.02em] text-ink tabular-nums">{ready ? `$${quote.totalUsd}` : shimmer}</span>
      </div>
    </div>
  );
}

/** "150.00" to "150"; "150.50" to "150.5". */
function formatPlain(v: string) {
  return String(Number(v));
}

/** Titles of the 4 error messages (specs/001-add-funds/spec.md, Errors). */
const ERROR_TITLES: Record<string, string> = {
  incorrect_card_details: 'Incorrect card details',
  insufficient_funds: 'Insufficient funds',
  contact_bank: 'Contact your bank',
  card_declined: 'Card declined',
};

/** Reads the notice from Coinflow's payment screen (it may arrive as JSON text or an object). */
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
