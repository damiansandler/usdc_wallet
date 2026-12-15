import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { query } from '@/server/db';
import { insertWithdrawal, updateWithdrawal, type Withdrawal } from '@/server/co-withdrawals/store';

// Spec 005, phase 1: the database itself rejects anything that could duplicate or corrupt an operation.
// Each test uses its own ids and hashes: offramp_test is emptied only once per run.

const hash = () => `0x${randomBytes(32).toString('hex')}`;
const NOW = new Date('2026-11-23T12:00:00Z');

/** Postgres error code of a statement that must fail. */
async function pgError(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await query(sql, params);
  } catch (e) {
    return (e as { code?: string }).code ?? 'unknown';
  }
  return 'ACCEPTED';
}
const UNIQUE = '23505';
const CHECK = '23514';
const NOT_NULL = '23502';

// ------------------------------------------------------------------ minimal rows per table

const insertDrip = (txHash: string | null) =>
  query(`INSERT INTO drips (user_id, address, amount, status, tx_hash) VALUES ('u-int', '0xa', 10000, 'confirmed', $1)`, [txHash]);

async function insertPurchase(over: { status?: string; forward?: string | null; depositedAt?: Date | null } = {}) {
  const id = randomUUID();
  await query(
    `INSERT INTO purchases (id, user_id, wallet_address, amount, total_cents, fees, status, forward_tx_hash, deposited_at, created_at, updated_at)
     VALUES ($1, 'u-int', '0xabc', 1000000, 110, '{}', $2, $3, $4, $5, $5)`,
    [id, over.status ?? 'created', over.forward ?? null, over.depositedAt ?? null, NOW],
  );
  return id;
}

async function insertTransfer(status: string, txHash: string | null) {
  const id = randomUUID();
  await query(
    `INSERT INTO transfers (id, sender_id, sender_wallet, recipient_id, recipient_email, recipient_wallet, amount, status,
       idempotency_key, authorization_data, expires_at, tx_hash, created_at, updated_at)
     VALUES ($1, 'u-int', '0xa', 'u-int2', 'r@example.test', '0xb', 1000000, $2, $5, '{}', $3, $4, $3, $3)`,
    [id, status, NOW, txHash, `key-${id}`],
  );
  return id;
}

async function insertCardPayment(status: string, txHash: string | null) {
  const id = randomUUID();
  await query(
    `INSERT INTO card_payments (id, user_id, wallet, merchant, amount, status, idempotency_key, authorization_data, expires_at, tx_hash, created_at, updated_at)
     VALUES ($1, $2, '0xa', 'Store', 1000000, $3, $6, '{}', $4, $5, $4, $4)`,
    [id, `u-${id}`, status, NOW, txHash, `key-${id}`],
  );
  return id;
}

async function insertMx(status: string, depositHash: string | null) {
  const id = randomUUID();
  await query(
    `INSERT INTO mx_withdrawals (id, user_id, user_wallet, amount, status, idempotency_key, bridge, deposit_tx_hash, created_at, updated_at)
     VALUES ($1, $2, '0xa', 20000000, $3, $6, false, $4, $5, $5)`,
    [id, `u-${id}`, status, depositHash, NOW, `key-${id}`],
  );
  return id;
}

/** A Colombia cash-out as the app stores it (full object in `data`). */
function withdrawal(over: Partial<Withdrawal> = {}): Withdrawal {
  const now = NOW.getTime();
  return {
    id: randomUUID(),
    userId: 'u-int',
    email: null,
    walletAddress: '0xa',
    amountUsdc: '12.5',
    rail: 'bre-b',
    keyValue: '@test',
    holderName: 'Simulated Holder',
    recipient: { firstName: 'Simulated', lastName: 'Holder' },
    quote: {
      ok: true,
      rail: 'bre-b',
      amountUsdc: '12.5',
      exchangeRate: '4000',
      exchangeFeePercent: '0',
      transactionFeeUsdc: '0',
      feeTotalUsdc: '0',
      estimatedCop: '50000',
      minAmountUsdc: null,
      expiresAt: null,
    },
    status: 'completed',
    providerPayoutId: null,
    idempotencyKey: randomUUID(),
    depositAddress: '0xd',
    authorization: null,
    depositTxHash: null,
    depositSubmittedAt: null,
    depositCredited: false,
    providerBalanceBefore: null,
    fiatStatus: null,
    copAmount: null,
    exchangeRate: null,
    sandbox: false,
    notice: null,
    failureReason: null,
    createdAt: now,
    updatedAt: now,
    ...over,
  } as Withdrawal;
}

