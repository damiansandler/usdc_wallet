import { randomInt, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { query } from '@/server/db';
import { usdcToOnchainUnits } from '@/server/offramp/amounts';

// Spec 005, phase 1: the amount of a Colombia cash-out is stored as text in the JSON and the database converts it
// to USDC units (6 decimals) without ever rounding, without accepting odd formats and without overflowing.

const NOW = new Date('2026-11-23T12:00:00Z');

async function insert(amount: unknown): Promise<{ units: string } | { code: string }> {
  const id = randomUUID();
  const data: Record<string, unknown> = { status: 'completed', idempotencyKey: 'k' };
  if (amount !== undefined) data.amountUsdc = amount;
  try {
    await query(`INSERT INTO withdrawals (id, user_id, status, created_at, updated_at, data) VALUES ($1, 'u-amt', 'completed', $2, $2, $3)`, [
      id,
      NOW,
      JSON.stringify(data),
    ]);
  } catch (e) {
    return { code: (e as { code?: string }).code ?? 'unknown' };
  }
  const [row] = await query<{ amount_usdc_units: string }>(`SELECT amount_usdc_units FROM withdrawals WHERE id = $1`, [id]);
  return { units: row.amount_usdc_units };
}

const REJECTED = { rejected: true };
const outcome = (r: { units: string } | { code: string }) => ('units' in r ? r.units : REJECTED);

describe('withdrawals.amount_usdc_units (spec 005 §1.2)', () => {
  it.each([
    ['integer', '20', '20000000'],
    ['1 decimal', '12.5', '12500000'],
    ['2 decimals', '0.01', '10000'],
    ['6 decimals (max precision)', '1.123456', '1123456'],
    ['large valid', '1000000', '1000000000000'],
    ['largest valid', '9223372036854.775807', '9223372036854775807'],
  ])('converts %s exactly', async (_name, amount, units) => {
    expect(outcome(await insert(amount))).toBe(units);
  });

  it.each([
    ['7 decimals (would round)', '1.1234567'],
    ['zero', '0'],
    ['zero with decimals', '0.000000'],
    ['negative', '-1'],
    ['not a number', 'abc'],
    ['empty', ''],
    ['exponent', '1e3'],
    ['leading space', ' 5'],
    ['trailing dot', '5.'],
    ['comma decimal', '5,5'],
    ['overflow', '9223372036855'],
    ['missing key', undefined],
    ['JSON null', null],
    ['JSON number', 12.5],
  ])('rejects %s', async (_name, amount) => {
    expect(outcome(await insert(amount))).toEqual(REJECTED);
  });

  it('matches the app conversion (usdcToOnchainUnits) for 200 random valid amounts', async () => {
    for (let i = 0; i < 200; i++) {
      const decimals = randomInt(0, 7);
      const int = String(randomInt(0, 10_000_000));
      const frac = decimals ? `.${Array.from({ length: decimals }, () => randomInt(0, 10)).join('')}` : '';
      const amount = `${int}${frac}`;
      const expected = usdcToOnchainUnits(amount);
      const got = outcome(await insert(amount));
      if (expected === 0n) expect({ amount, got }).toEqual({ amount, got: REJECTED });
      else expect({ amount, got }).toEqual({ amount, got: expected.toString() });
    }
  });
});
