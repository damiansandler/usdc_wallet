import 'server-only';
import { query } from '@/server/db';
import type { Quote, Recipient } from '@/server/offramp/types';
import type { TransferAuthorization } from '@/server/eip3009';
import type { WithdrawalStatus } from './status';

export type Withdrawal = {
  id: string;
  userId: string;
  email: string | null;
  walletAddress: string;
  amountUsdc: string;
  rail: 'bre-b';
  keyValue: string;
  holderName: string | null;
  recipient: Recipient;
  quote: Extract<Quote, { ok: true }>;
  status: WithdrawalStatus;
  providerPayoutId: string | null;
  /** Key sent to the payout provider. */
  idempotencyKey: string;
  /** The client's key for this attempt. Missing in cash-outs from before migration 009. */
  clientKey?: string;
  depositAddress: string;
  authorization: TransferAuthorization | null;
  depositTxHash: string | null;
  depositSubmittedAt: number | null;
  /** Simulator only: the on-chain deposit was already credited to the simulated account. */
  depositCredited: boolean;
  providerBalanceBefore: string | null;
  fiatStatus: string | null;
  copAmount: string | null;
  exchangeRate: string | null;
  sandbox: boolean;
  notice: string | null;
  failureReason: string | null;
  createdAt: number;
  updatedAt: number;
};

// The whole withdrawal is stored in `data` (JSONB); the columns are for filtering and sorting.

export async function insertWithdrawal(w: Withdrawal) {
  await query(
    `INSERT INTO withdrawals (id, user_id, status, created_at, updated_at, data) VALUES ($1, $2, $3, $4, $5, $6)`,
    [w.id, w.userId, w.status, new Date(w.createdAt), new Date(w.updatedAt), w],
  );
}

export async function getWithdrawal(id: string): Promise<Withdrawal | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null; // avoids a Postgres error on an invalid UUID
  const [row] = await query<{ data: Withdrawal }>(`SELECT data FROM withdrawals WHERE id = $1`, [id]);
  return row?.data ?? null;
}

export async function findByClientKey(userId: string, clientKey: string): Promise<Withdrawal | null> {
  const [row] = await query<{ data: Withdrawal }>(`SELECT data FROM withdrawals WHERE user_id = $1 AND data->>'clientKey' = $2`, [userId, clientKey]);
  return row?.data ?? null;
}

/** Updates withdrawal fields atomically (JSONB merge in a single statement). */
export async function updateWithdrawal(id: string, patch: Partial<Withdrawal>): Promise<Withdrawal> {
  const updatedAt = Date.now();
  const next = { ...patch, updatedAt };
  const [row] = await query<{ data: Withdrawal }>(
    `UPDATE withdrawals
     SET data = data || $2::jsonb,
         status = COALESCE($3, status),
         updated_at = $4
     WHERE id = $1
     RETURNING data`,
    [id, JSON.stringify(next), patch.status ?? null, new Date(updatedAt)],
  );
  if (!row) throw new Error(`Withdrawal ${id} not found`);
  return row.data;
}

export async function listWithdrawals(userId: string, limit = 20): Promise<Withdrawal[]> {
  return (await query<{ data: Withdrawal }>(`SELECT data FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, [userId, limit])).map(
    (r) => r.data,
  );
}

/** The ones whose USDC left the wallet (or may have), newest first: what counts as activity. */
export async function listSent(userId: string, limit: number): Promise<Withdrawal[]> {
  return (
    await query<{ data: Withdrawal }>(
      `SELECT data FROM withdrawals WHERE user_id = $1 AND deposit_tx_hash IS NOT NULL ORDER BY created_at DESC LIMIT $2`,
      [userId, limit],
    )
  ).map((r) => r.data);
}

/** The ones that can still change, those already sent first: newer unsigned ones must not stop them from advancing. */
export async function listOpen(userId: string, limit = 50): Promise<Withdrawal[]> {
  return (
    await query<{ data: Withdrawal }>(
      `SELECT data FROM withdrawals WHERE user_id = $1 AND status NOT IN ('completed', 'failed')
       ORDER BY deposit_tx_hash IS NULL, created_at DESC LIMIT $2`,
      [userId, limit],
    )
  ).map((r) => r.data);
}

export async function listAllWithdrawals(limit = 50): Promise<Withdrawal[]> {
  return (await query<{ data: Withdrawal }>(`SELECT data FROM withdrawals ORDER BY created_at DESC LIMIT $1`, [limit])).map((r) => r.data);
}
