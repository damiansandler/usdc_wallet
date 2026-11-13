import 'server-only';
import type { PoolClient } from 'pg';
import { query } from '@/server/db';
import type { TransferAuthorization } from '@/server/withdrawals/deposit';

/**
 * created   = autorización armada, esperando la firma del usuario. Cuenta para el límite hasta que vence.
 * pending   = firmada, hash guardado y transmitida (o en duda). Cuenta para el límite.
 * confirmed = confirmada en la red.
 * failed    = no salió (rechazada, revertida, descartada, sin saldo o vencida). No cuenta.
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
  /** Unidades on-chain de USDC (6 decimales). */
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
  // Evita el error de Postgres (500) con un id que no es UUID: para el usuario es "no existe".
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const [row] = await query<Row>(`SELECT * FROM transfers WHERE id = $1`, [id]);
  return row ? toTransfer(row) : null;
}

export async function findByIdempotencyKey(db: Db, senderId: string, key: string): Promise<Transfer | null> {
  const { rows } = await db.query<Row>(`SELECT * FROM transfers WHERE sender_id = $1 AND idempotency_key = $2`, [senderId, key]);
  return rows[0] ? toTransfer(rows[0]) : null;
}

/**
 * Actualiza un envío solo si sigue en `fromStatus`. Devuelve null si otro proceso ya lo cambió:
 * así ninguna transición pisa a otra (por ejemplo, vencer un envío que se está transmitiendo).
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
 * Lo enviado (o en curso) por el usuario en las últimas 24 h: pendientes, confirmados y los
 * `created` cuya autorización todavía se puede firmar. Cada uno con el momento en que deja de
 * contar (24 h después, o al vencer si nunca se firmó).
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

/** Cuándo se libera cupo suficiente para enviar `amount` (null si ya alcanza o nunca alcanzaría). */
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

/** Envíos pendientes (con hash) para verificarlos contra la red; de un usuario (emisor o destinatario) o de todos. */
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
 * Envíos que el usuario tiene que ver en sus movimientos, del más nuevo al más viejo:
 * como emisor, los que llegó a firmar; como destinatario, los que salieron a la red y no fallaron.
 * Se filtra en la consulta para que envíos abandonados (sin firmar) no desplacen a los reales.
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

/** Envíos del usuario que ya salieron a la red (con hash) y no fallaron. */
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
