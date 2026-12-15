import 'server-only';
import { randomUUID } from 'node:crypto';
import { formatUnits, type Address, type Hash, type Hex } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { withAdvisoryLock, withTransaction } from '@/server/db';
import { toScaled } from '@/server/offramp/amounts';
import type { SendResult } from '@/server/treasury';
import { isCertainRejection } from '@/server/tx-rejection';
import { isValidAuthorizationSignature, newAuthorization, typedDataFor, type TransferAuthorization } from '@/server/withdrawals/deposit';
import { listWithdrawals } from '@/server/withdrawals/store';
import {
  findByIdempotencyKey,
  getTransfer,
  insertTransfer,
  listForUser,
  pendingOfSender,
  pendingTransfers,
  releaseTimeFor,
  senderUsage,
  sentWithHash,
  transition,
  type Transfer,
} from './store';

/**
 * USDC send between app users (specs/002-send-usdc/spec.md, Send → USDC).
 * The user signs an EIP-3009 authorization built by the server (from their wallet, to the recipient's
 * Privy wallet, for the exact amount) and the treasury sends it, paying the gas.
 */

export class TransferError extends Error {
  constructor(
    public readonly code:
      | 'invalid_email'
      | 'wallet_address_not_accepted'
      | 'recipient_not_found'
      | 'recipient_self'
      | 'recipient_cannot_receive'
      | 'invalid_amount'
      | 'below_minimum'
      | 'insufficient_balance'
      | 'daily_limit'
      | 'idempotency_conflict'
      | 'not_found'
      | 'authorization_expired'
      | 'invalid_signature'
      | 'invalid_request'
      | 'balance_unavailable',
    message: string,
    public readonly httpStatus = 400,
    public readonly details?: Record<string, string | number | null>,
  ) {
    super(message);
  }
}

/** Registered user according to the directory (Privy), always looked up from the server. */
export type DirectoryUser = { id: string; email: string; walletAddress: Address | null; isAdmin: boolean };

export type TransferDeps = {
  directory: { findByEmail(email: string): Promise<DirectoryUser | null> };
  chain: {
    usdcBalanceOf(address: Address): Promise<bigint>;
    submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
    /** true if the USDC contract already consumed the authorization (nonce used). */
    authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean>;
  };
  /** On-chain units (6 decimals). Read on every request so a variable change applies without restarting code. */
  limits: () => { min: bigint; maxPerDay: bigint };
  authorizationTtlSeconds: number;
  now: () => number;
};

export type Sender = { id: string; email: string | null; walletAddress: Address };

export type LookupStatus = 'found' | 'not_found' | 'self' | 'cannot_receive';

// A transfer that does not show up on chain is considered dropped only once its authorization has expired (plus
// a margin for clocks and blocks) and the contract confirms the nonce was not used: before that it could still
// be mined, and marking it failed would allow a second transfer (double payment).
const DROP_MARGIN_MS = 2 * 60 * 1000;
// An authorization about to expire is not broadcast: it would revert and the treasury would pay the gas.
const MIN_VALIDITY_MS = 60 * 1000;

const NETWORK_REJECTED = 'The network rejected the transfer.';
const EXPIRED = 'The authorization expired before it was signed.';

export const fmtUsdc = (units: bigint) => formatUnits(units, USDC_DECIMALS);

// --------------------------------------------------------------------------- recipient

export function normalizeEmail(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, '').toLowerCase();
}

/** Validates the email and looks it up in the directory. Does not reveal the recipient's wallet. */
export async function lookupRecipient(sender: Sender, rawEmail: string, deps: TransferDeps): Promise<{ status: LookupStatus; email: string }> {
  const { status, email } = await resolveRecipient(sender, rawEmail, deps);
  return { status, email };
}

