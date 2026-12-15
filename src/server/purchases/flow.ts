import 'server-only';
import { config } from '@/server/config';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { parseUnits, type Address, type Hash } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { pool, withAdvisoryLock, withAdvisoryTryLock, withTransaction } from '@/server/db';
import { logEvent } from '@/server/logs';
import type { CoinflowApi } from '@/server/providers/coinflow/api';
import { CoinflowHttpError } from '@/server/providers/coinflow/http';
import {
  ERROR_MESSAGES,
  errorCategory,
  parseWebhook,
  stageFromPaymentStatus,
  stageFromWebhook,
  type CoinflowPayment,
  type ErrorCategory,
  type PaymentStage,
} from '@/server/providers/coinflow/mapping';
import type { SendResult } from '@/server/treasury';
import { isCertainRejection } from '@/server/tx-rejection';
import {
  bindPaymentId,
  claimForward,
  deleteUnpaidPurchase,
  saveForwardHash,
  getPurchase,
  getPurchaseByPaymentId,
  insertPurchase,
  listUserPurchases as listStored,
  openUserPurchases,
  recordWebhookEvent,
  updatePurchase,
  usedLast24h,
  type Purchase,
  type PurchaseStatus,
} from './store';

/**
 * Add funds: USDC purchase by card via Coinflow (specs/001-add-funds/spec.md).
 *
 * Coinflow settles to the treasury (the sandbox account does not allow settling to the user's
 * wallet) and the app forwards exactly the purchased amount, only once, and only after
 * verifying with Coinflow and on chain that the USDC arrived.
 */

export const MIN_USDC = '5';
export const MAX_USDC_PER_DAY = '200';
/** 10 minutes after payment without a confirmed deposit, the purchase is shown as `delayed`. */
export const DELAY_AFTER_MS = 10 * 60 * 1000;
/**
 * If the forward does not show up on chain within this time, it is flagged for manual review. It is NOT re-sent:
 * "one RPC can't see it" is no proof it didn't go out (another node may have it and confirm it).
 */
const FORWARD_UNSEEN_AFTER_MS = 10 * 60 * 1000;
/** The payment link expires after 30 minutes (`expiresIn`). */
export const LINK_TTL_MS = 30 * 60 * 1000;
/**
 * A `created` purchase counts toward the cap while its link could be used, with a margin: a payment that
 * started at minute 29 may finish later, and `expiresIn` is not verified in the sandbox.
 */
export const LINK_COUNTS_MS = LINK_TTL_MS + 15 * 60 * 1000;
/** Unlinked purchases: looked up in Coinflow on every request at first, then every so often. */
const SEARCH_EVERY_MS = 5 * 60 * 1000;
/** If a reserved forward has no hash after this, the previous attempt did not broadcast. */
const UNHASHED_RELEASE_MS = 3 * 60 * 1000;
const MIN_CONFIRMATIONS = 2;

export type SessionUser = { id: string; email: string | null; walletAddress: Address };

export class PurchaseError extends Error {
  constructor(
    public code: 'invalid_amount' | 'limit' | 'not_found' | 'invalid_state' | 'payment_mismatch' | 'payment_found' | 'provider',
    message: string,
    public httpStatus: 400 | 404 | 409 | 502 = 400,
    /** `payment_found`: the purchase that already has a payment. */
    public purchase?: Purchase,
  ) {
    super(message);
  }
}

export type TransferCheck =
  | { state: 'confirmed'; amount: bigint; confirmations: number }
  | { state: 'pending' | 'not_found' | 'reverted' };

