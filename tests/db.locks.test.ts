/** Waiting for a lock must never leave the rest of the app without database connections. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { query, withAdvisoryLock, withAdvisoryTryLock } from '@/server/db';
import { refundPayment, submitPayment } from '@/server/cards/payments';
import type { CardDeps } from '@/server/cards/session';
import { submitTransfer, type TransferDeps } from '@/server/transfers/flow';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wallet = '0x1111111111111111111111111111111111111111' as const;

describe('advisory locks', () => {
  it('60 requests waiting for the same lock do not slow down anyone else, and all of them finish', async () => {
    await query('SELECT 1');
    const key = randomUUID();
    let inside = 0;
    let most = 0;
    const burst = Array.from({ length: 60 }, () =>
      withAdvisoryLock(key, async () => {
        most = Math.max(most, ++inside);
        // Whoever holds the lock needs the database too: this is what used to block everything.
        await query('SELECT pg_sleep(0.005)');
        inside--;
      }),
    );
    await sleep(50);
    const start = Date.now();
    await query('SELECT 1');
    expect(Date.now() - start).toBeLessThan(1000);
    await Promise.all(burst);
    expect(most).toBe(1);
  }, 30_000);

  it('many operations at once can each take a second lock inside the first (the treasury one)', async () => {
    const treasury = randomUUID();
    let sent = 0;
    await Promise.all(
      Array.from({ length: 40 }, () =>
        withAdvisoryLock(randomUUID(), () =>
          withAdvisoryLock(treasury, async () => {
            await query('SELECT 1');
            sent++;
          }),
        ),
      ),
    );
    expect(sent).toBe(40);
  }, 30_000);

  it('requests are served in the order they arrived', async () => {
    const key = randomUUID();
    const served: number[] = [];
    const all: Promise<unknown>[] = [];
    for (let n = 0; n < 25; n++) {
      all.push(withAdvisoryLock(key, async () => {
        served.push(n);
        await sleep(20);
      }));
      await sleep(10); // they keep arriving while others wait
    }
    await Promise.all(all);
    expect(served).toEqual([...served].sort((a, b) => a - b));
  }, 30_000);

  it('if the connection drops while the lock is held, only that connection is lost', async () => {
    const key = randomUUID();
    await withAdvisoryLock(key, async () => {
      await query(`SELECT pg_terminate_backend(l.pid) FROM pg_locks l WHERE l.locktype = 'advisory'
        AND ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended($1, 0)`, [key]);
      await sleep(100); // an unheard error here would fail the test run
    });
    expect(await withAdvisoryTryLock(key, async () => 'free')).toBe('free');
  });

  it('the lock is released when the work fails', async () => {
    const key = randomUUID();
    await expect(withAdvisoryLock(key, async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await withAdvisoryTryLock(key, async () => 'free')).toBe('free');
  });

  it('the one that does not wait returns null while someone else holds it', async () => {
    const key = randomUUID();
    await withAdvisoryLock(key, async () => {
      expect(await withAdvisoryTryLock(key, async () => 'free')).toBeNull();
    });
  });
});

describe('an operation that is not yours is rejected without waiting for a lock', () => {
  const answersWhileLocked = async (key: string, call: () => Promise<unknown>) =>
    withAdvisoryLock(key, () => Promise.race([call().then(() => 'done', (e) => e.code), sleep(1500).then(() => 'still waiting')]));

  it('submitting a transfer', async () => {
    const id = `did:privy:${randomUUID()}`;
    const sender = { id, email: null, walletAddress: wallet };
    expect(await answersWhileLocked(`transfer-submit:${id}`, () => submitTransfer(sender, randomUUID(), '0x00', {} as TransferDeps))).toBe('not_found');
  });

  it('submitting or refunding a card payment', async () => {
    const id = `did:privy:${randomUUID()}`;
    const user = { id, email: null, walletAddress: wallet };
    const deps = { mirrorEnabled: () => true } as CardDeps;
    expect(await answersWhileLocked(`card:${id}`, () => submitPayment(user, randomUUID(), '0x00', deps))).toBe('not_found');
    expect(await answersWhileLocked(`card:${id}`, () => refundPayment(user, randomUUID(), deps))).toBe('not_found');
  });
});