/** Inserts a cash-out with arbitrary `data` and `status` (to test what the app would never write). */
function rawWithdrawal(status: string | null, data: unknown) {
  return pgError(`INSERT INTO withdrawals (id, user_id, status, created_at, updated_at, data) VALUES ($1, 'u-int', $2, $3, $3, $4)`, [
    randomUUID(),
    status,
    NOW,
    JSON.stringify(data),
  ]);
}
const base = (over: Record<string, unknown> = {}) => ({ status: 'completed', amountUsdc: '12.5', idempotencyKey: 'k', ...over });
const without = (key: string) => {
  const d: Record<string, unknown> = base();
  delete d[key];
  return d;
};

// ------------------------------------------------------------------ 1.1 unique hashes and ids

describe('1.1 unique on-chain hashes and provider ids', () => {
  it('rejects a second faucet drip with the same hash, but allows many without hash', async () => {
    const h = hash();
    await insertDrip(h);
    expect(await pgError(`INSERT INTO drips (user_id, address, amount, status, tx_hash) VALUES ('u-int', '0xa', 1, 'confirmed', $1)`, [h])).toBe(UNIQUE);
    await insertDrip(null);
    await insertDrip(null);
  });

  it('rejects two purchases forwarded with the same hash', async () => {
    const h = hash();
    await insertPurchase({ status: 'forwarding', forward: h });
    const other = await insertPurchase();
    expect(await pgError(`UPDATE purchases SET forward_tx_hash = $2 WHERE id = $1`, [other, h])).toBe(UNIQUE);
    await insertPurchase();
    await insertPurchase();
  });

  it('rejects two Colombia cash-outs with the same deposit hash or the same payout id', async () => {
    const h = hash();
    const payout = `payout-${randomUUID()}`;
    await insertWithdrawal(withdrawal({ depositTxHash: h, providerPayoutId: payout }));
    await expect(insertWithdrawal(withdrawal({ depositTxHash: h }))).rejects.toMatchObject({ code: UNIQUE });
    await expect(insertWithdrawal(withdrawal({ providerPayoutId: payout }))).rejects.toMatchObject({ code: UNIQUE });
    // No hash or payout: many are allowed.
    await insertWithdrawal(withdrawal());
    await insertWithdrawal(withdrawal());
  });

  it('keeps the generated columns in step with updateWithdrawal merges', async () => {
    const w = withdrawal({ status: 'payout_created' });
    await insertWithdrawal(w);
    const h = hash();
    await updateWithdrawal(w.id, { status: 'awaiting_deposit', depositTxHash: h, providerPayoutId: 'p-gen' });
    let [row] = await query<{ deposit_tx_hash: string | null; provider_payout_id: string | null; amount_usdc_units: string; status: string }>(
      `SELECT deposit_tx_hash, provider_payout_id, amount_usdc_units, status FROM withdrawals WHERE id = $1`,
      [w.id],
    );
    expect(row).toEqual({ deposit_tx_hash: h, provider_payout_id: 'p-gen', amount_usdc_units: '12500000', status: 'awaiting_deposit' });
    // Deposit rejected: the hash goes back to null and the column follows it.
    await updateWithdrawal(w.id, { status: 'failed', depositTxHash: null });
    [row] = await query(`SELECT deposit_tx_hash, provider_payout_id, amount_usdc_units, status FROM withdrawals WHERE id = $1`, [w.id]);
    expect(row.deposit_tx_hash).toBeNull();
    expect(row.status).toBe('failed');
  });
});

// ------------------------------------------------------------------ 1.2 status and amount of withdrawals

