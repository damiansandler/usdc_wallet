import 'server-only';
import type { PoolClient } from 'pg';
import { query } from '@/server/db';
import type { TransferAuthorization } from '@/server/withdrawals/deposit';

/** Mexico withdrawal states (spec 003, "Withdrawal states"). */
export type MxStatus = 'created' | 'awaiting_signature' | 'sending' | 'processing' | 'on_hold' | 'completed' | 'refunded' | 'failed' | 'cancelled';
export type CancelReason = 'closed' | 'not_signed' | 'expired';

/** In progress: they block a new withdrawal by the same user. */
export const ACTIVE: MxStatus[] = ['created', 'awaiting_signature', 'sending', 'processing', 'on_hold'];

export type MxWithdrawal = {
  id: string;
  userId: string;
  userWallet: string;
  /** USDC on-chain units (6 decimals). */
  amount: bigint;
  status: MxStatus;
  idempotencyKey: string;
  bridge: boolean;
  transakOrderId: string | null;
  depositAddress: string | null;
  authorization: TransferAuthorization | null;
  authExpiresAt: number | null;
  depositTxHash: string | null;
  depositSubmittedAt: number | null;
  bridgeTxHash: string | null;
  bridgeSentAt: number | null;
  quoteRate: string | null;
  quoteFeeCents: bigint | null;
  quoteReceiveCents: bigint | null;
  finalRate: string | null;
  finalFeeCents: bigint | null;
  finalReceiveCents: bigint | null;
  cardLast4: string | null;
  providerStatus: string | null;
  notice: string | null;
  failureReason: string | null;
  cancelReason: CancelReason | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
};

type Row = Record<string, unknown> & { created_at: Date; updated_at: Date };

const big = (v: unknown) => (v === null || v === undefined ? null : BigInt(v as string));
const ms = (v: unknown) => (v instanceof Date ? v.getTime() : null);

function toWithdrawal(r: Row): MxWithdrawal {
  return {
    id: r.id as string,
    userId: r.user_id as string,
    userWallet: r.user_wallet as string,
    amount: BigInt(r.amount as string),
    status: r.status as MxStatus,
    idempotencyKey: r.idempotency_key as string,
    bridge: r.bridge as boolean,
    transakOrderId: (r.transak_order_id as string) ?? null,
    depositAddress: (r.deposit_address as string) ?? null,
    authorization: (r.authorization_data as TransferAuthorization) ?? null,
    authExpiresAt: ms(r.auth_expires_at),
    depositTxHash: (r.deposit_tx_hash as string) ?? null,
    depositSubmittedAt: ms(r.deposit_submitted_at),
    bridgeTxHash: (r.bridge_tx_hash as string) ?? null,
    bridgeSentAt: ms(r.bridge_sent_at),
    quoteRate: (r.quote_rate as string) ?? null,
    quoteFeeCents: big(r.quote_fee_cents),
    quoteReceiveCents: big(r.quote_receive_cents),
    finalRate: (r.final_rate as string) ?? null,
    finalFeeCents: big(r.final_fee_cents),
    finalReceiveCents: big(r.final_receive_cents),
    cardLast4: (r.card_last4 as string) ?? null,
    providerStatus: (r.provider_status as string) ?? null,
    notice: (r.notice as string) ?? null,
    failureReason: (r.failure_reason as string) ?? null,
    cancelReason: (r.cancel_reason as CancelReason) ?? null,
    createdAt: r.created_at.getTime(),
    updatedAt: r.updated_at.getTime(),
    completedAt: ms(r.completed_at),
  };
}

type Db = Pick<PoolClient, 'query'>;

