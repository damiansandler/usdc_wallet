import 'server-only';
import type { PoolClient } from 'pg';
import { query } from '@/server/db';
import type { TransferAuthorization } from '@/server/eip3009';

/** Access to the card tables (`db/migrations/007_cards.sql`). */

export type CardAccount = {
  userId: string;
  wallet: string;
  providerAccountId: string;
  fundingSourceId: string | null;
  accessTokenSealed: string;
  accessExpiresAt: number;
  refreshTokenSealed: string;
  cardId: string | null;
  cardLast4: string | null;
  cardExpiry: string | null;
  holderName: string | null;
  nickname: string | null;
  frozen: boolean;
  pinSetAt: number | null;
  createdAt: number;
  updatedAt: number;
};

type AccountRow = {
  user_id: string;
  wallet: string;
  provider_account_id: string;
  funding_source_id: string | null;
  access_token_sealed: string;
  access_expires_at: Date;
  refresh_token_sealed: string;
  card_id: string | null;
  card_last4: string | null;
  card_expiry: string | null;
  holder_name: string | null;
  nickname: string | null;
  frozen: boolean;
  pin_set_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const toAccount = (r: AccountRow): CardAccount => ({
  userId: r.user_id,
  wallet: r.wallet,
  providerAccountId: r.provider_account_id,
  fundingSourceId: r.funding_source_id,
  accessTokenSealed: r.access_token_sealed,
  accessExpiresAt: r.access_expires_at.getTime(),
  refreshTokenSealed: r.refresh_token_sealed,
  cardId: r.card_id,
  cardLast4: r.card_last4,
  cardExpiry: r.card_expiry,
  holderName: r.holder_name,
  nickname: r.nickname,
  frozen: r.frozen,
  pinSetAt: r.pin_set_at?.getTime() ?? null,
  createdAt: r.created_at.getTime(),
  updatedAt: r.updated_at.getTime(),
});

export async function getAccount(userId: string): Promise<CardAccount | null> {
  const [row] = await query<AccountRow>(`SELECT * FROM card_accounts WHERE user_id = $1`, [userId]);
  return row ? toAccount(row) : null;
}

/** Saves a new session. If a row already existed (re-login), it keeps the card and other data. */
export async function saveSession(params: {
  userId: string;
  wallet: string;
  providerAccountId: string;
  accessTokenSealed: string;
  accessExpiresAt: number;
  refreshTokenSealed: string;
  now: number;
}): Promise<CardAccount> {
  const [row] = await query<AccountRow>(
    `INSERT INTO card_accounts (user_id, wallet, provider_account_id, access_token_sealed, access_expires_at, refresh_token_sealed, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
     ON CONFLICT (user_id) DO UPDATE SET
       wallet = EXCLUDED.wallet,
       provider_account_id = EXCLUDED.provider_account_id,
       access_token_sealed = EXCLUDED.access_token_sealed,
       access_expires_at = EXCLUDED.access_expires_at,
       refresh_token_sealed = EXCLUDED.refresh_token_sealed,
       updated_at = EXCLUDED.updated_at
     RETURNING *`,
    [params.userId, params.wallet, params.providerAccountId, params.accessTokenSealed, new Date(params.accessExpiresAt), params.refreshTokenSealed, new Date(params.now)],
  );
  return toAccount(row);
}

type AccountPatch = Partial<{
  accessTokenSealed: string;
  accessExpiresAt: number;
  refreshTokenSealed: string;
  fundingSourceId: string;
  cardId: string;
  cardLast4: string;
  cardExpiry: string;
  holderName: string | null;
  nickname: string | null;
  frozen: boolean;
  pinSetAt: number;
}>;

const ACCOUNT_COLUMNS: Record<keyof AccountPatch, string> = {
  accessTokenSealed: 'access_token_sealed',
  accessExpiresAt: 'access_expires_at',
  refreshTokenSealed: 'refresh_token_sealed',
  fundingSourceId: 'funding_source_id',
  cardId: 'card_id',
  cardLast4: 'card_last4',
  cardExpiry: 'card_expiry',
  holderName: 'holder_name',
  nickname: 'nickname',
  frozen: 'frozen',
  pinSetAt: 'pin_set_at',
};

export async function updateAccount(userId: string, patch: AccountPatch, now: number): Promise<CardAccount> {
  const sets: string[] = [];
  const params: unknown[] = [userId];
  for (const [k, v] of Object.entries(patch) as [keyof AccountPatch, unknown][]) {
    if (v === undefined) continue;
    params.push(k === 'accessExpiresAt' || k === 'pinSetAt' ? new Date(v as number) : v);
    sets.push(`${ACCOUNT_COLUMNS[k]} = $${params.length}`);
  }
  params.push(new Date(now));
  sets.push(`updated_at = $${params.length}`);
  const [row] = await query<AccountRow>(`UPDATE card_accounts SET ${sets.join(', ')} WHERE user_id = $1 RETURNING *`, params);
  return toAccount(row);
}

/** Deletes the stored session (refresh token expired or revoked): the user signs the login again. */
export async function forgetSession(userId: string, now: number) {
  await query(`UPDATE card_accounts SET access_token_sealed = '', refresh_token_sealed = '', access_expires_at = to_timestamp(0), updated_at = $2 WHERE user_id = $1`, [userId, new Date(now)]);
}

// ============================================================================ test payments

export type CardPaymentStatus = 'created' | 'signed' | 'declined' | 'approved' | 'collecting' | 'collected' | 'not_collected' | 'expired';
export type RefundStatus = 'refund_requested' | 'refunding' | 'refunded';

export type CardPayment = {
  id: string;
  userId: string;
  wallet: string;
  merchant: string;
  amount: bigint;
  status: CardPaymentStatus;
  idempotencyKey: string;
  authorization: TransferAuthorization;
  expiresAt: number;
  signature: string | null;
  declineReason: string | null;
  providerReference: string | null;
  txHash: string | null;
  refundStatus: RefundStatus | null;
  refundTxHash: string | null;
  refundedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

type PaymentRow = {
  id: string;
  user_id: string;
  wallet: string;
  merchant: string;
  amount: string;
  status: CardPaymentStatus;
  idempotency_key: string;
  authorization_data: TransferAuthorization;
  expires_at: Date;
  signature: string | null;
  decline_reason: string | null;
  provider_reference: string | null;
  tx_hash: string | null;
  refund_status: RefundStatus | null;
  refund_tx_hash: string | null;
  refunded_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const toPayment = (r: PaymentRow): CardPayment => ({
  id: r.id,
  userId: r.user_id,
  wallet: r.wallet,
  merchant: r.merchant,
  amount: BigInt(r.amount),
  status: r.status,
  idempotencyKey: r.idempotency_key,
  authorization: r.authorization_data,
  expiresAt: r.expires_at.getTime(),
  signature: r.signature,
  declineReason: r.decline_reason,
  providerReference: r.provider_reference,
  txHash: r.tx_hash,
  refundStatus: r.refund_status,
  refundTxHash: r.refund_tx_hash,
  refundedAt: r.refunded_at?.getTime() ?? null,
  createdAt: r.created_at.getTime(),
  updatedAt: r.updated_at.getTime(),
});

export async function insertPayment(db: Pick<PoolClient, 'query'>, p: CardPayment) {
  await db.query(
    `INSERT INTO card_payments (id, user_id, wallet, merchant, amount, status, idempotency_key, authorization_data, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
    [p.id, p.userId, p.wallet, p.merchant, p.amount.toString(), p.status, p.idempotencyKey, JSON.stringify(p.authorization), new Date(p.expiresAt), new Date(p.createdAt)],
  );
}

export async function getPayment(id: string): Promise<CardPayment | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const [row] = await query<PaymentRow>(`SELECT * FROM card_payments WHERE id = $1`, [id]);
  return row ? toPayment(row) : null;
}

export async function findPaymentByKey(db: Pick<PoolClient, 'query'>, userId: string, key: string): Promise<CardPayment | null> {
  const { rows } = await db.query<PaymentRow>(`SELECT * FROM card_payments WHERE user_id = $1 AND idempotency_key = $2`, [userId, key]);
  return rows[0] ? toPayment(rows[0]) : null;
}

export async function listPayments(userId: string, limit = 50): Promise<CardPayment[]> {
  return (await query<PaymentRow>(`SELECT * FROM card_payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, [userId, limit])).map(toPayment);
}

/** Payments that can still change (for one user): in progress or with a refund on the way. */
export async function openPayments(userId: string): Promise<CardPayment[]> {
  return (
    await query<PaymentRow>(
      `SELECT * FROM card_payments WHERE user_id = $1 AND (status IN ('created', 'signed', 'approved', 'collecting') OR refund_status IN ('refund_requested', 'refunding')) ORDER BY created_at`,
      [userId],
    )
  ).map(toPayment);
}

type PaymentPatch = Partial<{
  status: CardPaymentStatus;
  signature: string;
  declineReason: string;
  providerReference: string | null;
  txHash: string;
  refundStatus: RefundStatus | null;
  refundTxHash: string | null;
  refundedAt: number;
}>;

const PAYMENT_COLUMNS: Record<keyof PaymentPatch, string> = {
  status: 'status',
  signature: 'signature',
  declineReason: 'decline_reason',
  providerReference: 'provider_reference',
  txHash: 'tx_hash',
  refundStatus: 'refund_status',
  refundTxHash: 'refund_tx_hash',
  refundedAt: 'refunded_at',
};

/**
 * Conditional change: applied only if the payment is still in `from` (payment or refund state).
 * Returns null if another process changed it first: this way a step never runs twice.
 */
export async function transitionPayment(
  id: string,
  from: { status?: CardPaymentStatus; refundStatus?: RefundStatus | null; refundTxHashNull?: boolean },
  patch: PaymentPatch,
  now: number,
): Promise<CardPayment | null> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const [k, v] of Object.entries(patch) as [keyof PaymentPatch, unknown][]) {
    if (v === undefined) continue;
    params.push(k === 'refundedAt' ? new Date(v as number) : v);
    sets.push(`${PAYMENT_COLUMNS[k]} = $${params.length}`);
  }
  params.push(new Date(now));
  sets.push(`updated_at = $${params.length}`);
  const where = ['id = $1'];
  if (from.status) {
    params.push(from.status);
    where.push(`status = $${params.length}`);
  }
  if (from.refundStatus === null) where.push('refund_status IS NULL');
  else if (from.refundStatus) {
    params.push(from.refundStatus);
    where.push(`refund_status = $${params.length}`);
  }
  if (from.refundTxHashNull) where.push('refund_tx_hash IS NULL');
  const [row] = await query<PaymentRow>(`UPDATE card_payments SET ${sets.join(', ')} WHERE ${where.join(' AND ')} RETURNING *`, params);
  return row ? toPayment(row) : null;
}

