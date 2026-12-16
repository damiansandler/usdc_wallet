import 'server-only';
import { randomUUID } from 'node:crypto';
import { formatUnits, type Hash, type Hex } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { DAY_MS, withAdvisoryLock, withAdvisoryTryLock, withTransaction } from '@/server/db';
import { logEvent } from '@/server/logs';
import { toScaled } from '@/server/amounts';
import { isCertainRejection } from '@/server/tx-rejection';
import { isValidAuthorizationSignature, newAuthorization, typedDataFor, MIN_VALIDITY_MS, DROP_MARGIN_MS } from '@/server/eip3009';
import { accessToken, CardError, guard, UNAVAILABLE, type CardDeps, type CardUser } from './session';
import {
  countPaymentsSince,
  expireStaleCreated,
  findPaymentByKey,
  getAccount,
  getPayment,
  insertPayment,
  listPayments,
  openPayments,
  transitionPayment,
  type CardAccount,
  type CardPayment,
} from './store';
import { CardProviderError } from './types';

/**
 * Mirror of the card balance and test payments (specs/004-virtual-card-immersve, ADR 0013).
 * Testnet only (`CARD_MIRROR_ENABLED`): the card balance at Immersve is kept equal to the wallet's USDC,
 * and a test payment collects the user's USDC into the treasury with an EIP-3009 signature
 * that is broadcast ONLY if Immersve approves the payment.
 *
 * Every change for a user runs under the `card:<user>` lock: the mirror, payments and refunds
 * never overwrite each other, even with several instances.
 */

const MIN_AMOUNT = 10_000n; // 0.01 USDC
const MAX_AMOUNT = 100_000_000n; // 100 USDC
const MERCHANT_MAX = 40;
/** Per user in 24 h. Paying and refunding gives the USDC back, so only a count protects the treasury's gas (ADR 0008). */
export const MAX_PAYMENTS_PER_DAY = 50;
// A refund whose transaction does not show up on chain after this time is reported for review.
const STUCK_REFUND_MS = 30 * 60 * 1000;

const lockKey = (userId: string) => `card:${userId}`;
const fmt = (units: bigint) => formatUnits(units, USDC_DECIMALS);

// --------------------------------------------------------------------------- mirror

/**
 * Updates in-progress payments and leaves the card balance equal to the wallet's. Never throws:
 * if it could not (provider down, another process working), it is left for the next read.
 */
export async function refreshMirror(user: CardUser, deps: CardDeps): Promise<'off' | 'synced' | 'pending'> {
  if (!deps.mirrorEnabled()) return 'off';
  try {
    const result = await withAdvisoryTryLock(lockKey(user.id), async () => {
      const session = await accessToken(user, deps);
      if (!session?.account.cardId) return 'pending' as const;
      await reconcileLocked(user, deps);
      await syncLocked(user, session.account, session.token, deps);
      return 'synced' as const;
    });
    return result ?? 'pending';
  } catch (e) {
    await logEvent('cards', { event: 'mirror_sync_failed', user: user.id, error: e instanceof Error ? e.message : String(e) });
    return 'pending';
  }
}

/** Wallet USDC that can still be spent: on-chain balance minus approved payments not yet collected. */
export async function spendableUnits(user: CardUser, deps: CardDeps): Promise<bigint> {
  const onChain = await deps.chain.usdcBalanceOf(user.walletAddress);
  const { owed } = inFlight(await openPayments(user.id));
  return onChain > owed ? onChain - owed : 0n;
}

function inFlight(open: CardPayment[]) {
  // owed: approved by Immersve, whose USDC is still in the wallet (or on its way to the treasury).
  const owed = open.filter((p) => p.status === 'approved' || p.status === 'collecting').reduce((s, p) => s + p.amount, 0n);
  // incoming: refunds Immersve already credited whose USDC has not reached the wallet yet.
  const incoming = open.filter((p) => p.refundStatus === 'refunding').reduce((s, p) => s + p.amount, 0n);
  return { owed, incoming };
}

/** Requires the user's lock. */
async function syncLocked(user: CardUser, account: CardAccount, token: string, deps: CardDeps) {
  if (!account.fundingSourceId) return;
  const onChain = await deps.chain.usdcBalanceOf(user.walletAddress);
  const { owed, incoming } = inFlight(await openPayments(user.id));
  let target = onChain - owed + incoming;
  if (target < 0n) target = 0n;
  const current = await deps.provider.fundingBalance(token, account.providerAccountId, account.fundingSourceId);
  if (target > current) await deps.provider.deposit(token, account.fundingSourceId, target - current);
  else if (target < current) await deps.provider.withdraw(token, account.fundingSourceId, current - target);
}