export async function insertMxWithdrawal(db: Db, w: { id: string; userId: string; userWallet: string; amount: bigint; idempotencyKey: string; bridge: boolean; now: number }) {
  await db.query(
    `INSERT INTO mx_withdrawals (id, user_id, user_wallet, amount, status, idempotency_key, bridge, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'created', $5, $6, $7, $7)`,
    [w.id, w.userId, w.userWallet, w.amount.toString(), w.idempotencyKey, w.bridge, new Date(w.now)],
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getMxWithdrawal(id: string): Promise<MxWithdrawal | null> {
  // An id that is not a UUID means "does not exist" (avoids the Postgres error).
  if (!UUID.test(id)) return null;
  const [row] = await query<Row>(`SELECT * FROM mx_withdrawals WHERE id = $1`, [id]);
  return row ? toWithdrawal(row) : null;
}

export async function findByKey(db: Db, userId: string, key: string): Promise<MxWithdrawal | null> {
  const { rows } = await db.query<Row>(`SELECT * FROM mx_withdrawals WHERE user_id = $1 AND idempotency_key = $2`, [userId, key]);
  return rows[0] ? toWithdrawal(rows[0]) : null;
}

export async function activeOfUser(db: Db, userId: string): Promise<MxWithdrawal | null> {
  const { rows } = await db.query<Row>(`SELECT * FROM mx_withdrawals WHERE user_id = $1 AND status = ANY($2) ORDER BY created_at DESC LIMIT 1`, [userId, ACTIVE]);
  return rows[0] ? toWithdrawal(rows[0]) : null;
}

/** Columns a transition may change (closed list: no SQL built from client data). */
const COLUMNS = {
  status: 'status',
  transakOrderId: 'transak_order_id',
  depositAddress: 'deposit_address',
  authorization: 'authorization_data',
  authExpiresAt: 'auth_expires_at',
  depositTxHash: 'deposit_tx_hash',
  depositSubmittedAt: 'deposit_submitted_at',
  bridgeTxHash: 'bridge_tx_hash',
  bridgeSentAt: 'bridge_sent_at',
  quoteRate: 'quote_rate',
  quoteFeeCents: 'quote_fee_cents',
  quoteReceiveCents: 'quote_receive_cents',
  finalRate: 'final_rate',
  finalFeeCents: 'final_fee_cents',
  finalReceiveCents: 'final_receive_cents',
  cardLast4: 'card_last4',
  providerStatus: 'provider_status',
  notice: 'notice',
  failureReason: 'failure_reason',
  cancelReason: 'cancel_reason',
  completedAt: 'completed_at',
} as const;
export type Patch = Partial<{ [K in keyof typeof COLUMNS]: MxWithdrawal[K] }>;

function toDb(key: keyof typeof COLUMNS, v: unknown) {
  if (v === null || v === undefined) return null;
  if (key === 'authExpiresAt' || key === 'depositSubmittedAt' || key === 'bridgeSentAt' || key === 'completedAt') return new Date(v as number);
  if (typeof v === 'bigint') return v.toString();
  return v;
}

/**
 * Updates a withdrawal only if it is still in `from` (and, if requested, with `bridge_tx_hash` equal to `bridgeTxHash`).
 * Returns null if another process already changed it: no transition overwrites another.
 */
export async function transition(
  id: string,
  from: MxStatus,
  patch: Patch,
  now: number,
  guard: { bridgeTxHash?: string | null } = {},
): Promise<MxWithdrawal | null> {
  const sets: string[] = [];
  const params: unknown[] = [id, from, new Date(now)];
  for (const [k, v] of Object.entries(patch) as [keyof typeof COLUMNS, unknown][]) {
    params.push(toDb(k, v));
    sets.push(`${COLUMNS[k]} = $${params.length}`);
  }
  let where = 'id = $1 AND status = $2';
  if ('bridgeTxHash' in guard) {
    if (guard.bridgeTxHash === null) where += ' AND bridge_tx_hash IS NULL';
    else {
      params.push(guard.bridgeTxHash);
      where += ` AND bridge_tx_hash = $${params.length}`;
    }
  }
  const [row] = await query<Row>(`UPDATE mx_withdrawals SET ${[...sets, 'updated_at = $3'].join(', ')} WHERE ${where} RETURNING *`, params);
  return row ? toWithdrawal(row) : null;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** What was withdrawn or is in progress in the last 24 h (canceled, failed and returned ones do not count). */
export async function usageOf(db: Db, userId: string, now: number): Promise<bigint> {
  const { rows } = await db.query<{ total: string | null }>(
    `SELECT SUM(amount)::text AS total FROM mx_withdrawals
     WHERE user_id = $1 AND created_at > $2 AND status NOT IN ('cancelled', 'failed', 'refunded')`,
    [userId, new Date(now - DAY_MS)],
  );
  return BigInt(rows[0]?.total ?? '0');
}

/** true if the user has ever handed USDC to Transak (Transak already has their data). */
export async function hasDeliveredBefore(userId: string): Promise<boolean> {
  const rows = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM mx_withdrawals WHERE user_id = $1 AND status IN ('processing', 'on_hold', 'completed', 'refunded')`,
    [userId],
  );
  return rows[0]?.n !== '0';
}

/** Withdrawals whose USDC left the wallet (the ones shown in activity), newest first. */
export async function listSent(userId: string, limit: number): Promise<MxWithdrawal[]> {
  return (await query<Row>(`SELECT * FROM mx_withdrawals WHERE user_id = $1 AND deposit_tx_hash IS NOT NULL ORDER BY created_at DESC LIMIT $2`, [userId, limit])).map(toWithdrawal);
}

/** In-progress withdrawals of a user (or of everyone) to refresh them on read. */
export async function inProgress(userId: string | null, limit = 50): Promise<MxWithdrawal[]> {
  const rows = userId
    ? await query<Row>(`SELECT * FROM mx_withdrawals WHERE user_id = $1 AND status = ANY($2) ORDER BY created_at LIMIT $3`, [userId, ACTIVE, limit])
    : await query<Row>(`SELECT * FROM mx_withdrawals WHERE status = ANY($1) ORDER BY created_at LIMIT $2`, [ACTIVE, limit]);
  return rows.map(toWithdrawal);
}
