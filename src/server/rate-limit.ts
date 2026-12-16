import 'server-only';
import { query } from './db';

/**
 * Requests allowed per user in each window.
 * - `any`: every request. Far above what several open screens ask for, because all the visitors of the demo
 *   share one account (ADR 0016).
 * - `lookup`: the ones that reveal something about another person (whether an email has an account, who
 *   owns a Bre-B key). Low, so nobody can go through a list.
 */
export const RULES = {
  any: { max: 600, windowSeconds: 60 },
  lookup: { max: 30, windowSeconds: 10 * 60 },
} as const;

export class RateLimitError extends Error {
  constructor(public retryAt: number) {
    super('Too many requests. Wait a few minutes and try again.');
  }
}

/** Counts one request and throws `RateLimitError` when it is over the maximum. One statement, so simultaneous requests can't slip past. */
export async function limitRequests(userId: string, rule: keyof typeof RULES): Promise<void> {
  const { max, windowSeconds } = RULES[rule];
  const [row] = await query<{ hits: number; retry_at: Date }>(
    `INSERT INTO rate_limits AS r (user_id, rule, window_start, hits) VALUES ($1, $2, now(), 1)
     ON CONFLICT (user_id, rule) DO UPDATE SET
       hits = CASE WHEN r.window_start <= now() - $3 * interval '1 second' THEN 1 ELSE r.hits + 1 END,
       window_start = CASE WHEN r.window_start <= now() - $3 * interval '1 second' THEN now() ELSE r.window_start END
     RETURNING hits, window_start + $3 * interval '1 second' AS retry_at`,
    [userId, rule, windowSeconds],
  );
  if (row.hits > max) throw new RateLimitError(row.retry_at.getTime());
}
