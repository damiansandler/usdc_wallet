import 'server-only';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

/**
 * Postgres. Local en desarrollo/tests (Homebrew), administrado en Railway al publicar.
 * El esquema vive en db/migrations y se aplica con `npm run db:migrate`.
 */

const g = globalThis as unknown as { __pgPool?: Pool };

export function pool(): Pool {
  if (!g.__pgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    // Sin conexión libre en 10 s, falla en vez de colgar el pedido.
    g.__pgPool = new Pool({ connectionString, max: 20, connectionTimeoutMillis: 10_000 });
  }
  return g.__pgPool;
}

export async function query<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool().query<T>(sql, params)).rows;
}

/** Ejecuta `fn` dentro de una transacción. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Exclusión mutua entre procesos e instancias: solo uno a la vez ejecuta `fn` para la misma `key`.
 * Usa un advisory lock de Postgres, que se libera solo si la conexión se corta.
 */
export async function withAdvisoryLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [key]);
    try {
      return await fn();
    } finally {
      await client.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [key]).catch(() => undefined);
    }
  } finally {
    client.release();
  }
}

/**
 * Como `withAdvisoryLock`, pero si otro ya tiene el lock no espera: devuelve `null`.
 */
export async function withAdvisoryTryLock<T>(key: string, fn: () => Promise<T>): Promise<T | null> {
  const client = await pool().connect();
  try {
    const { rows } = await client.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok`, [key]);
    if (!rows[0]?.ok) return null;
    try {
      return await fn();
    } finally {
      await client.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [key]).catch(() => undefined);
    }
  } finally {
    client.release();
  }
}

// ============================================================================ faucet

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

type DripRow = Omit<Drip, 'id' | 'created_at'> & { id: string; created_at: Date };
const toDrip = (r: DripRow): Drip => ({ ...r, id: Number(r.id), amount: String(r.amount), created_at: r.created_at.getTime() });

const DAY_MS = 24 * 60 * 60 * 1000;

async function usage(db: Pick<PoolClient, 'query'>, userId: string, now: number) {
  const rows = (
    await db.query<{ amount: string; created_at: Date }>(
      `SELECT amount, created_at FROM drips
       WHERE user_id = $1 AND status <> 'failed' AND created_at > $2
       ORDER BY created_at ASC`,
      [userId, new Date(now - DAY_MS)],
    )
  ).rows.map((r) => ({ amount: String(r.amount), created_at: r.created_at.getTime() }));
  const used = rows.reduce((sum, r) => sum + BigInt(r.amount), 0n);
  return { used, rows, last: rows.at(-1)?.created_at ?? null };
}

/** Suma de lo enviado (o en curso) al usuario en las últimas 24 h y fecha del último pedido. */
export function userUsage(userId: string, now = Date.now()) {
  return usage(pool(), userId, now);
}

/**
 * Chequea límites y reserva el envío en una sola transacción. Un advisory lock por usuario
 * evita que dos pedidos simultáneos (incluso en instancias distintas) pasen el límite a la vez.
 */
export async function reserveDrip(params: {
  userId: string;
  email: string | null;
  address: string;
  amount: bigint;
  maxPerDay: bigint;
  minSecondsBetween: number;
}): Promise<{ ok: true; id: number } | { ok: false; reason: 'paused' | 'cooldown' | 'limit'; retryAt: number }> {
  return withTransaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`drip:${params.userId}`]);
    const now = Date.now();
    if (await isPausedWith(tx)) return { ok: false, reason: 'paused', retryAt: now };

    const { used, rows, last } = await usage(tx, params.userId, now);
    if (last && now - last < params.minSecondsBetween * 1000) {
      return { ok: false, reason: 'cooldown', retryAt: last + params.minSecondsBetween * 1000 };
    }
    if (used + params.amount > params.maxPerDay) {
      // Se libera cupo cuando el envío más viejo de la ventana cumple 24 h.
      return { ok: false, reason: 'limit', retryAt: (rows[0]?.created_at ?? now) + DAY_MS };
    }
    const { rows: inserted } = await tx.query<{ id: string }>(
      `INSERT INTO drips (user_id, email, address, amount, status, created_at)
       VALUES ($1, $2, $3, $4, 'pending', $5) RETURNING id`,
      [params.userId, params.email, params.address, params.amount.toString(), new Date(now)],
    );
    return { ok: true, id: Number(inserted[0].id) };
  });
}

export async function markDrip(id: number, update: { status: DripStatus; tx_hash?: string; error?: string }) {
  await query(`UPDATE drips SET status = $1, tx_hash = COALESCE($2, tx_hash), error = $3 WHERE id = $4`, [
    update.status,
    update.tx_hash ?? null,
    update.error ?? null,
    id,
  ]);
}

/** Envíos pendientes con hash, para verificarlos contra la red. */
export async function pendingDrips(userId?: string, limit = 20): Promise<Drip[]> {
  const rows = userId
    ? await query<DripRow>(
        `SELECT * FROM drips WHERE status = 'pending' AND tx_hash IS NOT NULL AND user_id = $1 ORDER BY created_at LIMIT $2`,
        [userId, limit],
      )
    : await query<DripRow>(`SELECT * FROM drips WHERE status = 'pending' AND tx_hash IS NOT NULL ORDER BY created_at LIMIT $1`, [limit]);
  return rows.map(toDrip);
}

/** Envíos del faucet a un usuario, del más nuevo al más viejo. */
export async function userDrips(userId: string, limit = 20): Promise<Drip[]> {
  return (await query<DripRow>(`SELECT * FROM drips WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, [userId, limit])).map(toDrip);
}

export async function recentDrips(limit = 50): Promise<Drip[]> {
  return (await query<DripRow>(`SELECT * FROM drips ORDER BY created_at DESC LIMIT $1`, [limit])).map(toDrip);
}

export async function dripStats(now = Date.now()) {
  const [row] = await query<{ count: string; users: string; last24h: string; total: string }>(
    `SELECT COUNT(*) AS count, COUNT(DISTINCT user_id) AS users,
            COALESCE(SUM(amount) FILTER (WHERE created_at > $1), 0) AS last24h,
            COALESCE(SUM(amount), 0) AS total
     FROM drips WHERE status = 'confirmed'`,
    [new Date(now - DAY_MS)],
  );
  return { count: Number(row.count), users: Number(row.users), last24h: BigInt(row.last24h), total: BigInt(row.total) };
}

// ============================================================================ settings

async function isPausedWith(db: Pick<PoolClient, 'query'>): Promise<boolean> {
  const { rows } = await db.query<{ value: string }>(`SELECT value FROM settings WHERE key = 'faucet_paused'`);
  return rows[0]?.value === 'true';
}

export function isPaused(): Promise<boolean> {
  return isPausedWith(pool());
}

export async function setPaused(paused: boolean) {
  await query(
    `INSERT INTO settings (key, value) VALUES ('faucet_paused', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [String(paused)],
  );
}