// --------------------------------------------------------------------------- start

export async function startPayment(user: CardUser, input: { merchant: string; amountUsdc: string; idempotencyKey: string }, deps: CardDeps) {
  if (!deps.mirrorEnabled()) throw new CardError('not_available', 'Test payments are only available on testnet', 404);
  const merchant = String(input.merchant ?? '').trim().replace(/\s+/g, ' ');
  if (!merchant || merchant.length > MERCHANT_MAX) throw new CardError('invalid_request', `Enter a store name (up to ${MERCHANT_MAX} characters)`);
  const amount = parseAmount(input.amountUsdc);
  const key = String(input.idempotencyKey ?? '').trim();
  if (!key || key.length > 100) throw new CardError('invalid_request', 'idempotencyKey is required');

  const previous = await withTransaction((tx) => findPaymentByKey(tx, user.id, key));
  if (previous) return { payment: sameRequest(previous, amount, merchant), typedData: typedDataFor(previous.authorization) };

  const account = await getAccount(user.id);
  if (!account?.cardId) throw new CardError('no_card', "You don't have a card yet", 409);

  let spendable: bigint;
  try {
    // A previous payment already collected on chain but still `collecting` in the database would be subtracted twice.
    await withAdvisoryTryLock(lockKey(user.id), () => reconcileLocked(user, deps));
    spendable = await spendableUnits(user, deps);
  } catch {
    throw new CardError('card_unavailable', 'Could not check your balance. Try again.', 503);
  }
  if (amount > spendable) throw new CardError('insufficient_balance', `Not enough USDC: available to spend ${fmt(spendable)}`, 422, { availableUsdc: fmt(spendable) });

  const payment = await withTransaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`card-start:${user.id}`]);
    const existing = await findPaymentByKey(tx, user.id, key);
    if (existing) return sameRequest(existing, amount, merchant);
    const now = deps.now();
    if ((await countPaymentsSince(tx, user.id, now - DAY_MS)) >= MAX_PAYMENTS_PER_DAY) {
      throw new CardError('daily_limit', `You can make up to ${MAX_PAYMENTS_PER_DAY} test payments in 24 hours. Try again later.`, 429);
    }
    // A previous unsigned payment is replaced (it moved nothing); a signed or approved one keeps blocking.
    await expireStaleCreated(tx, user.id, now, { all: true });
    const authorization = newAuthorization({ from: user.walletAddress, to: deps.chain.treasuryAddress(), valueUnits: amount, ttlSeconds: deps.authorizationTtlSeconds, nowMs: now });
    const p: CardPayment = {
      id: randomUUID(),
      userId: user.id,
      wallet: user.walletAddress,
      merchant,
      amount,
      status: 'created',
      idempotencyKey: key,
      authorization,
      expiresAt: Number(authorization.validBefore) * 1000,
      signature: null,
      declineReason: null,
      providerReference: null,
      txHash: null,
      refundStatus: null,
      refundTxHash: null,
      refundedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await tx.query('SAVEPOINT insert_payment');
      await insertPayment(tx, p);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        await tx.query('ROLLBACK TO SAVEPOINT insert_payment');
        throw new CardError('payment_in_progress', 'You have a test payment in progress. Finish it or wait a few minutes.', 409);
      }
      throw e;
    }
    return p;
  });
  return { payment, typedData: typedDataFor(payment.authorization) };
}

// --------------------------------------------------------------------------- signature and charge

/**
 * Receives the signature, asks Immersve to approve the payment and, only if it approves, the treasury broadcasts
 * the USDC transfer. Repeating the request never collects or broadcasts twice.
 */