async function resolveRecipient(sender: Sender, rawEmail: string, deps: TransferDeps) {
  const email = normalizeEmail(rawEmail);
  // Only registered people can receive: a pasted address is neither accepted nor resolved.
  if (/^0x[0-9a-f]{40}$/i.test(email)) {
    throw new TransferError('wallet_address_not_accepted', "Wallet addresses aren't accepted. Enter the recipient's email.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TransferError('invalid_email', 'Enter a valid email');
  if (sender.email && email === sender.email.toLowerCase()) return { status: 'self' as const, email, user: null };

  const user = await deps.directory.findByEmail(email);
  // Without a wallet there is nowhere to send: for the sender it's the same as having no account.
  if (!user || !user.walletAddress) return { status: 'not_found' as const, email, user: null };
  if (user.id === sender.id) return { status: 'self' as const, email, user: null };
  // The admin account is the treasury: it does not receive transfers from users.
  if (user.isAdmin) return { status: 'cannot_receive' as const, email, user: null };
  return { status: 'found' as const, email, user: user as DirectoryUser & { walletAddress: Address } };
}

// --------------------------------------------------------------------------- start

/**
 * Validates amount, recipient, balance and daily limit, reserves the transfer and returns the authorization to sign.
 * The same `idempotencyKey` returns the same transfer (double tap, network retry).
 */
export async function startTransfer(
  sender: Sender,
  input: { email: string; amountUsdc: string; idempotencyKey: string },
  deps: TransferDeps,
) {
  const amount = parseAmount(input.amountUsdc);
  const key = String(input.idempotencyKey ?? '').trim();
  if (!key || key.length > 100) throw new TransferError('invalid_request', 'idempotencyKey is required');

  // A retry with the same key returns the already-created transfer, even if since then the
  // balance or the minimum changed, or Privy is not responding.
  const previous = await withTransaction((tx) => findByIdempotencyKey(tx, sender.id, key));
  if (previous) return { transfer: sameRequest(previous, amount, input.email), typedData: typedDataFor(previous.authorization) };

  const { min, maxPerDay } = deps.limits();
  if (amount < min) throw new TransferError('below_minimum', `The minimum is ${fmtUsdc(min)} USDC`);

  const r = await resolveRecipient(sender, input.email, deps);
  if (r.status === 'not_found') throw new TransferError('recipient_not_found', 'No USDC Wallet account with this email', 422);
  if (r.status === 'self') throw new TransferError('recipient_self', "That's your own email. Enter someone else's.", 422);
  if (r.status === 'cannot_receive') throw new TransferError('recipient_cannot_receive', "This account can't receive transfers.", 422);
  const recipient = r.user!;

  const balance = await deps.chain.usdcBalanceOf(sender.walletAddress);
  if (balance < amount) throw new TransferError('insufficient_balance', 'More than your balance', 422, { balanceUsdc: fmtUsdc(balance) });

  const transfer = await withTransaction(async (tx) => {
    // Limit check and reservation together, with a per-sender lock (like the faucet): two simultaneous
    // requests, even on different instances, cannot exceed the maximum.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`transfer-start:${sender.id}`]);

    const existing = await findByIdempotencyKey(tx, sender.id, key);
    if (existing) return sameRequest(existing, amount, r.email);

    const now = deps.now();
    const usage = await senderUsage(tx, sender.id, now);
    const { used } = usage;
    if (used + amount > maxPerDay) {
      const remaining = maxPerDay > used ? maxPerDay - used : 0n;
      const retryAt = releaseTimeFor(usage, amount, maxPerDay);
      throw new TransferError(
        'daily_limit',
        remaining > 0n ? `You can send up to ${fmtUsdc(remaining)} USDC more today` : `You reached the daily limit of ${fmtUsdc(maxPerDay)} USDC`,
        429,
        { remainingUsdc: fmtUsdc(remaining), retryAt },
      );
    }

    const authorization = newAuthorization({
      from: sender.walletAddress,
      to: recipient.walletAddress,
      valueUnits: amount,
      ttlSeconds: deps.authorizationTtlSeconds,
      nowMs: now,
    });
    const t: Transfer = {
      id: randomUUID(),
      senderId: sender.id,
      senderEmail: sender.email,
      senderWallet: sender.walletAddress,
      recipientId: recipient.id,
      recipientEmail: r.email,
      recipientWallet: recipient.walletAddress,
      amount,
      status: 'created',
      idempotencyKey: key,
      authorization,
      expiresAt: Number(authorization.validBefore) * 1000,
      txHash: null,
      submittedAt: null,
      failureReason: null,
      createdAt: now,
      updatedAt: now,
    };
    await insertTransfer(tx, t);
    return t;
  });

  return { transfer, typedData: typedDataFor(transfer.authorization) };
}

// --------------------------------------------------------------------------- signature and broadcast

/**
 * Receives the signature, verifies it and the treasury broadcasts the transfer. Repeating the request does not broadcast
 * twice: a transfer that is no longer `created` is returned as-is (updated against the chain).
 */
export async function submitTransfer(sender: Sender, id: string, signature: Hex, deps: TransferDeps): Promise<Transfer> {
  // Per-sender lock: serializes their transfers so the balance check sees earlier pending ones.
  return withAdvisoryLock(`transfer-submit:${sender.id}`, async () => {
    const t = await getTransfer(id);
    if (!t || t.senderId !== sender.id) throw new TransferError('not_found', 'Transfer not found', 404);
    if (t.status !== 'created') return advance(t, deps);

    if (t.expiresAt - MIN_VALIDITY_MS <= deps.now()) {
      await transition(t.id, 'created', { status: 'failed', failureReason: EXPIRED }, deps.now());
      throw new TransferError('authorization_expired', 'The authorization expired. Start a new transfer.', 410);
    }
    if (!(await isValidAuthorizationSignature(t.authorization, signature))) {
      throw new TransferError('invalid_signature', 'The signature does not match your wallet');
    }

    // The on-chain balance does not yet reflect in-flight transfers: they are subtracted so we don't broadcast
    // something the contract will reject (and the treasury would pay for in gas).
    const inFlight = await Promise.all((await pendingOfSender(sender.id)).map((p) => advance(p, deps)));
    const reserved = inFlight.filter((p) => p.status === 'pending').reduce((sum, p) => sum + p.amount, 0n);
    let balance: bigint;
    try {
      balance = await deps.chain.usdcBalanceOf(sender.walletAddress);
    } catch {
      balance = -1n; // if the balance can't be read, nothing is broadcast
    }
    if (balance < 0n) throw new TransferError('balance_unavailable', 'Could not check your balance. Try again.', 503);
    if (balance - reserved < t.amount) {
      return (await transition(t.id, 'created', { status: 'failed', failureReason: 'Not enough balance' }, deps.now())) ?? (await getTransfer(t.id))!;
    }

    let result: SendResult;
    try {
      result = await deps.chain.submitAuthorization(t.authorization, signature, async (hash) => {
        // The hash is saved BEFORE broadcasting. If the transfer changed status in the meantime, abort.
        const saved = await transition(t.id, 'created', { status: 'pending', txHash: hash, submittedAt: deps.now() }, deps.now());
        if (!saved) throw new Error(`Transfer ${t.id} is no longer awaiting signature`);
      });
    } catch (e) {
      const current = (await getTransfer(t.id))!;
      if (current.status !== 'created') return current;
      throw e;
    }

    if (result.state === 'rejected') {
      const reason = rejectionReason(result.error);
      if (!result.hash) {
        // Failed while preparing the transaction (gas estimate, nonce): it was never signed or sent.
        const failed = await transition(t.id, 'created', { status: 'failed', failureReason: reason }, deps.now());
        return failed ?? (await getTransfer(t.id))!;
      }
      if (isCertainRejection(result.error)) {
        // The node rejected it during validation: it never entered the network. The hash is kept as a trace.
        const failed = await transition(t.id, 'pending', { status: 'failed', failureReason: reason }, deps.now());
        return failed ?? (await getTransfer(t.id))!;
      }
      // Another kind of rejection: no certainty it didn't go out; it stays pending and the chain decides.
    }
    // broadcast or unknown: it stays pending and is decided against the chain, never by timeout.
    return advance((await getTransfer(t.id))!, deps);
  });
}

// --------------------------------------------------------------------------- progress

/** Updates a transfer against the chain. Idempotent; never marks it failed because of a delay. */
export async function advanceTransfer(id: string, deps: TransferDeps): Promise<Transfer> {
  const t = await getTransfer(id);
  if (!t) throw new TransferError('not_found', 'Transfer not found', 404);
  return advance(t, deps);
}

async function advance(t: Transfer, deps: TransferDeps): Promise<Transfer> {
  const now = deps.now();
  if (t.status === 'created' && t.expiresAt <= now) {
    return (await transition(t.id, 'created', { status: 'failed', failureReason: EXPIRED }, now)) ?? (await getTransfer(t.id))!;
  }
  if (t.status !== 'pending' || !t.txHash) return t;

  let state: Awaited<ReturnType<TransferDeps['chain']['txStatus']>>;
  try {
    state = await deps.chain.txStatus(t.txHash as Hash);
  } catch {
    return t; // RPC down: retried on the next request
  }
  let next: Transfer | null = null;
  if (state === 'confirmed') next = await transition(t.id, 'pending', { status: 'confirmed' }, now);
  else if (state === 'reverted') next = await transition(t.id, 'pending', { status: 'failed', failureReason: NETWORK_REJECTED }, now);
  else if (state === 'not_found' && now > t.expiresAt + DROP_MARGIN_MS) {
    let used: boolean;
    try {
      used = await deps.chain.authorizationUsed(t.authorization.from, t.authorization.nonce);
    } catch {
      return t; // without being able to confirm it, it stays pending
    }
    // Nonce used: the authorization (fixed destination and amount) already moved the funds.
    next = used
      ? await transition(t.id, 'pending', { status: 'confirmed' }, now)
      : await transition(t.id, 'pending', { status: 'failed', failureReason: 'The transfer was dropped by the network.' }, now);
  } else return t;
  return next ?? (await getTransfer(t.id))!;
}

// --------------------------------------------------------------------------- queries

/** Checks pending transfers against the chain (for one user or all). Never throws. */
export async function reconcileTransfers(userId: string | null, deps: TransferDeps): Promise<void> {
  try {
    const pending = await pendingTransfers(userId);
    await Promise.all(pending.map((t) => advance(t, deps).catch(() => t)));
  } catch {
    // database or RPC down: retried on the next request
  }
}

/** A sender's transfer, updated against the chain. */
export async function getSenderTransfer(sender: Sender, id: string, deps: TransferDeps): Promise<Transfer> {
  const t = await getTransfer(id);
  if (!t || t.senderId !== sender.id) throw new TransferError('not_found', 'Transfer not found', 404);
  return advance(t, deps);
}

/** Transfers where the user is sender or recipient; those still in progress are updated. */
export async function listUserTransfers(userId: string, deps: TransferDeps, limit = 20): Promise<Transfer[]> {
  const list = await listForUser(userId, limit);
  return Promise.all(list.map((t) => (t.status === 'created' || t.status === 'pending' ? advance(t, deps) : t)));
}

/** Current limits and how much the user has left in the last 24 h. */
export async function transferLimits(sender: Sender, deps: TransferDeps) {
  const { min, maxPerDay } = deps.limits();
  const now = deps.now();
  const usage = await withTransaction((tx) => senderUsage(tx, sender.id, now));
  const remaining = maxPerDay > usage.used ? maxPerDay - usage.used : 0n;
  return {
    minUsdc: fmtUsdc(min),
    maxPerDayUsdc: fmtUsdc(maxPerDay),
    usedUsdc: fmtUsdc(usage.used),
    remainingUsdc: fmtUsdc(remaining),
    // When allowance frees up for at least the minimum (null if it already fits).
    retryAt: releaseTimeFor(usage, min, maxPerDay),
  };
}

export type RecentRecipient =
  | { kind: 'usdc'; email: string; lastAmountUsdc: string; lastAt: number }
  | { kind: 'bre-b'; keyValue: string; holderName: string | null; lastAmountUsdc: string; lastAt: number };

/** The user's latest recipients (USDC and Bre-B), without duplicates, newest first. */
export async function recentRecipients(userId: string, limit = 5): Promise<RecentRecipient[]> {
  const [transfers, withdrawals] = await Promise.all([sentWithHash(userId, 30), listWithdrawals(userId, 30)]);
  const all: RecentRecipient[] = [
    ...transfers.map((t) => ({ kind: 'usdc' as const, email: t.recipientEmail, lastAmountUsdc: fmtUsdc(t.amount), lastAt: t.createdAt })),
    ...withdrawals
      // Only those that left the wallet: a withdrawal without a deposit had no real recipient.
      .filter((w) => w.depositTxHash)
      .map((w) => ({ kind: 'bre-b' as const, keyValue: w.keyValue, holderName: w.holderName, lastAmountUsdc: w.amountUsdc, lastAt: w.createdAt })),
  ].sort((a, b) => b.lastAt - a.lastAt);

  const seen = new Set<string>();
  const out: RecentRecipient[] = [];
  for (const r of all) {
    const key = r.kind === 'usdc' ? `usdc:${r.email}` : `bre-b:${r.keyValue.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.length === limit) break;
  }
  return out;
}

// --------------------------------------------------------------------------- helpers

/** A retry with the same key must be the same request (amount and recipient). */
function sameRequest(existing: Transfer, amount: bigint, rawEmail: string): Transfer {
  if (existing.amount !== amount || existing.recipientEmail !== normalizeEmail(rawEmail)) {
    throw new TransferError('idempotency_conflict', 'This transfer was already started with different details', 409);
  }
  return existing;
}

function rejectionReason(error: string): string {
  // No POL for gas (or another treasury problem): not the user's fault.
  if (/insufficient funds/i.test(error)) return 'Transfers are temporarily unavailable.';
  return NETWORK_REJECTED;
}

/** Positive amount with up to 2 decimals, in on-chain units. */
function parseAmount(raw: string): bigint {
  let cents: bigint;
  try {
    cents = toScaled(String(raw ?? '').trim(), 2, 'reject');
  } catch {
    throw new TransferError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  }
  if (cents <= 0n) throw new TransferError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  return cents * 10n ** BigInt(USDC_DECIMALS - 2);
}
