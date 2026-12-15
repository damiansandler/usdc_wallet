import 'server-only';
import { randomUUID } from 'node:crypto';
import { getAddress, type Address, type Hash, type Hex } from 'viem';
import { withAdvisoryLock, withTransaction } from '@/server/db';
import { logEvent } from '@/server/logs';
import { toScaled } from '@/server/offramp/amounts';
import type { SendResult } from '@/server/treasury';
import { isCertainRejection } from '@/server/tx-rejection';
import { isValidAuthorizationSignature, newAuthorization, typedDataFor, type TransferAuthorization } from '@/server/withdrawals/deposit';
import {
  activeOfUser,
  findByKey,
  getMxWithdrawal,
  hasDeliveredBefore,
  inProgress,
  insertMxWithdrawal,
  listSent,
  transition,
  usageOf,
  type CancelReason,
  type MxWithdrawal,
} from './store';
import { MxProviderError, type MxDetails, type MxOrder, type MxProvider, type MxQuote } from './types';

/**
 * Withdraw → Mexico (specs/003-cash-out-mexico-transak). The user sells their USDC with Transak and receives
 * pesos on their own card. The app chooses and validates the amount, opens the Transak widget with the amount
 * locked, reads the order on the server, and the user signs an EIP-3009 authorization that the
 * treasury broadcasts (paying the gas). With the testnet bridge (ADR 0011) the USDC goes to the treasury and the
 * treasury sends TRNSK to Transak.
 */