export async function submitPayment(user: CardUser, id: string, signature: Hex, deps: CardDeps): Promise<CardPayment> {
  await ownPayment(user, id); // before the lock: a made-up id is rejected without waiting
  return withAdvisoryLock(lockKey(user.id), async () => {
    // Previous payments are brought up to date before computing the balance (a confirmed collection is not subtracted twice).
    await reconcileLocked(user, deps);
    const p = await ownPayment(user, id);
    if (p.status !== 'created') return advanceLocked(p, deps);

    if (p.expiresAt - MIN_VALIDITY_MS <= deps.now()) {
      await transitionPayment(p.id, { status: 'created' }, { status: 'expired' }, deps.now());
      throw new CardError('authorization_expired', 'The payment expired. Start a new one.', 410);
    }
    if (!(await isValidAuthorizationSignature(p.authorization, signature))) {
      throw new CardError('invalid_signature', 'The signature does not match your wallet');
    }
    if (!(await deps.chain.treasuryHasGas().catch(() => false))) {
      throw new CardError('treasury_unavailable', 'Card test payments are temporarily unavailable.', 503);
    }
    const session = await guard(() => accessToken(user, deps));
    if (!session?.account.cardId) throw new CardError('login_required', 'Sign in to the card service again', 409);
    const { token, account } = session;

    const decline = async (reason: string, from: 'created' | 'signed') =>
      (await transitionPayment(p.id, { status: from }, { status: 'declined', declineReason: reason }, deps.now())) ?? (await getPayment(p.id))!;
    if (account.frozen) return decline('Card frozen', 'created');
    let spendable: bigint;
    try {
      spendable = await spendableUnits(user, deps);
    } catch {
      throw new CardError('card_unavailable', 'Could not check your balance. Try again.', 503);
    }
    if (spendable < p.amount) return decline('Not enough USDC', 'created');

    // The card must have exactly the wallet's balance before requesting the payment.
    await guard(() => syncLocked(user, account, token, deps));
    // Reading the card moves no balance: if it fails, the payment stays `created` and can be retried.
    const card = await guard(() => deps.provider.readFullCard(token, account.cardId!));

    // From here on Immersve's outcome may be uncertain: the payment moves to `signed` first.
    const signed = await transitionPayment(p.id, { status: 'created' }, { status: 'signed', signature }, deps.now());
    if (!signed) return (await getPayment(p.id))!;

    let result: Awaited<ReturnType<CardDeps['provider']['charge']>>;
    try {
      result = await deps.provider.charge(token, 'purchase', p.amount, card);
    } catch (e) {
      if (e instanceof CardProviderError) {
        // No clear answer from Immersve: not retried blindly (it could charge twice). The payment
        // stays `signed` and expires without the USDC moving; the mirror corrects the card.
        await logEvent('cards', { event: 'charge_unknown', payment: p.id, status: e.status, code: e.code, uncertain: e.uncertain });
        throw new CardError('card_unavailable', UNAVAILABLE, 503);
      }
      throw e;
    }
    if (!result.approved) return decline(result.reason, 'signed');

    const approved = await transitionPayment(p.id, { status: 'signed' }, { status: 'approved', providerReference: result.reference }, deps.now());
    return broadcastLocked(approved ?? (await getPayment(p.id))!, deps);
  });
}

/** Broadcasts the authorization of an approved payment (hash stored first). Requires the user's lock. */
async function broadcastLocked(p: CardPayment, deps: CardDeps): Promise<CardPayment> {
  if (p.status !== 'approved' || !p.signature) return p;
  try {
    await deps.chain.submitAuthorization(p.authorization, p.signature as Hex, async (hash) => {
      const saved = await transitionPayment(p.id, { status: 'approved' }, { status: 'collecting', txHash: hash }, deps.now());
      if (!saved) throw new Error(`Card payment ${p.id} is no longer approved`);
    });
  } catch (e) {
    await logEvent('cards', { event: 'collect_broadcast_failed', payment: p.id, error: e instanceof Error ? e.message : String(e) });
  }
  const after = (await getPayment(p.id))!;
  // It did not go out (no hash): stays approved and is retried once per read; on expiry it becomes not_collected.
  if (after.status === 'approved') {
    await logEvent('cards', { event: 'collect_not_broadcast', payment: p.id });
    return after;
  }
  // Broadcast or in doubt: decided against the chain, never because of a delay.
  return advanceLocked(after, deps);
}

// --------------------------------------------------------------------------- refunds

