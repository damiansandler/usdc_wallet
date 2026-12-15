import 'server-only';
import type { PoolClient } from 'pg';
import { query } from '@/server/db';

export type PurchaseStatus =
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

export type ForwardStatus = 'none' | 'pending' | 'confirmed' | 'failed';

export type PurchaseFees = {
  cardCents: number;
  chargebackProtectionCents: number;
  gasCents: number;
  networkCents: number;
  fxCents: number;
  totalFeesCents: number;
};

export type Purchase = {
  id: string;
  userId: string;
  email: string | null;
  walletAddress: string;
  /** USDC on-chain units (6 decimals). */
  amount: bigint;
  totalCents: number;
  fees: PurchaseFees;
  status: PurchaseStatus;
  coinflowPaymentId: string | null;
  settleTxHash: string | null;
  forwardStatus: ForwardStatus;
  forwardTxHash: string | null;
  forwardStartedAt: number | null;
  forwardAttempts: number;
  failureCategory: string | null;
  failureMessage: string | null;
  notice: string | null;
  paidAt: number | null;
  depositedAt: number | null;
  coinflowCheckedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

type Row = {
  id: string;
  user_id: string;
  email: string | null;
  wallet_address: string;
  amount: string;
  total_cents: number;
  fees: PurchaseFees;
  status: PurchaseStatus;
  coinflow_payment_id: string | null;
  settle_tx_hash: string | null;
  forward_status: ForwardStatus;
  forward_tx_hash: string | null;
  forward_started_at: Date | null;
  forward_attempts: number;
  failure_category: string | null;
  failure_message: string | null;
  notice: string | null;
  paid_at: Date | null;
  deposited_at: Date | null;
  coinflow_checked_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const ms = (d: Date | null) => (d ? d.getTime() : null);

function fromRow(r: Row): Purchase {
  return {
    id: r.id,
    userId: r.user_id,
    email: r.email,
    walletAddress: r.wallet_address,
    amount: BigInt(r.amount),
    totalCents: r.total_cents,
    fees: r.fees,
    status: r.status,
    coinflowPaymentId: r.coinflow_payment_id,
    settleTxHash: r.settle_tx_hash,
    forwardStatus: r.forward_status,
    forwardTxHash: r.forward_tx_hash,
    forwardStartedAt: ms(r.forward_started_at),
    forwardAttempts: r.forward_attempts,
    failureCategory: r.failure_category,
    failureMessage: r.failure_message,
    notice: r.notice,
    paidAt: ms(r.paid_at),
    depositedAt: ms(r.deposited_at),
    coinflowCheckedAt: ms(r.coinflow_checked_at),
    createdAt: r.created_at.getTime(),
    updatedAt: r.updated_at.getTime(),
  };
}

const isUuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

export async function insertPurchase(db: Pick<PoolClient, 'query'>, p: Purchase) {
  await db.query(
    `INSERT INTO purchases (id, user_id, email, wallet_address, amount, total_cents, fees, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
    [p.id, p.userId, p.email, p.walletAddress, p.amount.toString(), p.totalCents, JSON.stringify(p.fees), p.status, new Date(p.createdAt)],
  );
}

export async function getPurchase(id: string): Promise<Purchase | null> {
  if (!isUuid(id)) return null;
  const [row] = await query<Row>(`SELECT * FROM purchases WHERE id = $1`, [id]);
  return row ? fromRow(row) : null;
}

export async function getPurchaseByPaymentId(paymentId: string): Promise<Purchase | null> {
  const [row] = await query<Row>(`SELECT * FROM purchases WHERE coinflow_payment_id = $1`, [paymentId]);
  return row ? fromRow(row) : null;
}

const COLUMNS: Partial<Record<keyof Purchase, string>> = {
  status: 'status',
  coinflowPaymentId: 'coinflow_payment_id',
  settleTxHash: 'settle_tx_hash',
  forwardStatus: 'forward_status',
  forwardTxHash: 'forward_tx_hash',
  forwardStartedAt: 'forward_started_at',
  failureCategory: 'failure_category',
  failureMessage: 'failure_message',
  notice: 'notice',
  paidAt: 'paid_at',
  depositedAt: 'deposited_at',
  coinflowCheckedAt: 'coinflow_checked_at',
};
const TIME_FIELDS = new Set<keyof Purchase>(['forwardStartedAt', 'paidAt', 'depositedAt', 'coinflowCheckedAt']);

/** Updates the given fields. */
export async function updatePurchase(id: string, patch: Partial<Purchase>, now: number): Promise<Purchase> {
  const sets: string[] = [];
  const values: unknown[] = [id];
  for (const [key, value] of Object.entries(patch) as [keyof Purchase, unknown][]) {
    const col = COLUMNS[key];
    if (!col) throw new Error(`Field ${key} is not updatable`);
    values.push(TIME_FIELDS.has(key) && typeof value === 'number' ? new Date(value) : value);
    sets.push(`${col} = $${values.length}`);
  }
  values.push(new Date(now));
  sets.push(`updated_at = $${values.length}`);
  const [row] = await query<Row>(`UPDATE purchases SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, values);
  if (!row) throw new Error(`Purchase ${id} not found`);
  return fromRow(row);
}

/**
 * Links the Coinflow payment to the purchase, only if it doesn't have one yet. The UNIQUE constraint on
 * `coinflow_payment_id` prevents the same payment from ending up in two purchases.
 */
export async function bindPaymentId(id: string, paymentId: string, now: number): Promise<boolean> {
  try {
    const rows = await query(
      `UPDATE purchases SET coinflow_payment_id = $2, updated_at = $3 WHERE id = $1 AND coinflow_payment_id IS NULL RETURNING id`,
      [id, paymentId, new Date(now)],
    );
    return rows.length === 1;
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return false; // payment already used in another purchase
    throw e;
  }
}

/**
 * Reserves the forward: moves to `pending` only if there is no other in progress or confirmed. It is a single
 * conditional statement, so two processes can't reserve it at once (criterion 15).
 */
export async function claimForward(id: string, now: number): Promise<Purchase | null> {
  const [row] = await query<Row>(
    `UPDATE purchases
     SET forward_status = 'pending', forward_attempts = forward_attempts + 1, forward_started_at = $2,
         forward_tx_hash = NULL, status = CASE WHEN status = 'delayed' THEN status ELSE 'forwarding' END, updated_at = $2
     WHERE id = $1 AND forward_status IN ('none', 'failed') AND status IN ('paid', 'forwarding', 'delayed')
     RETURNING *`,
    [id, new Date(now)],
  );
  return row ? fromRow(row) : null;
}

/**
 * Saves the forward hash only if it is still the reserved attempt (`attempt`) and has no hash.
 * If another process already released and re-reserved it, nothing is updated and the caller must not broadcast.
 */
export async function saveForwardHash(id: string, attempt: number, hash: string, now: number): Promise<boolean> {
  const rows = await query(
    `UPDATE purchases SET forward_tx_hash = $3, updated_at = $4
     WHERE id = $1 AND forward_attempts = $2 AND forward_status = 'pending' AND forward_tx_hash IS NULL
     RETURNING id`,
    [id, attempt, hash, new Date(now)],
  );
  return rows.length === 1;
}

/** Deletes a purchase that never had a payment link (nothing moved). */
export async function deleteUnpaidPurchase(id: string) {
  await query(`DELETE FROM purchases WHERE id = $1 AND status = 'created' AND coinflow_payment_id IS NULL`, [id]);
}

/** States that count toward the 24 h cap (specs/001-add-funds/spec.md, Business rules). */
export const COUNTS_FOR_LIMIT: PurchaseStatus[] = ['processing', 'in_review', 'paid', 'forwarding', 'deposited', 'delayed'];

/**
 * What was bought in the last 24 h. `created` purchases whose payment link is still valid also count
 * (`linkTtlMs`): otherwise someone could open several links and pay them all above the cap.
 */
export async function usedLast24h(db: Pick<PoolClient, 'query'>, userId: string, now: number, linkTtlMs: number): Promise<bigint> {
  const { rows } = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM purchases
     WHERE user_id = $1 AND created_at > $3
       AND (status = ANY($2) OR (status = 'created' AND created_at > $4))`,
    [userId, COUNTS_FOR_LIMIT, new Date(now - 24 * 60 * 60 * 1000), new Date(now - linkTtlMs)],
  );
  return BigInt(rows[0].total);
}

export async function listUserPurchases(userId: string, limit = 20): Promise<Purchase[]> {
  return (
    await query<Row>(`SELECT * FROM purchases WHERE user_id = $1 AND status <> 'created' ORDER BY created_at DESC LIMIT $2`, [userId, limit])
  ).map(fromRow);
}

/**
 * The user's open purchases. Paid ones come first and have no age limit: the card was charged, so they're
 * followed until the USDC is delivered. Unpaid checkouts only count while they're recent (they may have a
 * payment nobody told us about).
 */
export async function openUserPurchases(userId: string, now: number, limit = 10): Promise<Purchase[]> {
  return (
    await query<Row>(
      `SELECT * FROM purchases
       WHERE user_id = $1 AND status NOT IN ('deposited', 'failed', 'refunded', 'charged_back') AND (status <> 'created' OR created_at > $2)
       ORDER BY (status = 'created'), created_at DESC LIMIT $3`,
      [userId, new Date(now - 24 * 60 * 60 * 1000), limit],
    )
  ).map(fromRow);
}

/** Records a webhook. Returns false if it was already received (same payment and event). */
export async function recordWebhookEvent(e: { dedupeKey: string; eventType: string; paymentId: string; purchaseId: string | null }) {
  const rows = await query(
    `INSERT INTO coinflow_webhook_events (dedupe_key, event_type, payment_id, purchase_id)
     VALUES ($1, $2, $3, $4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
    [e.dedupeKey, e.eventType, e.paymentId, e.purchaseId && isUuid(e.purchaseId) ? e.purchaseId : null],
  );
  return rows.length === 1;
}