describe('1.2 Colombia cash-out status and amount, including NULL and missing values', () => {
  it('accepts what the app really writes', async () => {
    for (const status of ['quoted', 'payout_created', 'awaiting_deposit', 'deposit_confirmed', 'executed_pending', 'completed', 'failed'] as const) {
      await insertWithdrawal(withdrawal({ status }));
    }
  });

  it('rejects an unknown status', async () => {
    expect(await rawWithdrawal('weird', base({ status: 'weird' }))).toBe(CHECK);
  });

  it.each([
    ['data without amountUsdc', 'completed', without('amountUsdc'), NOT_NULL],
    ['amountUsdc = JSON null', 'completed', base({ amountUsdc: null }), NOT_NULL],
    ['amountUsdc = JSON number', 'completed', base({ amountUsdc: 12.5 }), CHECK],
    ['data without status', 'completed', without('status'), CHECK],
    ['status = JSON null', 'completed', base({ status: null }), CHECK],
    ['status = JSON number', 'completed', base({ status: 1 }), CHECK],
    ['status = JSON object', 'completed', base({ status: { a: 1 } }), CHECK],
    ['column completed, data failed', 'completed', base({ status: 'failed' }), CHECK],
    ['column status NULL', null, base(), NOT_NULL],
  ])('rejects %s', async (_name, status, data, code) => {
    expect(await rawWithdrawal(status, data)).toBe(code);
  });

  it('rejects updates that remove or desync the status or the amount', async () => {
    const w = withdrawal();
    await insertWithdrawal(w);
    expect(await pgError(`UPDATE withdrawals SET data = data - 'amountUsdc' WHERE id = $1`, [w.id])).toBe(NOT_NULL);
    expect(await pgError(`UPDATE withdrawals SET data = data - 'status' WHERE id = $1`, [w.id])).toBe(CHECK);
    expect(await pgError(`UPDATE withdrawals SET status = 'failed' WHERE id = $1`, [w.id])).toBe(CHECK);
    expect(await pgError(`UPDATE withdrawals SET data = jsonb_set(data, '{amountUsdc}', 'null') WHERE id = $1`, [w.id])).toBe(NOT_NULL);
  });
});

// ------------------------------------------------------------------ 1.3 lifecycle and MXN amounts

describe('1.3 lifecycle invariants and MXN amounts', () => {
  it('transfers: pending or confirmed always have a hash', async () => {
    const t = await insertTransfer('created', null);
    expect(await pgError(`UPDATE transfers SET status = 'pending' WHERE id = $1`, [t])).toBe(CHECK);
    expect(await pgError(`UPDATE transfers SET status = 'confirmed' WHERE id = $1`, [t])).toBe(CHECK);
    await query(`UPDATE transfers SET status = 'pending', tx_hash = $2 WHERE id = $1`, [t, hash()]); // the real path
    await query(`UPDATE transfers SET status = 'confirmed' WHERE id = $1`, [t]);
    await insertTransfer('failed', null);
  });

  it('card payments: collecting or collected always have a hash; not_collected may not', async () => {
    const p = await insertCardPayment('approved', null);
    expect(await pgError(`UPDATE card_payments SET status = 'collecting' WHERE id = $1`, [p])).toBe(CHECK);
    expect(await pgError(`UPDATE card_payments SET status = 'collected' WHERE id = $1`, [p])).toBe(CHECK);
    // Real path (payments.ts:324): approved, then expires without being broadcast.
    await query(`UPDATE card_payments SET status = 'not_collected' WHERE id = $1`, [p]);
    const q = await insertCardPayment('approved', null);
    await query(`UPDATE card_payments SET status = 'collecting', tx_hash = $2 WHERE id = $1`, [q, hash()]);
    await query(`UPDATE card_payments SET status = 'collected' WHERE id = $1`, [q]);
  });

  it('purchases: deposited always has deposited_at', async () => {
    const p = await insertPurchase({ status: 'forwarding' });
    expect(await pgError(`UPDATE purchases SET status = 'deposited' WHERE id = $1`, [p])).toBe(CHECK);
    await query(`UPDATE purchases SET status = 'deposited', deposited_at = $2 WHERE id = $1`, [p, NOW]);
  });

  it('Mexico withdrawals: sending always has the deposit hash', async () => {
    const w = await insertMx('awaiting_signature', null);
    expect(await pgError(`UPDATE mx_withdrawals SET status = 'sending' WHERE id = $1`, [w])).toBe(CHECK);
    await query(`UPDATE mx_withdrawals SET status = 'sending', deposit_tx_hash = $2 WHERE id = $1`, [w, hash()]);
  });

  it('Mexico withdrawals: fee and receive amounts are never negative; NULL means not quoted yet', async () => {
    const w = await insertMx('created', null);
    for (const col of ['quote_fee_cents', 'quote_receive_cents', 'final_fee_cents', 'final_receive_cents']) {
      expect({ col, code: await pgError(`UPDATE mx_withdrawals SET ${col} = -1 WHERE id = $1`, [w]) }).toEqual({ col, code: CHECK });
      await query(`UPDATE mx_withdrawals SET ${col} = 0 WHERE id = $1`, [w]);
      await query(`UPDATE mx_withdrawals SET ${col} = NULL WHERE id = $1`, [w]);
    }
  });
});
