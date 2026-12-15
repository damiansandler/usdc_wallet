import 'server-only';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

/**
 * Postgres. Local in development/tests (Homebrew), managed on Railway when deployed.
 * The schema lives in db/migrations and is applied with `npm run db:migrate`.
 */

const g = globalThis as unknown as { __pgPool?: Pool };

export function pool(): Pool {
  if (!g.__pgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    // With no free connection within 10 s, fail instead of hanging the request.
    g.__pgPool = new Pool({ connectionString, max: 20, connectionTimeoutMillis: 10_000 });
  }
  return g.__pgPool;
}

export async function query<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool().query<T>(sql, params)).rows;
}

/** Runs `fn` inside a transaction. */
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
 * Mutual exclusion across processes and instances: only one at a time runs `fn` for the same `key`.
 * Uses a Postgres advisory lock, which is released automatically if the connection drops.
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
 * Like `withAdvisoryLock`, but if someone else holds the lock it does not wait: it returns `null`.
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
 * pending   = signed and broadcast (or uncertain), awaiting confirmation. Counts toward the limit.
 * confirmed = confirmed on chain.
 * failed    = rejected, reverted or dropped by the network. Does not count toward the limit.
 */
export type DripStatus = 'pending' | 'confirmed' | 'failed';

export type Drip = {
  id: number;
  user_id: string;
  email: string | null;
  address: string;
  amount: string; // USDC base units (6 decimals), as a string
  tx_hash: string | null;
  status: DripStatus;
  error: string | null;
  created_at: number; // ms
};

type DripRow = Omit<Drip, 'id' | 'created_at'> & { id: string; created_at: Date };
const toDrip = (r: DripRow): Drip => ({ ...r, id: Number(r.id), amount: String(r.amount), created_at: r.created_at.getTime() });

export const DAY_MS = 24 * 60 * 60 * 1000;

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

/** Total sent (or in flight) to the user in the last 24 h and the date of the last request. */
export function userUsage(userId: string, now = Date.now()) {
  return usage(pool(), userId, now);
}

/**
 * Checks limits and reserves the drip in a single transaction. A per-user advisory lock
 * prevents two simultaneous requests (even on different instances) from both passing the limit.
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
      // Allowance frees up when the oldest drip in the window turns 24 h old.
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

/** Pending drips with a hash, to verify them against the chain. */
export async function pendingDrips(userId?: string, limit = 20): Promise<Drip[]> {
  const rows = userId
    ? await query<DripRow>(
        `SELECT * FROM drips WHERE status = 'pending' AND tx_hash IS NOT NULL AND user_id = $1 ORDER BY created_at LIMIT $2`,
        [userId, limit],
      )
    : await query<DripRow>(`SELECT * FROM drips WHERE status = 'pending' AND tx_hash IS NOT NULL ORDER BY created_at LIMIT $1`, [limit]);
  return rows.map(toDrip);
}

/** Faucet drips to a user, newest first. */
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