/** Refunds a collected payment: Immersve credits the card and the treasury returns the USDC (once only). */
export async function refundPayment(user: CardUser, id: string, deps: CardDeps): Promise<CardPayment> {
  if (!deps.mirrorEnabled()) throw new CardError('not_available', 'Test payments are only available on testnet', 404);
  await ownPayment(user, id);
  return withAdvisoryLock(lockKey(user.id), async () => {
    const p = await ownPayment(user, id);
    if (p.refundStatus) return advanceLocked(p, deps);
    if (p.status !== 'collected') throw new CardError('not_refundable', 'Only approved and collected payments can be refunded', 409);
    if (!(await deps.chain.treasuryHasGas().catch(() => false))) {
      throw new CardError('treasury_unavailable', 'Card test payments are temporarily unavailable.', 503);
    }
    const session = await guard(() => accessToken(user, deps));
    if (!session?.account.cardId) throw new CardError('login_required', 'Sign in to the card service again', 409);
    const { token, account } = session;

    // Reading the card moves no balance: if it fails, the refund did not start and can be retried.
    const card = await guard(() => deps.provider.readFullCard(token, account.cardId!));
    const requested = await transitionPayment(p.id, { status: 'collected', refundStatus: null }, { refundStatus: 'refund_requested' }, deps.now());
    if (!requested) return (await getPayment(p.id))!;
    let result: Awaited<ReturnType<CardDeps['provider']['charge']>>;
    try {
      result = await deps.provider.charge(token, 'refund', p.amount, card);
    } catch (e) {
      if (e instanceof CardProviderError) {
        if (!e.uncertain) {
          // Certain it did not arrive: safe to try again.
          await transitionPayment(p.id, { refundStatus: 'refund_requested' }, { refundStatus: null }, deps.now());
        } else {
          await logEvent('cards', { event: 'refund_unknown', payment: p.id, status: e.status, code: e.code });
        }
        throw new CardError('card_unavailable', UNAVAILABLE, 503);
      }
      throw e;
    }
    if (!result.approved) {
      await transitionPayment(p.id, { refundStatus: 'refund_requested' }, { refundStatus: null }, deps.now());
      throw new CardError('refund_declined', `The refund was declined: ${result.reason}`, 422);
    }
    const refunding = await transitionPayment(p.id, { refundStatus: 'refund_requested' }, { refundStatus: 'refunding' }, deps.now());
    return advanceLocked(refunding ?? (await getPayment(p.id))!, deps);
  });
}

// --------------------------------------------------------------------------- progress

/** Updates the user's in-progress payments. Requires the user's lock. */
async function reconcileLocked(user: CardUser, deps: CardDeps) {
  for (const p of await openPayments(user.id)) await advanceLocked(p, deps).catch(() => p);
}

/** Advances a payment against the chain. Idempotent; never marks it failed because of a delay. Requires the lock. */
async function advanceLocked(p: CardPayment, deps: CardDeps): Promise<CardPayment> {
  const now = deps.now();
  let current = p;
  const reread = async () => (await getPayment(p.id))!;

  if (current.status === 'created' && current.expiresAt <= now) {
    current = (await transitionPayment(p.id, { status: 'created' }, { status: 'expired' }, now)) ?? (await reread());
  }
  if (current.status === 'signed' && now > current.expiresAt + DROP_MARGIN_MS) {
    // Immersve never answered and the authorization can no longer be broadcast: no USDC moved.
    current = (await transitionPayment(p.id, { status: 'signed' }, { status: 'expired', declineReason: 'The card service did not answer' }, now)) ?? (await reread());
  }
  if (current.status === 'approved') {
    if (current.expiresAt - MIN_VALIDITY_MS > now) return broadcastLocked(current, deps);
    // Approved but never broadcast and already expired: the USDC cannot be collected.
    if (now > current.expiresAt + DROP_MARGIN_MS) {
      current = (await transitionPayment(p.id, { status: 'approved' }, { status: 'not_collected' }, now)) ?? (await reread());
    }
  }
  if (current.status === 'collecting' && current.txHash) {
    let state: Awaited<ReturnType<CardDeps['chain']['txStatus']>> | null = null;
    try {
      state = await deps.chain.txStatus(current.txHash as Hash);
    } catch {
      state = null; // RPC down: retried on the next read
    }
    let next: CardPayment | null = null;
    if (state === 'confirmed') next = await transitionPayment(p.id, { status: 'collecting' }, { status: 'collected' }, now);
    else if (state === 'reverted') next = await transitionPayment(p.id, { status: 'collecting' }, { status: 'not_collected' }, now);
    else if (state === 'not_found' && now > current.expiresAt + DROP_MARGIN_MS) {
      const used = await deps.chain.authorizationUsed(current.authorization.from, current.authorization.nonce).catch(() => null);
      if (used !== null) next = await transitionPayment(p.id, { status: 'collecting' }, { status: used ? 'collected' : 'not_collected' }, now);
    }
    if (next) current = next;
  }
  if (current.refundStatus === 'refunding') current = await advanceRefund(current, deps);
  return current;
}

