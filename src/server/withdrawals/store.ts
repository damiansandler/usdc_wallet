import 'server-only';
import { db } from '@/server/db';
import type { Quote, Recipient } from '@/server/offramp/types';
import type { TransferAuthorization } from './deposit';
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
  idempotencyKey: string;
  depositAddress: string;
  authorization: TransferAuthorization | null;
  depositTxHash: string | null;
  depositSubmittedAt: number | null;
  /** Solo simulador: el depósito on-chain ya se acreditó en la cuenta simulada. */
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

db.exec(`
  CREATE TABLE IF NOT EXISTS withdrawals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS withdrawals_user ON withdrawals (user_id, created_at);
`);

export function insertWithdrawal(w: Withdrawal) {
  db.prepare(`INSERT INTO withdrawals (id, user_id, created_at, status, data) VALUES (?, ?, ?, ?, ?)`).run(
    w.id,
    w.userId,
    w.createdAt,
    w.status,
    JSON.stringify(w),
  );
}

export function getWithdrawal(id: string): Withdrawal | null {
  const row = db.prepare(`SELECT data FROM withdrawals WHERE id = ?`).get(id) as { data: string } | undefined;
  return row ? (JSON.parse(row.data) as Withdrawal) : null;
}

export function updateWithdrawal(id: string, patch: Partial<Withdrawal>): Withdrawal {
  const current = getWithdrawal(id);
  if (!current) throw new Error(`Withdrawal ${id} not found`);
  const next: Withdrawal = { ...current, ...patch, updatedAt: Date.now() };
  db.prepare(`UPDATE withdrawals SET status = ?, data = ? WHERE id = ?`).run(next.status, JSON.stringify(next), id);
  return next;
}

export function listAllWithdrawals(limit = 50): Withdrawal[] {
  return (db.prepare(`SELECT data FROM withdrawals ORDER BY created_at DESC LIMIT ?`).all(limit) as { data: string }[]).map(
    (r) => JSON.parse(r.data) as Withdrawal,
  );
}

export function listWithdrawals(userId: string, limit = 20): Withdrawal[] {
  return (
    db.prepare(`SELECT data FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`).all(userId, limit) as {
      data: string;
    }[]
  ).map((r) => JSON.parse(r.data) as Withdrawal);
}
