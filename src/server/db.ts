import 'server-only';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// SQLite local para el prototipo. En un hosting serverless habría que pasar a Postgres.
// APP_DB_PATH permite usar otra base (ej. en tests).
const DB_PATH = process.env.APP_DB_PATH || path.join(process.cwd(), 'data', 'app.db');

/**
 * pending   = firmada y transmitida (o en duda), esperando confirmación. Cuenta para el límite.
 * confirmed = confirmada en la red.
 * failed    = rechazada, revertida o descartada por la red. No cuenta para el límite.
 */
export type DripStatus = 'pending' | 'confirmed' | 'failed';

export type Drip = {
  id: number;
  user_id: string;
  email: string | null;
  address: string;
  amount: string; // unidades mínimas de USDC (6 decimales), como string
  tx_hash: string | null;
  status: DripStatus;
  error: string | null;
  created_at: number; // ms
};

const globalForDb = globalThis as unknown as { __db?: DatabaseSync };

function open(): DatabaseSync {
  if (DB_PATH !== ':memory:') mkdirSync(path.dirname(DB_PATH), { recursive: true });
  // timeout: si otro proceso (ej. workers del build) tiene la base tomada, espera en vez de fallar.
  const db = new DatabaseSync(DB_PATH, { timeout: 10_000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS drips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      email TEXT,
      address TEXT NOT NULL,
      amount TEXT NOT NULL,
      tx_hash TEXT,
      status TEXT NOT NULL,
      error TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS drips_user_time ON drips (user_id, created_at);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- Migración: el estado 'sent' viejo pasa a 'pending' y se reconcilia contra la red.
    UPDATE drips SET status = 'pending' WHERE status = 'sent';
  `);
  return db;
}

export const db = (globalForDb.__db ??= open());

const DAY_MS = 24 * 60 * 60 * 1000;

/** Suma de lo enviado (o en curso) al usuario en las últimas 24 h y fecha del último pedido. */
export function userUsage(userId: string, now = Date.now()) {
  const rows = db
    .prepare(`SELECT amount, created_at FROM drips WHERE user_id = ? AND status != 'failed' AND created_at > ? ORDER BY created_at ASC`)
    .all(userId, now - DAY_MS) as { amount: string; created_at: number }[];
  const used = rows.reduce((sum, r) => sum + BigInt(r.amount), 0n);
  return { used, rows, last: rows.at(-1)?.created_at ?? null };
}

/**
 * Chequea límites y reserva el envío en una sola transacción (SQLite es síncrono,
 * así que dos pedidos simultáneos no pueden pasar el límite a la vez).
 */
export function reserveDrip(params: {
  userId: string;
  email: string | null;
  address: string;
  amount: bigint;
  maxPerDay: bigint;
  minSecondsBetween: number;
}): { ok: true; id: number } | { ok: false; reason: 'paused' | 'cooldown' | 'limit'; retryAt: number } {
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (isPaused()) {
      db.exec('ROLLBACK');
      return { ok: false, reason: 'paused', retryAt: now };
    }
    const { used, rows, last } = userUsage(params.userId, now);
    if (last && now - last < params.minSecondsBetween * 1000) {
      db.exec('ROLLBACK');
      return { ok: false, reason: 'cooldown', retryAt: last + params.minSecondsBetween * 1000 };
    }
    if (used + params.amount > params.maxPerDay) {
      // Se libera cupo cuando el envío más viejo de la ventana cumple 24 h.
      db.exec('ROLLBACK');
      return { ok: false, reason: 'limit', retryAt: (rows[0]?.created_at ?? now) + DAY_MS };
    }
    const res = db
      .prepare(`INSERT INTO drips (user_id, email, address, amount, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`)
      .run(params.userId, params.email, params.address, params.amount.toString(), now);
    db.exec('COMMIT');
    return { ok: true, id: Number(res.lastInsertRowid) };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function markDrip(id: number, update: { status: DripStatus; tx_hash?: string; error?: string }) {
  db.prepare(`UPDATE drips SET status = ?, tx_hash = COALESCE(?, tx_hash), error = ? WHERE id = ?`).run(
    update.status,
    update.tx_hash ?? null,
    update.error ?? null,
    id,
  );
}

/** Envíos pendientes con hash, para verificarlos contra la red. */
export function pendingDrips(userId?: string, limit = 20): Drip[] {
  return (
    userId
      ? db.prepare(`SELECT * FROM drips WHERE status = 'pending' AND tx_hash IS NOT NULL AND user_id = ? ORDER BY created_at LIMIT ?`).all(userId, limit)
      : db.prepare(`SELECT * FROM drips WHERE status = 'pending' AND tx_hash IS NOT NULL ORDER BY created_at LIMIT ?`).all(limit)
  ) as Drip[];
}

/** Envíos del faucet a un usuario, del más nuevo al más viejo. */
export function userDrips(userId: string, limit = 20): Drip[] {
  return db.prepare(`SELECT * FROM drips WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`).all(userId, limit) as Drip[];
}

export function recentDrips(limit = 50): Drip[] {
  return db.prepare(`SELECT * FROM drips ORDER BY created_at DESC LIMIT ?`).all(limit) as Drip[];
}

export function dripStats(now = Date.now()) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count, COUNT(DISTINCT user_id) AS users,
              COALESCE(SUM(CASE WHEN created_at > ? THEN CAST(amount AS INTEGER) END), 0) AS last24h,
              COALESCE(SUM(CAST(amount AS INTEGER)), 0) AS total
       FROM drips WHERE status = 'confirmed'`,
    )
    .get(now - DAY_MS) as { count: number; users: number; last24h: number; total: number };
  return { count: row.count, users: row.users, last24h: BigInt(row.last24h), total: BigInt(row.total) };
}

export function isPaused(): boolean {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'faucet_paused'`).get() as { value: string } | undefined;
  return row?.value === 'true';
}

export function setPaused(paused: boolean) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('faucet_paused', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(String(paused));
}