async function advanceRefund(p: CardPayment, deps: CardDeps): Promise<CardPayment> {
  const now = deps.now();
  if (!p.refundTxHash) {
    if (!(await deps.chain.treasuryHasGas().catch(() => false))) return p; // retried on the next read
    const result = await deps.chain.sendUsdc(p.wallet as `0x${string}`, p.amount, async (hash) => {
      const saved = await transitionPayment(p.id, { refundStatus: 'refunding', refundTxHashNull: true }, { refundTxHash: hash }, now);
      if (!saved) throw new Error(`Refund of ${p.id} already has a transfer`);
    }).catch((e: unknown) => ({ state: 'rejected' as const, hash: null, error: e instanceof Error ? e.message : String(e) }));
    if (result.state === 'rejected' && !result.hash) return (await getPayment(p.id))!;
    if (result.state === 'rejected' && result.hash && isCertainRejection(result.error)) {
      // The node rejected it on validation: it never entered the network. It is released so it can be sent again.
      await logEvent('cards', { event: 'refund_rejected', payment: p.id, error: result.error });
      return (await transitionPayment(p.id, { refundStatus: 'refunding' }, { refundTxHash: null }, now)) ?? (await getPayment(p.id))!;
    }
    p = (await getPayment(p.id))!;
  }
  if (!p.refundTxHash) return p;
  let state: Awaited<ReturnType<CardDeps['chain']['txStatus']>> | null = null;
  try {
    state = await deps.chain.txStatus(p.refundTxHash as Hash);
  } catch {
    return p;
  }
  if (state === 'confirmed') return (await transitionPayment(p.id, { refundStatus: 'refunding' }, { refundStatus: 'refunded', refundedAt: now }, now)) ?? (await getPayment(p.id))!;
  if (state === 'reverted') {
    // Nothing moved: released so it can be sent again on the next read.
    return (await transitionPayment(p.id, { refundStatus: 'refunding' }, { refundTxHash: null }, now)) ?? (await getPayment(p.id))!;
  }
  if (state === 'not_found' && now - p.updatedAt > STUCK_REFUND_MS) {
    // Never resent blindly (the original send could still be mined and pay twice): it is flagged in the log
    // for manual review (docs/runbooks/card-refund-stuck.md).
    await logEvent('cards', { event: 'refund_tx_missing', payment: p.id, txHash: p.refundTxHash });
  }
  return p;
}

// --------------------------------------------------------------------------- queries

export async function listCardPayments(user: CardUser, deps: CardDeps, limit = 50): Promise<CardPayment[]> {
  await refreshMirror(user, deps);
  return listPayments(user.id, limit);
}

export async function getCardPayment(user: CardUser, id: string, deps: CardDeps): Promise<CardPayment> {
  const p = await ownPayment(user, id);
  if (p.status === 'collecting' || p.refundStatus === 'refunding' || p.status === 'approved') {
    return (await withAdvisoryTryLock(lockKey(user.id), async () => advanceLocked((await getPayment(id))!, deps))) ?? p;
  }
  return p;
}

// --------------------------------------------------------------------------- helpers

async function ownPayment(user: CardUser, id: string): Promise<CardPayment> {
  const p = await getPayment(id);
  if (!p || p.userId !== user.id) throw new CardError('not_found', 'Payment not found', 404);
  return p;
}

function sameRequest(existing: CardPayment, amount: bigint, merchant: string): CardPayment {
  if (existing.amount !== amount || existing.merchant !== merchant) {
    throw new CardError('idempotency_conflict', 'This payment was already started with different details', 409);
  }
  return existing;
}

function parseAmount(raw: string): bigint {
  let cents: bigint;
  try {
    cents = toScaled(String(raw ?? '').trim(), 2, 'reject');
  } catch {
    throw new CardError('invalid_amount', 'Enter an amount between 0.01 and 100.00 with at most 2 decimals');
  }
  const units = cents * 10n ** BigInt(USDC_DECIMALS - 2);
  if (units < MIN_AMOUNT || units > MAX_AMOUNT) throw new CardError('invalid_amount', 'Enter an amount between 0.01 and 100.00 with at most 2 decimals');
  return units;
}
