import 'server-only';
import type { PoolClient } from 'pg';
import { query } from '@/server/db';
import type { TransferAuthorization } from '@/server/withdrawals/deposit';

/**
 * created   = authorization built, awaiting the user's signature. Counts toward the limit until it expires.
 * pending   = signed, hash saved and broadcast (or uncertain). Counts toward the limit.
 * confirmed = confirmed on chain.
 * failed    = did not go out (rejected, reverted, dropped, insufficient balance or expired). Does not count.
 */
export type TransferStatus = 'created' | 'pending' | 'confirmed' | 'failed';

export type Transfer = {
  id: string;
  senderId: string;
  senderEmail: string | null;
  senderWallet: string;
  recipientId: string;
  recipientEmail: string;
  recipientWallet: string;
  /** USDC on-chain units (6 decimals). */
  amount: bigint;
  status: TransferStatus;
  idempotencyKey: string;
  authorization: TransferAuthorization;
  expiresAt: number;
  txHash: string | null;
  submittedAt: number | null;
  failureReason: string | null;
  createdAt: number;
  updatedAt: number;
};

type Row = {
  id: string;
  sender_id: string;
  sender_email: string | null;
  sender_wallet: string;
  recipient_id: string;
  recipient_email: string;
  recipient_wallet: string;
  amount: string;
  status: TransferStatus;
  idempotency_key: string;
  authorization_data: TransferAuthorization;
  expires_at: Date;
  tx_hash: string | null;
  submitted_at: Date | null;
  failure_reason: string | null;
  created_at: Date;
  updated_at: Date;
};

const toTransfer = (r: Row): Transfer => ({
  id: r.id,
  senderId: r.sender_id,
  senderEmail: r.sender_email,
  senderWallet: r.sender_wallet,
  recipientId: r.recipient_id,
  recipientEmail: r.recipient_email,
  recipientWallet: r.recipient_wallet,
  amount: BigInt(r.amount),
  status: r.status,
  idempotencyKey: r.idempotency_key,
  authorization: r.authorization_data,
  expiresAt: r.expires_at.getTime(),
  txHash: r.tx_hash,
  submittedAt: r.submitted_at?.getTime() ?? null,
  failureReason: r.failure_reason,
  createdAt: r.created_at.getTime(),
  updatedAt: r.updated_at.getTime(),
});

type Db = Pick<PoolClient, 'query'>;

export async function insertTransfer(db: Db, t: Transfer) {
  await db.query(
    `INSERT INTO transfers (id, sender_id, sender_email, sender_wallet, recipient_id, recipient_email, recipient_wallet,
       amount, status, idempotency_key, authorization_data, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)`,
    [
      t.id,
      t.senderId,
      t.senderEmail,
      t.senderWallet,
      t.recipientId,
      t.recipientEmail,
      t.recipientWallet,
      t.amount.toString(),
      t.status,
      t.idempotencyKey,
      t.authorization,
      new Date(t.expiresAt),
      new Date(t.createdAt),
    ],
  );
}

export async function getTransfer(id: string): Promise<Transfer | null> {
  // Avoids the Postgres error (500) for an id that is not a UUID: for the user it "does not exist".
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const [row] = await query<Row>(`SELECT * FROM transfers WHERE id = $1`, [id]);
  return row ? toTransfer(row) : null;
}

export async function findByIdempotencyKey(db: Db, senderId: string, key: string): Promise<Transfer | null> {
  const { rows } = await db.query<Row>(`SELECT * FROM transfers WHERE sender_id = $1 AND idempotency_key = $2`, [senderId, key]);
  return rows[0] ? toTransfer(rows[0]) : null;
}

/**
 * Updates a transfer only if it is still in `fromStatus`. Returns null if another process already changed it:
 * that way no transition overwrites another (for example, expiring a transfer that is being broadcast).
 */