export type PurchaseDeps = {
  coinflow: CoinflowApi;
  chain: {
    treasuryAddress(): Address;
    /** USDC transferred to `to` within transaction `hash`, with its confirmations. */
    usdcTransferTo(hash: Hash, to: Address): Promise<TransferCheck>;
    sendUsdc(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
  };
  now: () => number;
};

// ============================================================================ amounts

/** Validates the amount (minimum 5, up to 2 decimals) and returns it in cents and in on-chain units. */
export function parseAmount(amountUsdc: string) {
  const s = amountUsdc.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new PurchaseError('invalid_amount', 'Enter an amount with up to 2 decimals');
  const amount = parseUnits(s, USDC_DECIMALS);
  if (amount < parseUnits(MIN_USDC, USDC_DECIMALS)) throw new PurchaseError('invalid_amount', `The minimum is ${MIN_USDC} USDC`);
  // Stopped before opening Coinflow: an amount Coinflow rejects must not reserve quota.
  const { maxPerPurchase } = config.purchases();
  if (amount > maxPerPurchase) throw new PurchaseError('invalid_amount', `The maximum per purchase is ${fmtUsdc(maxPerPurchase)} USDC`);
  // 1 cent = 10^4 USDC units (6 decimals).
  return { amount, cents: Number(amount / 10_000n) };
}

const fmtUsd = (cents: number) => (cents / 100).toFixed(2);
const fmtUsdc = (units: bigint) => {
  const cents = units / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
};

async function remainingToday(db: Parameters<typeof usedLast24h>[0], userId: string, now: number) {
  const max = parseUnits(MAX_USDC_PER_DAY, USDC_DECIMALS);
  const used = await usedLast24h(db, userId, now, LINK_COUNTS_MS);
  return used >= max ? 0n : max - used;
}

function assertWithinLimit(amount: bigint, remaining: bigint) {
  if (amount > remaining) {
    throw new PurchaseError(
      'limit',
      remaining === 0n ? `You reached the ${MAX_USDC_PER_DAY} USDC daily limit` : `You can add up to ${fmtUsdc(remaining)} USDC more today`,
    );
  }
}

/** Coinflow errors with their own message (specs/001-add-funds/spec.md, Errors). */
function providerError(e: CoinflowHttpError) {
  if (e.status === 429) return new PurchaseError('provider', 'Too many attempts. Please wait a few minutes.', 409);
  if (e.status === 423) return new PurchaseError('provider', 'Your account has been restricted.', 409);
  if (e.status === 451) return new PurchaseError('provider', 'Additional verification is required.', 409);
  return new PurchaseError('provider', 'The card processor is not responding. Try again in a moment.', 502);
}

async function totals(deps: PurchaseDeps, cents: number, wallet: string) {
  try {
    return await deps.coinflow.getTotals({ subtotalCents: cents, wallet });
  } catch (e) {
    if (e instanceof CoinflowHttpError) throw providerError(e);
    throw e;
  }
}

export async function quotePurchase(user: SessionUser, amountUsdc: string, deps: PurchaseDeps) {
  const { amount, cents } = parseAmount(amountUsdc);
  const remaining = await remainingToday(pool(), user.id, deps.now());
  assertWithinLimit(amount, remaining);
  const t = await totals(deps, cents, user.walletAddress);
  const fees = feesFrom(t);
  return {
    amountUsdc: fmtUsdc(amount),
    fees: publicFees(fees),
    totalUsd: fmtUsd(t.totalCents),
    remainingTodayUsdc: fmtUsdc(remaining),
    maxPerPurchaseUsdc: fmtUsdc(config.purchases().maxPerPurchase),
  };
}

function feesFrom(t: Awaited<ReturnType<CoinflowApi['getTotals']>>) {
  return {
    cardCents: t.cardCents,
    chargebackProtectionCents: t.chargebackProtectionCents,
    gasCents: t.gasCents,
    networkCents: t.networkCents,
    fxCents: t.fxCents,
    totalFeesCents: t.totalCents - t.subtotalCents,
  };
}

export function publicFees(f: Purchase['fees']) {
  return {
    card: fmtUsd(f.cardCents),
    chargebackProtection: fmtUsd(f.chargebackProtectionCents),
    gas: fmtUsd(f.gasCents),
    network: fmtUsd(f.networkCents),
    fx: fmtUsd(f.fxCents),
    total: fmtUsd(f.totalFeesCents),
  };
}

// ============================================================================ start

/**
 * Checkouts the browser opened and whose result it never saw (the connection dropped, the user went back). If one of
 * them has a payment, opening another would charge the card twice. The browser says which ones because the demo
 * account is shared: another visitor's open checkout must not stop this one.
 */
async function assertNothingPaid(user: SessionUser, ids: string[], deps: PurchaseDeps) {
  const mine = (await Promise.all(ids.map((id) => getPurchase(id)))).filter((p): p is Purchase => p?.userId === user.id);
  const found = (p?: Purchase) =>
    new PurchaseError(
      'payment_found',
      p
        ? "An earlier checkout already has a payment. We didn't open another one."
        : "We found a payment on an earlier checkout and are still checking it. Please don't pay again.",
      409,
      p,
    );

  for (const known of mine.filter((p) => p.status !== 'failed' && (p.status !== 'created' || p.coinflowPaymentId))) {
    const p = await advancePurchase(known.id, deps);
    if (p.status !== 'failed') throw found(p);
  }
  if (mine.length === 0) return;

  // Asked directly, not through `advancePurchase`: that one hides a failed request, and here "couldn't ask" must stop.
  let payments: CoinflowPayment[];
  try {
    const oldest = Math.min(...mine.map((p) => p.createdAt));
    payments = await deps.coinflow.listRecentPayments(deps.now() - oldest + 60_000);
  } catch (e) {
    if (e instanceof CoinflowHttpError) throw providerError(e);
    throw e;
  }
  // Failed purchases too: if a declined card was followed by a good one, the purchase says failed but there is a charge.
  // The declined payment itself doesn't count while the list shows its previous status, unless it was charged after all.
  const isCharge = (p: Purchase, x: CoinflowPayment) => {
    const stage = stageFromPaymentStatus(x.status);
    if (x.purchaseId !== p.id || stage === 'failed') return false;
    return stage === 'paid' || p.status !== 'failed' || x.paymentId !== p.coinflowPaymentId;
  };
  const paid = mine.find((p) => payments.some((x) => isCharge(p, x)));
  if (!paid) return;
  const p = await advancePurchase(paid.id, deps);
  // Shown as failed it would say "you were not charged", so it goes without the purchase.
  throw found(p.status === 'failed' ? undefined : p);
}

/**
 * Creates the purchase and the payment link. The destination wallet is always the user's Privy wallet
 * (`user.walletAddress`, read on the server): there is no way to pass it from the browser.
 */
export async function startPurchase(user: SessionUser, amountUsdc: string, deps: PurchaseDeps, unfinished: string[] = []) {
  const { amount, cents } = parseAmount(amountUsdc);
  await assertNothingPaid(user, unfinished, deps);
  // Pre-check (without a lock) so we don't ask Coinflow about an amount that won't fit.
  assertWithinLimit(amount, await remainingToday(pool(), user.id, deps.now()));
  const t = await totals(deps, cents, user.walletAddress);
  if (t.subtotalCents !== cents) throw new PurchaseError('provider', 'The card processor returned an unexpected amount', 502);

  const now = deps.now();
  const purchase: Purchase = {
    id: randomUUID(),
    userId: user.id,
    email: user.email,
    walletAddress: user.walletAddress,
    amount,
    totalCents: t.totalCents,
    fees: feesFrom(t),
    status: 'created',
    coinflowPaymentId: null,
    settleTxHash: null,
    forwardStatus: 'none',
    forwardTxHash: null,
    forwardStartedAt: null,
    forwardAttempts: 0,
    failureCategory: null,
    failureMessage: null,
    notice: null,
    paidAt: null,
    depositedAt: null,
    coinflowCheckedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  // The cap is checked and the purchase saved under a per-user lock.
  await withTransaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`purchase-limit:${user.id}`]);
    assertWithinLimit(amount, await remainingToday(tx, user.id, now));
    await insertPurchase(tx, purchase);
  });

  let checkoutUrl: string;
  try {
    checkoutUrl = await deps.coinflow.createCheckoutLink({
      purchaseId: purchase.id,
      userId: user.id,
      email: user.email,
      wallet: user.walletAddress,
      subtotalCents: cents,
    });
  } catch (e) {
    // Without a link no payment is possible: the purchase is deleted so it does not take up allowance.
    await deleteUnpaidPurchase(purchase.id).catch(() => undefined);
    if (e instanceof CoinflowHttpError) throw providerError(e);
    throw e;
  }
  await logEvent('purchases', { event: 'created', purchaseId: purchase.id, cents });
  return { purchase, checkoutUrl };
}

