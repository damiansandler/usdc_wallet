/** Request limits per user: real test database, fake Privy. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { query } from '@/server/db';
import { limitRequests, RateLimitError, RULES } from '@/server/rate-limit';

const privy = vi.hoisted(() => ({ userId: '', reads: 0 }));
vi.mock('@privy-io/node', async (orig) => ({
  ...(await orig<typeof import('@privy-io/node')>()),
  PrivyClient: class {
    utils = () => ({
      auth: () => ({
        verifyAccessToken: async (token: string) => {
          if (token !== 'good') throw new Error('bad token');
          return { user_id: privy.userId };
        },
      }),
    });
    users = () => ({
      _get: async () => {
        privy.reads++;
        return { id: privy.userId, linked_accounts: [] };
      },
    });
  },
}));
const { requireUser } = await import('@/server/auth');
const { handleError } = await import('@/server/http');

const user = () => `did:privy:${randomUUID()}`;
const hits = async (userId: string) => (await query<{ hits: number }>('SELECT hits FROM rate_limits WHERE user_id = $1', [userId]))[0]?.hits;
const withHits = (userId: string, rule: keyof typeof RULES, n: number) =>
  query('INSERT INTO rate_limits (user_id, rule, window_start, hits) VALUES ($1, $2, now(), $3)', [userId, rule, n]);

describe('limitRequests', () => {
  it('lets the maximum through and rejects the next one, with the time to try again', async () => {
    const id = user();
    await withHits(id, 'lookup', RULES.lookup.max - 1);
    await limitRequests(id, 'lookup');
    const e = await limitRequests(id, 'lookup').catch((x) => x);
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.retryAt).toBeGreaterThan(Date.now());
    expect(e.retryAt).toBeLessThanOrEqual(Date.now() + RULES.lookup.windowSeconds * 1000 + 5000);
  });

  it('each user and each rule counts on its own', async () => {
    const id = user();
    await withHits(id, 'lookup', RULES.lookup.max);
    await expect(limitRequests(id, 'lookup')).rejects.toBeInstanceOf(RateLimitError);
    await expect(limitRequests(id, 'any')).resolves.toBeUndefined();
    await expect(limitRequests(user(), 'lookup')).resolves.toBeUndefined();
  });

  it('starts again when the window ends, even after being rejected', async () => {
    const id = user();
    await withHits(id, 'lookup', RULES.lookup.max + 50);
    await expect(limitRequests(id, 'lookup')).rejects.toBeInstanceOf(RateLimitError);
    await query(`UPDATE rate_limits SET window_start = now() - $2 * interval '1 second' WHERE user_id = $1`, [id, RULES.lookup.windowSeconds + 1]);
    await limitRequests(id, 'lookup');
    expect(await hits(id)).toBe(1);
  });

  it('simultaneous requests cannot exceed the maximum', async () => {
    const id = user();
    await withHits(id, 'lookup', RULES.lookup.max - 5);
    const results = await Promise.allSettled(Array.from({ length: 15 }, () => limitRequests(id, 'lookup')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
  });
});

describe('requireUser', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_PRIVY_APP_ID', 'test-app');
    vi.stubEnv('PRIVY_APP_SECRET', 'test-secret');
    privy.userId = user();
    privy.reads = 0;
  });
  afterEach(() => vi.unstubAllEnvs());
  const request = (token: string) => new Request('http://localhost/api', { headers: { authorization: `Bearer ${token}` } });

  it('counts every request of a signed-in user, and past the limit answers 429 without asking Privy for the account', async () => {
    await requireUser(request('good'));
    expect(await hits(privy.userId)).toBe(1);
    await query('UPDATE rate_limits SET hits = $2 WHERE user_id = $1', [privy.userId, RULES.any.max]);
    const res = handleError(await requireUser(request('good')).catch((e) => e));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await res.json()).toMatchObject({ code: 'rate_limited' });
    expect(privy.reads).toBe(1);
  });

  it('an invalid token is still a 401 and counts for nobody', async () => {
    await expect(requireUser(request('bad'))).rejects.toMatchObject({ status: 401 });
    expect(await hits(privy.userId)).toBeUndefined();
  });
});