export async function transition(
  id: string,
  fromStatus: TransferStatus,
  patch: { status?: TransferStatus; txHash?: string | null; submittedAt?: number; failureReason?: string | null },
  now: number,
): Promise<Transfer | null> {
  const [row] = await query<Row>(
    `UPDATE transfers
     SET status = COALESCE($3, status),
         tx_hash = CASE WHEN $4::boolean THEN $5 ELSE tx_hash END,
         submitted_at = COALESCE($6, submitted_at),
         failure_reason = CASE WHEN $7::boolean THEN $8 ELSE failure_reason END,
         updated_at = $9
     WHERE id = $1 AND status = $2
     RETURNING *`,
    [
      id,
      fromStatus,
      patch.status ?? null,
      'txHash' in patch,
      patch.txHash ?? null,
      patch.submittedAt ? new Date(patch.submittedAt) : null,
      'failureReason' in patch,
      patch.failureReason ?? null,
      new Date(now),
    ],
  );
  return row ? toTransfer(row) : null;
}

/**
 * What the user sent (or has in flight) in the last 24 h: pending, confirmed and the
 * `created` ones whose authorization can still be signed. Each with the moment it stops
 * counting (24 h later, or at expiry if it was never signed).
 */
export async function senderUsage(db: Db, senderId: string, now: number) {
  const { rows } = await db.query<{ amount: string; created_at: Date; expires_at: Date; status: TransferStatus }>(
    `SELECT amount, created_at, expires_at, status FROM transfers
     WHERE sender_id = $1 AND created_at > $2
       AND (status IN ('pending', 'confirmed') OR (status = 'created' AND expires_at > $3))`,
    [senderId, new Date(now - DAY_MS), new Date(now)],
  );
  const entries = rows
    .map((r) => {
      const dayLater = r.created_at.getTime() + DAY_MS;
      return { amount: BigInt(r.amount), releaseAt: r.status === 'created' ? Math.min(r.expires_at.getTime(), dayLater) : dayLater };
    })
    .sort((a, b) => a.releaseAt - b.releaseAt);
  const used = entries.reduce((sum, e) => sum + e.amount, 0n);
  return { used, entries };
}

/** When enough allowance frees up to send `amount` (null if it already fits or never would). */
export function releaseTimeFor(usage: Awaited<ReturnType<typeof senderUsage>>, amount: bigint, maxPerDay: bigint): number | null {
  if (amount > maxPerDay) return null;
  let used = usage.used;
  if (used + amount <= maxPerDay) return null;
  for (const e of usage.entries) {
    used -= e.amount;
    if (used + amount <= maxPerDay) return e.releaseAt;
  }
  return null;
}

/** Pending transfers (with a hash) to verify against the chain; for one user (sender or recipient) or all. */
export async function pendingTransfers(userId: string | null, limit = 50): Promise<Transfer[]> {
  const rows = userId
    ? await query<Row>(
        `SELECT * FROM transfers WHERE status = 'pending' AND (sender_id = $1 OR recipient_id = $1) ORDER BY created_at LIMIT $2`,
        [userId, limit],
      )
    : await query<Row>(`SELECT * FROM transfers WHERE status = 'pending' ORDER BY created_at LIMIT $1`, [limit]);
  return rows.map(toTransfer);
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Transfers the user should see in their activity, newest first:
 * as sender, those they signed; as recipient, those that went out to the chain and did not fail.
 * Filtered in the query so abandoned (unsigned) transfers don't push out the real ones.
 */
export async function listForUser(userId: string, limit: number): Promise<Transfer[]> {
  return (
    await query<Row>(
      `SELECT * FROM transfers
       WHERE (sender_id = $1 AND submitted_at IS NOT NULL)
          OR (recipient_id = $1 AND tx_hash IS NOT NULL AND status <> 'failed')
       ORDER BY created_at DESC LIMIT $2`,
      [userId, limit],
    )
  ).map(toTransfer);
}

/** The user's transfers that already went out to the chain (with a hash) and did not fail. */
export async function sentWithHash(senderId: string, limit: number): Promise<Transfer[]> {
  return (
    await query<Row>(
      `SELECT * FROM transfers WHERE sender_id = $1 AND tx_hash IS NOT NULL AND status <> 'failed' ORDER BY created_at DESC LIMIT $2`,
      [senderId, limit],
    )
  ).map(toTransfer);
}

export async function pendingOfSender(senderId: string): Promise<Transfer[]> {
  return (await query<Row>(`SELECT * FROM transfers WHERE sender_id = $1 AND status = 'pending'`, [senderId])).map(toTransfer);
}