// ============================================================================ reported payment

/**
 * The browser reports the `paymentId` returned by Coinflow's screen. It is not trusted:
 * the payment is looked up in Coinflow and must belong to this purchase and be for this amount.
 */
export async function bindPayment(user: SessionUser, id: string, paymentId: string, deps: PurchaseDeps) {
  const p = await getUserPurchase(user, id, deps, { advance: false });
  if (p.coinflowPaymentId === paymentId) return advancePurchase(id, deps);
  if (p.coinflowPaymentId) throw new PurchaseError('payment_mismatch', 'This purchase already has a payment', 409);

  const payment = await deps.coinflow.getPayment(paymentId);
  if (!payment || !paymentMatches(p, payment)) {
    throw new PurchaseError('payment_mismatch', 'The payment does not belong to this purchase', 409);
  }
  if (!(await bindPaymentId(id, paymentId, deps.now()))) {
    throw new PurchaseError('payment_mismatch', 'The payment does not belong to this purchase', 409);
  }
  return advancePurchase(id, deps);
}

function paymentMatches(p: Purchase, payment: CoinflowPayment) {
  return payment.purchaseId === p.id && payment.subtotalCents === Number(p.amount / 10_000n);
}

// ============================================================================ webhook

/** Compares the header key with the configured one, in constant time. */
export function webhookAuthorized(header: string | null, key: string | null): boolean {
  if (!key || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WebhookResult = 'processed' | 'duplicate' | 'ignored' | 'invalid';

/** Processes an already authenticated webhook. Duplicates (same payment and event) are ignored. */
export async function applyWebhook(body: unknown, deps: PurchaseDeps): Promise<WebhookResult> {
  const event = parseWebhook(body);
  if (!event) return 'invalid';

  const isNew = await recordWebhookEvent({
    dedupeKey: `${event.paymentId}:${event.eventType}`,
    eventType: event.eventType,
    paymentId: event.paymentId,
    purchaseId: event.purchaseId,
  });
  if (!isNew) return 'duplicate';

  let p = (await getPurchaseByPaymentId(event.paymentId)) ?? (event.purchaseId ? await getPurchase(event.purchaseId) : null);
  if (!p) {
    await logEvent('coinflow-webhook', { result: 'unknown_purchase', eventType: event.eventType, paymentId: event.paymentId });
    return 'ignored';
  }
  if (!p.coinflowPaymentId) {
    // The webhook carries the purchase id in `webhookInfo`; the amount must match.
    // If the webhook has no amount and it is a charge, the payment is verified in Coinflow. A decline or a
    // review moves no money; even so, nothing is forwarded without seeing the exact amount on chain.
    const amountOk =
      event.subtotalCents !== null
        ? event.subtotalCents === Number(p.amount / 10_000n)
        : stageFromWebhook(event.eventType) !== 'paid' ||
          (await deps.coinflow.getPayment(event.paymentId).then((pay) => !!pay && paymentMatches(p!, pay)));
    if (!amountOk) {
      await logEvent('coinflow-webhook', { result: 'amount_mismatch', purchaseId: p.id, paymentId: event.paymentId });
      return 'ignored';
    }
    await bindPaymentId(p.id, event.paymentId, deps.now());
    p = (await getPurchase(p.id))!;
  }
  if (p.coinflowPaymentId !== event.paymentId) return 'ignored';

  const stage = stageFromWebhook(event.eventType);
  await withPurchaseLock(p.id, async () => {
    const fresh = (await getPurchase(p!.id))!;
    await applyStage(fresh, stage, deps, {
      signature: event.signature,
      category: stage === 'failed' ? errorCategory(event.declineCode, event.declineDescription) : undefined,
    });
  });
  await logEvent('coinflow-webhook', { result: 'processed', eventType: event.eventType, purchaseId: p.id });
  await advancePurchase(p.id, deps);
  return 'processed';
}

// ============================================================================ progress

const TERMINAL: PurchaseStatus[] = ['deposited', 'failed', 'refunded', 'charged_back'];
const BEFORE_PAID: PurchaseStatus[] = ['created', 'processing', 'in_review'];

function withPurchaseLock<T>(id: string, fn: () => Promise<T>) {
  return withAdvisoryLock(`purchase:${id}`, fn);
}

/** Applies what Coinflow reported (via webhook or query). Respects the order of statuses. */
async function applyStage(
  p: Purchase,
  stage: PaymentStage,
  deps: PurchaseDeps,
  extra: { signature?: string | null; category?: ErrorCategory },
) {
  const now = deps.now();
  switch (stage) {
    case 'processing':
      // "Authorized" does not overwrite "in review": Coinflow also reports AUTHORIZED while reviewing.
      if (p.status === 'created') await updatePurchase(p.id, { status: 'processing' }, now);
      return;
    case 'in_review':
      if (p.status === 'created' || p.status === 'processing') await updatePurchase(p.id, { status: 'in_review' }, now);
      return;
    case 'paid':
      if (BEFORE_PAID.includes(p.status)) await updatePurchase(p.id, { status: 'paid', paidAt: now }, now);
      // Only saved if it is a transaction hash: in the webhook, `signature` may be an internal
      // Coinflow id (e.g. a UUID). The real hash comes from the payments API.
      if (isTxHash(extra.signature) && !isTxHash(p.settleTxHash) && !TERMINAL.includes(p.status)) await saveSettleHash(p.id, extra.signature, now);
      return;
    case 'failed':
      if (BEFORE_PAID.includes(p.status)) {
        const category = extra.category ?? 'card_declined';
        await updatePurchase(p.id, { status: 'failed', failureCategory: category, failureMessage: ERROR_MESSAGES[category] }, now);
      }
      return;
    case 'refunded':
    case 'charged_back':
      // Logged and shown; the user's balance is not touched (specs/001-add-funds/spec.md).
      if (p.status !== stage && p.status !== 'failed') await updatePurchase(p.id, { status: stage }, now);
      return;
    default:
      return;
  }
}

/** Is it an EVM transaction hash (0x + 64 hex)? */
function isTxHash(v: string | null | undefined): v is string {
  return typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);
}

/** Saves the settlement hash. The unique index prevents two purchases from using the same one. */
async function saveSettleHash(id: string, hash: string, now: number) {
  try {
    await updatePurchase(id, { settleTxHash: hash }, now);
  } catch (e) {
    if ((e as { code?: string }).code !== '23505') throw e;
    await updatePurchase(id, { notice: 'Mismatch: this settlement was already used by another purchase' }, now);
  }
}

/**
 * Moves the purchase as far as possible: queries Coinflow if needed (recovers lost
 * webhooks), validates the deposit in the treasury, forwards only once and confirms the forward.
 * Never throws on Coinflow or network failures: it retries on the next request.
 */
export async function advancePurchase(id: string, deps: PurchaseDeps): Promise<Purchase> {
  // If another request is already advancing this purchase, don't wait: return the current state.
  // That way frequent UI polling doesn't pile up holding pool connections.
  const result = await withAdvisoryTryLock(`purchase:${id}`, () => advanceLocked(id, deps));
  if (result !== null) return result;
  const p = await getPurchase(id);
  if (!p) throw new PurchaseError('not_found', 'Purchase not found', 404);
  return p;
}

async function advanceLocked(id: string, deps: PurchaseDeps): Promise<Purchase> {
  let p = await getPurchase(id);
  if (!p) throw new PurchaseError('not_found', 'Purchase not found', 404);
  if (TERMINAL.includes(p.status)) return trackTerminalForward(p, deps);

  try {
    p = await syncWithCoinflow(p, deps);
    if (TERMINAL.includes(p.status)) return p;
    p = await settleAndForward(p, deps);
  } catch (e) {
    await logEvent('purchases', { event: 'advance_error', purchaseId: id, error: e instanceof Error ? e.message : String(e) });
    p = (await getPurchase(id))!;
  }
  return markDelayed(p, deps);
}

/** Refund or chargeback with a forward already on its way: we still record whether it confirmed. */
async function trackTerminalForward(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  if (p.forwardStatus !== 'pending' || !p.forwardTxHash || p.status === 'deposited') return p;
  try {
    const status = await deps.chain.txStatus(p.forwardTxHash as Hash);
    if (status === 'confirmed') return updatePurchase(p.id, { forwardStatus: 'confirmed' }, deps.now());
    if (status === 'reverted') return updatePurchase(p.id, { forwardStatus: 'failed' }, deps.now());
  } catch {
    // retried on the next request
  }
  return p;
}

async function syncWithCoinflow(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  // We already know everything we need from Coinflow.
  if (isTxHash(p.settleTxHash) && !BEFORE_PAID.includes(p.status)) return p;
  // A stored value that is not a hash (earlier versions took it from the webhook) is discarded.
  if (p.settleTxHash && !isTxHash(p.settleTxHash)) p = await updatePurchase(p.id, { settleTxHash: null }, deps.now());

  let payment: CoinflowPayment | null = null;
  if (p.coinflowPaymentId) {
    payment = await deps.coinflow.getPayment(p.coinflowPaymentId);
  } else if (p.status === 'created' && shouldSearch(p, deps.now())) {
    // No webhook and no notice from the browser: search recent payments by purchase id.
    // While the link can be used, on every request; after that, every 5 minutes up to 24 h.
    await updatePurchase(p.id, { coinflowCheckedAt: deps.now() }, deps.now());
    const recent = await deps.coinflow.listRecentPayments(26 * 60 * 60 * 1000);
    const matches = recent.filter((x) => paymentMatches(p, x));
    // A declined attempt must not hide a later one that went through.
    payment = matches.find((x) => stageFromPaymentStatus(x.status) !== 'failed') ?? matches[0] ?? null;
    if (payment && !(await bindPaymentId(p.id, payment.paymentId, deps.now()))) payment = null;
  }
  if (!payment) return (await getPurchase(p.id))!;

  await applyStage((await getPurchase(p.id))!, stageFromPaymentStatus(payment.status), deps, { signature: payment.signature });
  return (await getPurchase(p.id))!;
}

function shouldSearch(p: Purchase, now: number) {
  const age = now - p.createdAt;
  if (age > 24 * 60 * 60 * 1000) return false;
  if (age < LINK_COUNTS_MS) return true;
  return !p.coinflowCheckedAt || now - p.coinflowCheckedAt >= SEARCH_EVERY_MS;
}

async function settleAndForward(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  const now = deps.now();
  const treasury = deps.chain.treasuryAddress();

  // 1) Forward in progress: confirm against the chain.
  if (p.forwardStatus === 'pending' && p.forwardTxHash) {
    const status = await deps.chain.txStatus(p.forwardTxHash as Hash);
    if (status === 'confirmed') {
      await logEvent('purchases', { event: 'deposited', purchaseId: p.id });
      return updatePurchase(p.id, { status: 'deposited', forwardStatus: 'confirmed', depositedAt: now, notice: null }, now);
    }
    if (status === 'reverted') {
      return updatePurchase(p.id, { forwardStatus: 'failed', notice: 'The transfer to your wallet failed on the network. Retrying.' }, now);
    }
    if (status === 'not_found' && p.forwardStartedAt && now - p.forwardStartedAt > FORWARD_UNSEEN_AFTER_MS && !p.notice?.startsWith('Review')) {
      await logEvent('purchases', { event: 'forward_unseen', purchaseId: p.id, hash: p.forwardTxHash });
      return updatePurchase(p.id, { status: 'delayed', notice: 'Review: the transfer to your wallet is not visible on the network yet.' }, now);
    }
    return p;
  }
  // Reserved but without a hash: the hash is saved BEFORE broadcasting and only if the attempt is still
  // the reserved one (`saveForwardHash`). After a while, the previous attempt ended without broadcasting
  // (it crashed or failed to save); if it were still alive, once released it can no longer save its hash
  // and therefore won't broadcast. It is safe to retry.
  if (p.forwardStatus === 'pending' && !p.forwardTxHash) {
    if (!p.forwardStartedAt || now - p.forwardStartedAt < UNHASHED_RELEASE_MS) return p;
    return updatePurchase(p.id, { forwardStatus: 'failed', notice: 'The transfer to your wallet did not start. Retrying.' }, now);
  }
  if (p.forwardStatus === 'pending' || p.forwardStatus === 'confirmed') return p;

  // 2) Paid: did this purchase's USDC reach the treasury?
  if (!['paid', 'forwarding', 'delayed'].includes(p.status) || !isTxHash(p.settleTxHash) || !p.paidAt) return p;
  if (isHeld(p)) return p; // difference recorded: never forwarded
  const check = await deps.chain.usdcTransferTo(p.settleTxHash as Hash, treasury);
  if (check.state !== 'confirmed' || check.confirmations < MIN_CONFIRMATIONS) return p;
  if (check.amount !== p.amount) {
    await logEvent('purchases', { event: 'settlement_mismatch', purchaseId: p.id, expected: p.amount.toString(), received: check.amount.toString() });
    return updatePurchase(p.id, { status: 'delayed', notice: `Mismatch: the treasury received ${fmtUsdc(check.amount)} USDC instead of ${fmtUsdc(p.amount)}` }, now);
  }

  // 3) Forward: reserved with a conditional statement (only one per purchase) and sent.
  const claimed = await claimForward(p.id, now);
  if (!claimed) return (await getPurchase(p.id))!;
  const result = await deps.chain.sendUsdc(claimed.walletAddress as Address, claimed.amount, async (hash) => {
    // If this attempt is no longer the reserved one, throw: `sendTreasuryTx` does not broadcast.
    if (!(await saveForwardHash(p.id, claimed.forwardAttempts, hash, deps.now()))) {
      throw new Error('Forward attempt superseded; not broadcasting');
    }
  });
  await logEvent('purchases', { event: 'forward', purchaseId: p.id, state: result.state, hash: result.hash, error: 'error' in result ? result.error : undefined });
  if (result.state === 'rejected' && (!result.hash || isCertainRejection(result.error))) {
    // Certain nothing went out: safe to retry.
    return updatePurchase(p.id, { forwardStatus: 'failed', notice: 'The transfer to your wallet could not be sent yet. Retrying.' }, deps.now());
  }
  // Broadcast, or not certain it did not go out: stays `pending` with its hash and the chain decides.
  return (await getPurchase(p.id))!;
}

/** What arrived doesn't match the purchase: it's never forwarded until a person reviews it. */
export const isHeld = (p: Purchase) => !!p.notice?.startsWith('Mismatch');

async function markDelayed(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  const now = deps.now();
  if ((p.status === 'paid' || p.status === 'forwarding') && p.paidAt && now - p.paidAt > DELAY_AFTER_MS) {
    return updatePurchase(p.id, { status: 'delayed' }, now);
  }
  return p;
}

// ============================================================================ reads

export async function getUserPurchase(user: SessionUser, id: string, deps: PurchaseDeps, opts = { advance: true }) {
  const p = await getPurchase(id);
  if (!p || p.userId !== user.id) throw new PurchaseError('not_found', 'Purchase not found', 404);
  return opts.advance ? advancePurchase(id, deps) : p;
}

/** The user's purchases (excluding `created`). Open ones are reconciled first. */
export async function listUserPurchases(user: SessionUser, deps: PurchaseDeps, limit = 20) {
  for (const p of await openUserPurchases(user.id, deps.now())) {
    await advancePurchase(p.id, deps).catch(() => undefined);
  }
  return listStored(user.id, limit);
}

export { fmtUsd, fmtUsdc };