/**
 * Unsigned payments that stop holding the "payment in progress" slot: expired ones and, when another
 * payment starts, also those the user abandoned (canceled the signature or changed the amount). They never moved anything.
 */
export async function expireStaleCreated(db: Pick<PoolClient, 'query'>, userId: string, now: number, opts: { all?: boolean } = {}) {
  await db.query(
    `UPDATE card_payments SET status = 'expired', updated_at = $2 WHERE user_id = $1 AND status = 'created' AND ($3 OR expires_at <= $2)`,
    [userId, new Date(now), !!opts.all],
  );
}

/** Payments since `since` that used treasury gas or still can (not the declined nor the never signed ones). */
export async function countPaymentsSince(db: Pick<PoolClient, 'query'>, userId: string, since: number): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM card_payments WHERE user_id = $1 AND created_at > $2 AND (tx_hash IS NOT NULL OR status IN ('signed', 'approved'))`,
    [userId, new Date(since)],
  );
  return rows[0].n;
}

/** Test payments of several users for "Last transactions" (collected, on the way or refunded). */
export async function paymentsForActivity(userId: string, limit: number): Promise<CardPayment[]> {
  return (
    await query<PaymentRow>(
      `SELECT * FROM card_payments WHERE user_id = $1 AND status IN ('approved', 'collecting', 'collected', 'not_collected') ORDER BY created_at DESC LIMIT $2`,
      [userId, limit],
    )
  ).map(toPayment);
}