export class MxError extends Error {
  constructor(
    public readonly code:
      | 'invalid_request'
      | 'invalid_amount'
      | 'below_minimum'
      | 'insufficient_balance'
      | 'daily_limit'
      | 'withdrawal_in_progress'
      | 'invalid_details'
      | 'idempotency_conflict'
      | 'not_found'
      | 'invalid_state'
      | 'order_mismatch'
      | 'authorization_expired'
      | 'invalid_signature'
      | 'balance_unavailable'
      | 'unavailable',
    message: string,
    public readonly httpStatus = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export type MxUser = { id: string; email: string | null; walletAddress: Address };

export type MxDeps = {
  provider: MxProvider;
  chain: {
    usdcBalanceOf(address: Address): Promise<bigint>;
    submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
    authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean>;
    treasuryAddress(): Address;
    polBalance(): Promise<bigint>;
    testTokenBalance(): Promise<bigint>;
    sendTestToken(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
  };
  /** Testnet bridge (ADR 0011). */
  bridge: () => boolean;
  /** Unidades on-chain (6 decimales). */
  limits: () => { min: bigint; maxPerDay: bigint };
  authorizationTtlSeconds: number;
  /** How long a withdrawal can stay in `created` (Transak open without confirming) before expiring. */
  createdTtlMs: number;
  /**
   * Testnet with the bridge only (PM, 2026-11-14): Transak staging does not detect TRNSK deposits. If our
   * TRNSK is already confirmed at the order's address and Transak still says "awaiting payment" after this
   * time, the withdrawal is treated as completed with the quote's amounts. Never applies without the bridge.
   */
  testnetAssumePaidMs?: number | null;
  now: () => number;
};

// The treasury needs POL for gas (the user's send and, on testnet, the TRNSK). 0.01 POL is enough
// for several transactions on Amoy.
const MIN_POL = 10n ** 16n;
// USDC (6 decimals) → TRNSK (18 decimals): same amount, exactly.
const TO_TEST_TOKEN = 10n ** 12n;
// Same as USDC sends (ADR 0009): a deposit that does not show up is only written off
// once its authorization expired (plus a margin) and the contract confirms the nonce was not used.
const DROP_MARGIN_MS = 2 * 60 * 1000;
const MIN_VALIDITY_MS = 60 * 1000;
// A TRNSK transaction that does not show up after this is flagged to the admin (never resent automatically:
// it could still be in the mempool and get mined later, and Transak would receive double).
const BRIDGE_STUCK_MS = 10 * 60 * 1000;

/** Marker of a withdrawal completed by the testnet rule (Transak staging did not detect the payment). */
export const ASSUMED_PAID_TESTNET = 'assumed_paid_testnet';

const UNAVAILABLE = 'Withdrawals are temporarily unavailable. Try again in a few minutes.';
const SLOW = 'Your withdrawal is taking longer than usual. It is still on its way — no need to do anything.';
const ON_HOLD = 'Transak is reviewing the payout to your card. This can take a while; this screen will update.';
const FAILED_AFTER_DEPOSIT = "Transak couldn't complete the order. Your USDC was delivered to Transak; if it doesn't come back to your wallet, contact support with the order number.";
const CLOSED_BEFORE_BRIDGE = 'Transak closed the order before your USDC reached it. Your USDC is safe; contact support to get it back.';
const CLOSED_AFTER_DEPOSIT = 'Transak closed the order after receiving your USDC. Contact support with the order number.';

// --------------------------------------------------------------------------- datos personales

export const MX_STATES = [
  'Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua', 'Ciudad de México',
  'Coahuila', 'Colima', 'Durango', 'Estado de México', 'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco', 'Michoacán',
  'Morelos', 'Nayarit', 'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro', 'Quintana Roo', 'San Luis Potosí', 'Sinaloa',
  'Sonora', 'Tabasco', 'Tamaulipas', 'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas',
];

/** Validates the data for Transak. Errors name fields and never repeat the values. */
export function validateDetails(raw: unknown, now: number): MxDetails {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (k: string, max: number) => (typeof d[k] === 'string' ? (d[k] as string).trim().replace(/\s+/g, ' ').slice(0, max + 1) : '');
  const out = {
    firstName: text('firstName', 60),
    lastName: text('lastName', 60),
    mobile: text('mobile', 20).replace(/\D/g, ''),
    dob: text('dob', 10),
    addressLine1: text('addressLine1', 120),
    addressLine2: text('addressLine2', 120),
    city: text('city', 60),
    state: text('state', 40),
    postCode: text('postCode', 5),
  };
  const fields: Record<string, string> = {};
  if (!out.firstName || out.firstName.length > 60) fields.firstName = 'Enter your first name (as on your ID)';
  if (!out.lastName || out.lastName.length > 60) fields.lastName = 'Enter your last name (as on your ID)';
  if (!/^\d{10}$/.test(out.mobile)) fields.mobile = '10 digits, e.g. 33 1234 5678';
  if (!isRealDate(out.dob)) fields.dob = 'Enter your date of birth';
  else if (!isAdult(out.dob, now)) fields.dob = 'You must be 18 or older';
  if (!out.addressLine1 || out.addressLine1.length > 120) fields.addressLine1 = 'Enter your street and number';
  if (out.addressLine2.length > 120) fields.addressLine2 = 'Too long';
  if (!out.city || out.city.length > 60) fields.city = 'Enter your city';
  if (!MX_STATES.includes(out.state)) fields.state = 'Choose your state';
  if (!/^\d{5}$/.test(out.postCode)) fields.postCode = '5 digits';
  if (Object.keys(fields).length) throw new MxError('invalid_details', 'Please fix the highlighted fields', 400, { fields });
  return { ...out, addressLine2: out.addressLine2 || undefined };
}

/** YYYY-MM-DD that exists in the calendar (not 2023-02-31). */
function isRealDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function isAdult(dob: string, now: number) {
  const [y, m, day] = dob.split('-').map(Number);
  const today = new Date(now);
  const age = today.getUTCFullYear() - y - (today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < day) ? 1 : 0);
  return age >= 18 && age < 120;
}

// --------------------------------------------------------------------------- quote

/** Validates the amount (minimum, 24 h maximum, balance) and quotes with Transak. */
export async function quoteWithdrawal(user: MxUser, amountUsdc: string, deps: MxDeps): Promise<{ quote: MxQuote; remaining: bigint }> {
  const amount = parseAmount(amountUsdc);
  const remaining = await checkAmount(user, amount, deps);
  return { quote: await providerCall(() => deps.provider.quote(amount)), remaining };
}

async function checkAmount(user: MxUser, amount: bigint, deps: MxDeps): Promise<bigint> {
  const { min, maxPerDay } = deps.limits();
  if (amount < min) throw new MxError('below_minimum', `The minimum withdrawal is ${fmt(min)} USDC`);
  const used = await withTransaction((tx) => usageOf(tx, user.id, deps.now()));
  const remaining = maxPerDay > used ? maxPerDay - used : 0n;
  if (amount > remaining) {
    throw new MxError(
      'daily_limit',
      remaining > 0n ? `You can withdraw up to ${fmt(remaining)} USDC more in the next 24 h` : `You reached the limit of ${fmt(maxPerDay)} USDC in 24 h`,
      429,
      { remainingUsdc: fmt(remaining) },
    );
  }
  const balance = await readBalance(user, deps);
  if (balance < amount) throw new MxError('insufficient_balance', `You only have ${fmt(balance)} USDC`, 422, { balanceUsdc: fmt(balance) });
  return remaining;
}

// --------------------------------------------------------------------------- start

/**
 * Reserves the withdrawal and opens the Transak widget session with the amount locked. Personal
 * data is passed to Transak and not stored. A previous withdrawal left in `created` (Transak
 * open without confirming) is canceled; any other one in progress blocks.
 */
export async function startWithdrawal(
  user: MxUser,
  input: { amountUsdc: string; idempotencyKey: string; details?: unknown; userIp: string },
  deps: MxDeps,
): Promise<{ withdrawal: MxWithdrawal; widgetUrl: string }> {
  const amount = parseAmount(input.amountUsdc);
  const key = String(input.idempotencyKey ?? '').trim();
  if (!key || key.length > 100) throw new MxError('invalid_request', 'idempotencyKey is required');

  const previous = await withTransaction((tx) => findByKey(tx, user.id, key));
  if (previous) {
    if (previous.amount !== amount) throw new MxError('idempotency_conflict', 'This withdrawal was already started with a different amount', 409);
    if (previous.status !== 'created') throw new MxError('invalid_state', 'This withdrawal already moved on', 409);
  }

  const needsDetails = !(await hasDeliveredBefore(user.id));
  const details = input.details !== undefined && input.details !== null ? validateDetails(input.details, deps.now()) : null;
  if (needsDetails && !details) throw new MxError('invalid_details', 'Your details are needed the first time', 400, { fields: {} });

  let withdrawal = previous;
  if (!withdrawal) {
    // Anything in progress is refreshed first: an expired withdrawal must not block.
    await reconcileMxWithdrawals(user.id, deps);
    await checkAmount(user, amount, deps);
    await ensureTreasuryReady(amount, deps);
    const id = randomUUID();
    withdrawal = await withTransaction(async (tx) => {
      // Limit check, "one at a time" check and reservation together, under a per-user lock.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`mx-withdrawal-start:${user.id}`]);
      const existing = await findByKey(tx, user.id, key);
      if (existing) return existing;
      const active = await activeOfUser(tx, user.id);
      if (active?.status === 'created') {
        await tx.query(`UPDATE mx_withdrawals SET status = 'cancelled', cancel_reason = 'closed', updated_at = $2 WHERE id = $1 AND status = 'created'`, [active.id, new Date(deps.now())]);
      } else if (active) {
        throw new MxError('withdrawal_in_progress', 'You already have a withdrawal in progress', 409, { id: active.id });
      }
      const { maxPerDay } = deps.limits();
      const used = await usageOf(tx, user.id, deps.now());
      if (used + amount > maxPerDay) throw new MxError('daily_limit', `You can withdraw up to ${fmt(maxPerDay > used ? maxPerDay - used : 0n)} USDC more in the next 24 h`, 429);
      await insertMxWithdrawal(tx, { id, userId: user.id, userWallet: user.walletAddress, amount, idempotencyKey: key, bridge: deps.bridge(), now: deps.now() });
      return (await findByKey(tx, user.id, key))!;
    });
  }

  let widgetUrl: string;
  try {
    widgetUrl = await deps.provider.createWidgetUrl({
      withdrawalId: withdrawal.id,
      userId: user.id,
      email: user.email,
      amountUnits: amount,
      details,
      userIp: input.userIp,
    });
  } catch (e) {
    // Without the Transak screen there is no withdrawal: it is released (it doesn't count toward the limit or block another one).
    await transition(withdrawal.id, 'created', { status: 'cancelled', failureReason: 'Transak was unavailable' }, deps.now());
    throw toMxError(e);
  }
  return { withdrawal, widgetUrl };
}

// --------------------------------------------------------------------------- Transak order

/**
 * The browser reports which order the user confirmed in Transak. The server reads it from Transak and only
 * accepts it if it matches the withdrawal exactly. The authorization's destination comes from that order (or from
 * the treasury, with the testnet bridge): never from the browser.
 */
export async function attachOrder(user: MxUser, id: string, orderId: string, deps: MxDeps): Promise<{ withdrawal: MxWithdrawal; typedData: ReturnType<typeof typedDataFor> }> {
  const w = await owned(user, id);
  const cleanId = String(orderId ?? '').trim();
  if (!cleanId || cleanId.length > 100) throw new MxError('invalid_request', 'orderId is required');
  if (w.status === 'awaiting_signature' && w.transakOrderId === cleanId && w.authorization) {
    return { withdrawal: w, typedData: typedDataFor(w.authorization) };
  }
  if (w.status !== 'created') throw new MxError('invalid_state', 'This withdrawal is not waiting for a Transak order', 409);

  let order: MxOrder;
  try {
    order = await deps.provider.getOrder(cleanId);
  } catch (e) {
    if (e instanceof MxProviderError && e.kind !== 'unavailable') throw mismatch();
    throw toMxError(e);
  }
  const checks = {
    sell: order.isSell,
    reference: order.reference === w.id,
    amount: order.cryptoUnits === w.amount,
    crypto: order.crypto === 'USDC',
    network: order.network === 'polygon',
    fiat: order.fiat === 'MXN',
    status: order.status === 'awaiting_payment',
    depositAddress: order.depositAddress !== null,
  };
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  if (failed.length) {
    // Only control names and non-personal values, for diagnosis.
    await logEvent('mx-withdrawals', { event: 'order_mismatch', withdrawal: w.id, failed, orderStatus: order.status, network: order.network, crypto: order.crypto, fiat: order.fiat, hasReference: order.reference !== null });
    throw mismatch();
  }

  await ensureTreasuryReady(w.amount, deps, w.bridge);
  const to = w.bridge ? deps.chain.treasuryAddress() : getAddress(order.depositAddress!);
  const authorization = newAuthorization({ from: w.userWallet as Address, to, valueUnits: w.amount, ttlSeconds: deps.authorizationTtlSeconds, nowMs: deps.now() });
  let next: MxWithdrawal | null;
  try {
    next = await transition(
      w.id,
      'created',
      {
        status: 'awaiting_signature',
        transakOrderId: cleanId,
        depositAddress: getAddress(order.depositAddress!),
        authorization,
        authExpiresAt: Number(authorization.validBefore) * 1000,
        quoteRate: order.rateMxn,
        quoteFeeCents: order.feeCents,
        quoteReceiveCents: order.receiveCents,
        providerStatus: order.status,
      },
      deps.now(),
    );
  } catch {
    // Unique index: that order already belongs to another withdrawal.
    throw mismatch();
  }
  if (!next) {
    const current = (await getMxWithdrawal(w.id))!;
    if (current.status === 'awaiting_signature' && current.transakOrderId === cleanId && current.authorization) {
      return { withdrawal: current, typedData: typedDataFor(current.authorization) };
    }
    throw new MxError('invalid_state', 'This withdrawal is not waiting for a Transak order', 409);
  }
  return { withdrawal: next, typedData: typedDataFor(authorization) };
}

const mismatch = () => new MxError('order_mismatch', "The Transak order doesn't match this withdrawal. Nothing was moved.", 422);

// --------------------------------------------------------------------------- signature and broadcast

/** Receives the signature and the treasury broadcasts the user's send. Repeating it does not broadcast twice. */
export async function submitWithdrawal(user: MxUser, id: string, signature: Hex, deps: MxDeps): Promise<MxWithdrawal> {
  await owned(user, id);
  return withAdvisoryLock(`mx-withdrawal:${id}`, async () => {
    const w = (await getMxWithdrawal(id))!;
    if (w.status !== 'awaiting_signature') {
      if (w.depositTxHash) return advanceLocked(w, deps);
      throw new MxError('invalid_state', 'This withdrawal is not waiting for a signature', 409);
    }
    const auth = w.authorization!;
    if ((w.authExpiresAt ?? 0) - MIN_VALIDITY_MS <= deps.now()) {
      await transition(w.id, 'awaiting_signature', { status: 'cancelled', cancelReason: 'expired' }, deps.now());
      throw new MxError('authorization_expired', 'The withdrawal expired. Start a new one. Nothing was moved.', 410);
    }
    if (!(await isValidAuthorizationSignature(auth, signature))) throw new MxError('invalid_signature', 'The signature does not match your wallet');

    const balance = await readBalance(user, deps);
    if (balance < w.amount) throw new MxError('insufficient_balance', 'Insufficient balance: your balance changed since you started. Nothing was moved.', 422, { balanceUsdc: fmt(balance) });
    await ensureTreasuryReady(w.amount, deps, w.bridge);
    // The Transak order may have expired while the user was signing.
    const order = await providerCall(() => deps.provider.getOrder(w.transakOrderId!));
    if (order.status !== 'awaiting_payment') {
      await transition(w.id, 'awaiting_signature', { status: 'cancelled', cancelReason: 'expired', providerStatus: order.status }, deps.now());
      throw new MxError('authorization_expired', 'Transak closed this order. Start a new withdrawal. Nothing was moved.', 410);
    }

    let result: SendResult;
    try {
      result = await deps.chain.submitAuthorization(auth, signature, async (hash) => {
        // The hash is stored BEFORE broadcasting; if the withdrawal changed (for example, it was canceled), it aborts.
        const saved = await transition(w.id, 'awaiting_signature', { status: 'sending', depositTxHash: hash, depositSubmittedAt: deps.now() }, deps.now());
        if (!saved) throw new Error(`Withdrawal ${w.id} is no longer awaiting signature`);
      });
    } catch (e) {
      const current = (await getMxWithdrawal(w.id))!;
      if (current.status !== 'awaiting_signature') {
        if (current.depositTxHash) return current;
        throw new MxError('invalid_state', 'This withdrawal is not waiting for a signature', 409);
      }
      throw e;
    }
    if (result.state === 'rejected') {
      if (!result.hash) throw new MxError('unavailable', UNAVAILABLE, 503); // not signed: can retry
      if (isCertainRejection(result.error)) {
        const reason = /insufficient funds/i.test(result.error) ? `${UNAVAILABLE.split('.')[0]}. Nothing was moved.` : 'The network rejected the transfer. No money moved.';
        return (await transition(w.id, 'sending', { status: 'failed', failureReason: reason }, deps.now())) ?? (await getMxWithdrawal(w.id))!;
      }
    }
    return advanceLocked((await getMxWithdrawal(w.id))!, deps);
  });
}

// --------------------------------------------------------------------------- progress

/** Refreshes a withdrawal against the chain and Transak. Idempotent; never marks it failed because of a delay. */
export async function advanceMxWithdrawal(id: string, deps: MxDeps): Promise<MxWithdrawal> {
  const w = await getMxWithdrawal(id);
  if (!w) throw new MxError('not_found', 'Withdrawal not found', 404);
  return advance(w, deps);
}

/** Failed by Transak after the deposit: Transak can still return the crypto. */
const mayBeRefunded = (w: MxWithdrawal) => w.status === 'failed' && !!w.depositTxHash && ['failed', 'cancelled', 'expired'].includes(w.providerStatus ?? '');

async function advance(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal> {
  if (!['created', 'awaiting_signature', 'sending', 'processing', 'on_hold'].includes(w.status) && !mayBeRefunded(w)) return w;
  return withAdvisoryLock(`mx-withdrawal:${w.id}`, async () => advanceLocked((await getMxWithdrawal(w.id))!, deps));
}

/** Advances the steps that can be done in this read. Must run with the withdrawal's lock. */
async function advanceLocked(start: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal> {
  let w = start;
  for (let i = 0; i < 4; i++) {
    const next = await step(w, deps);
    if (!next || (next.status === w.status && next.bridgeTxHash === w.bridgeTxHash)) return next ?? w;
    w = next;
  }
  return w;
}

async function step(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal | null> {
  const now = deps.now();
  const reread = async () => (await getMxWithdrawal(w.id))!;

  if (w.status === 'created') {
    if (now <= w.createdAt + deps.createdTtlMs) return w;
    return (await transition(w.id, 'created', { status: 'cancelled', cancelReason: 'expired' }, now)) ?? reread();
  }

  if (w.status === 'awaiting_signature') {
    if (now <= (w.authExpiresAt ?? 0)) return w;
    return (await transition(w.id, 'awaiting_signature', { status: 'cancelled', cancelReason: 'not_signed' }, now)) ?? reread();
  }

  if (w.status === 'sending') return sendingStep(w, deps);
  if (mayBeRefunded(w)) {
    const o = await deps.provider.getOrder(w.transakOrderId!).catch(() => null);
    if (o?.status !== 'refunded') return w;
    return (await transition(w.id, 'failed', { status: 'refunded', providerStatus: o.status }, now)) ?? reread();
  }
  // Final states: nothing more to do (a final state never goes back).
  if (w.status !== 'processing' && w.status !== 'on_hold') return w;

  // processing / on_hold: the order is queried in Transak.
  let order: MxOrder;
  try {
    order = await deps.provider.getOrder(w.transakOrderId!);
  } catch {
    return w; // Transak down: retried on the next read
  }
  const from = w.status;
  switch (order.status) {
    case 'completed':
      return (
        (await transition(
          w.id,
          from,
          {
            status: 'completed',
            finalRate: order.rateMxn,
            finalFeeCents: order.feeCents,
            finalReceiveCents: order.receiveCents,
            cardLast4: order.cardLast4,
            providerStatus: order.status,
            notice: null,
            completedAt: now,
          },
          now,
        )) ?? reread()
      );
    case 'on_hold':
      return from === 'on_hold' ? w : ((await transition(w.id, from, { status: 'on_hold', notice: ON_HOLD, providerStatus: order.status }, now)) ?? reread());
    case 'awaiting_payment':
      if (
        order.status === 'awaiting_payment' &&
        from === 'processing' &&
        w.bridge &&
        deps.bridge() &&
        w.bridgeTxHash &&
        deps.testnetAssumePaidMs &&
        now - w.updatedAt >= deps.testnetAssumePaidMs
      ) {
        await logEvent('mx-withdrawals', { event: 'assumed_paid_testnet', withdrawal: w.id });
        return (
          (await transition(
            w.id,
            'processing',
            {
              status: 'completed',
              finalRate: w.quoteRate,
              finalFeeCents: w.quoteFeeCents,
              finalReceiveCents: w.quoteReceiveCents,
              cardLast4: order.cardLast4,
              providerStatus: ASSUMED_PAID_TESTNET,
              notice: null,
              completedAt: now,
            },
            now,
          )) ?? reread()
        );
      }
    // falls through
    case 'payment_sent':
    case 'processing':
      return from === 'processing' ? w : ((await transition(w.id, from, { status: 'processing', notice: null, providerStatus: order.status }, now)) ?? reread());
    case 'failed':
      return (await transition(w.id, from, { status: 'failed', failureReason: FAILED_AFTER_DEPOSIT, providerStatus: order.status, notice: null }, now)) ?? reread();
    case 'refunded':
      return (await transition(w.id, from, { status: 'refunded', providerStatus: order.status, notice: null }, now)) ?? reread();
    case 'cancelled':
    case 'expired':
      // After the deposit it is never "canceled without moving money" (edge 12).
      return (await transition(w.id, from, { status: 'failed', failureReason: CLOSED_AFTER_DEPOSIT, providerStatus: order.status, notice: null }, now)) ?? reread();
    default:
      return w;
  }
}

async function sendingStep(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal | null> {
  const now = deps.now();
  const reread = async () => (await getMxWithdrawal(w.id))!;
  const depositState = await deps.chain.txStatus(w.depositTxHash as Hash).catch(() => null);
  if (depositState === null || depositState === 'pending') return w;
  if (depositState === 'reverted') {
    return (await transition(w.id, 'sending', { status: 'failed', failureReason: 'The network rejected the transfer. No money moved.' }, now)) ?? reread();
  }
  if (depositState === 'not_found') {
    if (now <= (w.authExpiresAt ?? 0) + DROP_MARGIN_MS) return w;
    const used = await deps.chain.authorizationUsed(w.authorization!.from, w.authorization!.nonce).catch(() => null);
    if (used === null) return w;
    if (!used) return (await transition(w.id, 'sending', { status: 'failed', failureReason: 'The transfer was dropped by the network. No money moved.' }, now)) ?? reread();
    // Nonce used: the authorization (fixed destination and amount) already moved the funds.
  }

  // The user's USDC reached its destination.
  if (!w.bridge) return (await transition(w.id, 'sending', { status: 'processing', notice: null }, now)) ?? reread();
  return bridgeStep(w, deps);
}

/** Testnet (ADR 0011): the treasury sends the same amount in TRNSK to the order's address, once only. */
async function bridgeStep(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal | null> {
  const now = deps.now();
  const reread = async () => (await getMxWithdrawal(w.id))!;
  if (w.bridgeTxHash) {
    const state = await deps.chain.txStatus(w.bridgeTxHash as Hash).catch(() => null);
    if (state === 'confirmed') return (await transition(w.id, 'sending', { status: 'processing', notice: null }, now)) ?? reread();
    if (state === 'reverted') {
      // Reverted: certainly moved no TRNSK. Released to retry on the next read.
      await logEvent('mx-withdrawals', { event: 'bridge_retry', withdrawal: w.id });
      return (await transition(w.id, 'sending', { bridgeTxHash: null, bridgeSentAt: null, notice: SLOW }, now, { bridgeTxHash: w.bridgeTxHash })) ?? reread();
    }
    if (state === 'not_found' && now - (w.bridgeSentAt ?? now) > BRIDGE_STUCK_MS) {
      // No certainty: stays in progress with a warning; the admin decides (runbook), never an automatic resend.
      await logEvent('mx-withdrawals', { event: 'bridge_stuck', withdrawal: w.id });
      return w.notice === SLOW ? w : ((await transition(w.id, 'sending', { notice: SLOW }, now)) ?? reread());
    }
    return w;
  }

  // The order may have expired in the meantime: no TRNSK is sent to a dead order.
  let order: MxOrder;
  try {
    order = await deps.provider.getOrder(w.transakOrderId!);
  } catch {
    return w; // Transak down: retried on the next read
  }
  if (order.status !== 'awaiting_payment') {
    if (order.status === 'cancelled' || order.status === 'expired' || order.status === 'failed') {
      // The user's USDC is already in the treasury (bridge): it is returned manually (runbook).
      await logEvent('mx-withdrawals', { event: 'order_closed_before_bridge', withdrawal: w.id, order: order.status });
      return (await transition(w.id, 'sending', { status: 'failed', failureReason: CLOSED_BEFORE_BRIDGE, providerStatus: order.status, notice: null }, now)) ?? reread();
    }
    return w;
  }

  const need = w.amount * TO_TEST_TOKEN;
  const [token, pol] = await Promise.all([deps.chain.testTokenBalance().catch(() => -1n), deps.chain.polBalance().catch(() => -1n)]);
  if (token < need || pol < MIN_POL) {
    // Not enough TRNSK stock in the treasury: alert to the admin; the withdrawal stays in progress and never fails because of this.
    await logEvent('mx-withdrawals', { event: 'treasury_short', withdrawal: w.id, testTokenOk: token >= need, polOk: pol >= MIN_POL });
    return w.notice === SLOW ? w : ((await transition(w.id, 'sending', { notice: SLOW }, now)) ?? reread());
  }
  const result = await deps.chain.sendTestToken(getAddress(w.depositAddress!), need, async (hash) => {
    // Hash stored before broadcasting; if another process already sent the TRNSK, it aborts.
    const saved = await transition(w.id, 'sending', { bridgeTxHash: hash, bridgeSentAt: deps.now(), notice: null }, deps.now(), { bridgeTxHash: null });
    if (!saved) throw new Error(`Withdrawal ${w.id} bridge already sent`);
  }).catch(() => null);
  if (result?.state === 'rejected' && result.hash && isCertainRejection(result.error)) {
    return (await transition(w.id, 'sending', { bridgeTxHash: null, bridgeSentAt: null, notice: SLOW }, now, { bridgeTxHash: result.hash })) ?? reread();
  }
  return reread();
}

// --------------------------------------------------------------------------- queries

/** Cancels before money moves (Transak was closed or the user chose not to sign). */
export async function cancelWithdrawal(user: MxUser, id: string, reason: CancelReason, deps: MxDeps): Promise<MxWithdrawal> {
  const w = await owned(user, id);
  if (w.status === 'cancelled') return w;
  if (w.status !== 'created' && w.status !== 'awaiting_signature') throw new MxError('invalid_state', 'The withdrawal already started; it can no longer be cancelled', 409);
  const next = await transition(w.id, w.status, { status: 'cancelled', cancelReason: reason }, deps.now());
  if (next) return next;
  const current = (await getMxWithdrawal(w.id))!;
  if (current.status === 'cancelled') return current;
  throw new MxError('invalid_state', 'The withdrawal already started; it can no longer be cancelled', 409);
}

/** One of the user's withdrawals, refreshed against the chain and Transak. */
export async function getUserMxWithdrawal(user: MxUser, id: string, deps: MxDeps): Promise<MxWithdrawal> {
  return advance(await owned(user, id), deps);
}

/** Limits, whether the details are needed, and the withdrawal in progress. */
export async function mxLimits(user: MxUser, deps: MxDeps) {
  await reconcileMxWithdrawals(user.id, deps);
  const { min, maxPerDay } = deps.limits();
  const used = await withTransaction((tx) => usageOf(tx, user.id, deps.now()));
  const active = await withTransaction((tx) => activeOfUser(tx, user.id));
  return {
    min,
    maxPerDay,
    usedUsdc: used,
    remainingUsdc: maxPerDay > used ? maxPerDay - used : 0n,
    needsDetails: !(await hasDeliveredBefore(user.id)),
    active,
  };
}

/** Withdrawals whose USDC left the wallet (activity), with the in-progress ones refreshed. */
export async function listUserMxWithdrawals(userId: string, deps: MxDeps, limit = 20): Promise<MxWithdrawal[]> {
  const list = await listSent(userId, limit);
  return Promise.all(list.map((w) => advance(w, deps).catch(() => w)));
}

/** Refreshes in-progress withdrawals (for one user or all). Never throws. */
export async function reconcileMxWithdrawals(userId: string | null, deps: MxDeps): Promise<void> {
  try {
    const list = await inProgress(userId);
    await Promise.all(list.map((w) => advance(w, deps).catch(() => w)));
  } catch {
    // database or chain down: retried on the next read
  }
}

// --------------------------------------------------------------------------- helpers

async function owned(user: MxUser, id: string): Promise<MxWithdrawal> {
  const w = await getMxWithdrawal(id);
  if (!w || w.userId !== user.id) throw new MxError('not_found', 'Withdrawal not found', 404);
  return w;
}

async function readBalance(user: MxUser, deps: MxDeps): Promise<bigint> {
  try {
    return await deps.chain.usdcBalanceOf(user.walletAddress);
  } catch {
    throw new MxError('balance_unavailable', 'Could not check your balance. Try again.', 503);
  }
}

/** The treasury has POL for gas and, with the bridge, TRNSK for this amount. */
async function ensureTreasuryReady(amount: bigint, deps: MxDeps, bridge = deps.bridge()): Promise<void> {
  try {
    const pol = await deps.chain.polBalance();
    if (pol < MIN_POL) throw new Error('low gas');
    if (bridge && (await deps.chain.testTokenBalance()) < amount * TO_TEST_TOKEN) throw new Error('low test token');
  } catch (e) {
    await logEvent('mx-withdrawals', { event: 'treasury_not_ready', reason: e instanceof Error ? e.message : 'unknown' });
    throw new MxError('unavailable', UNAVAILABLE, 503);
  }
}

async function providerCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toMxError(e);
  }
}

function toMxError(e: unknown): MxError {
  if (e instanceof MxError) return e;
  if (e instanceof MxProviderError && e.kind === 'rejected') return new MxError('unavailable', "Transak can't process this withdrawal right now. Try another amount or try again later.", 503);
  return new MxError('unavailable', UNAVAILABLE, 503);
}

/** Positive amount with up to 2 decimals, in on-chain units. */
function parseAmount(raw: string): bigint {
  let cents: bigint;
  try {
    cents = toScaled(String(raw ?? '').trim(), 2, 'reject');
  } catch {
    throw new MxError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  }
  if (cents <= 0n) throw new MxError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  return cents * 10_000n;
}

export const fmt = (units: bigint) => {
  const cents = units / 10_000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
};
