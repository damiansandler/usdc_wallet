import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDbUrl } from './helpers';
import { migrateUntil } from './migrate-until';

// Spec 005, phase 0, criterion 1: the pre-flight check runs, changes nothing and detects every problem.
// It uses its own database (not offramp_test): it needs deliberately invalid rows.

const FILE = path.resolve(import.meta.dirname, '../specs/005-database-audit/preflight.sql');
const ADMIN_URL = testDbUrl('postgres');
// Unique name per process: two parallel runs don't step on each other.
const DB = `offramp_preflight_test_${process.pid}`;
const URL = testDbUrl(DB);

const MUST_BE_ZERO = [
  'card_payments_collecting_without_hash',
  'dup_drips_tx_hash',
  'dup_purchases_forward_tx_hash',
  'dup_withdrawals_deposit_tx_hash',
  'dup_withdrawals_provider_payout_id',
  'mx_negative_amounts',
  'mx_sending_without_deposit_hash',
  'purchases_deposited_without_deposited_at',
  'transfers_pending_or_confirmed_without_hash',
  'withdrawals_amount_bad_format',
  'withdrawals_amount_zero_or_overflow',
  'withdrawals_status_column_vs_json',
  'withdrawals_status_json_missing_or_not_string',
  'withdrawals_unknown_status',
];
const INFO = [
  'current_user_can_create_role',
  'last_migration',
  'migrations_applied',
  'postgres_version',
  'rows_card_accounts',
  'rows_card_payments',
  'rows_coinflow_webhook_events',
  'rows_drips',
  'rows_mx_withdrawals',
  'rows_purchases',
  'rows_transfers',
  'rows_withdrawals',
  'withdrawals_stuck_in_quoted',
  'withdrawals_without_mural_idempotency_key',
];

type Row = { kind: string; check: string; count: number | null; detail: string };

function runPreflight(): Row[] {
  const out = execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-A', '-t', '-F', '\t', URL, '-f', FILE], { encoding: 'utf8' });
  return out
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const [kind, check, count, detail] = l.split('\t');
      return { kind, check, count: count === '' ? null : Number(count), detail: detail ?? '' };
    });
}

const byCheck = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.check, r]));

async function withDb<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function recreate() {
  await withDb(ADMIN_URL, async (c) => {
    await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await c.query(`CREATE DATABASE ${DB}`);
  });
  // The pre-flight check runs BEFORE 008: the test database stays at 007 so invalid data can be loaded.
  await migrateUntil(URL, '007_mx_withdrawals.sql');
}

const NOW = `'2026-11-22T12:00:00Z'`;
const H = (n: number) => `'0x${n.toString(16).padStart(64, '0')}'`;
const wd = (id: string, status: string, data: object) =>
  `INSERT INTO withdrawals (id, user_id, status, created_at, updated_at, data) VALUES ('${id}', 'u1', '${status}', ${NOW}, ${NOW}, '${JSON.stringify(data)}')`;
const purchase = (id: string, extra: { status?: string; forward?: string; depositedAt?: string } = {}) =>
  `INSERT INTO purchases (id, user_id, wallet_address, amount, total_cents, fees, status, forward_tx_hash, deposited_at, created_at, updated_at)
   VALUES ('${id}', 'u1', '0xabc', 1000000, 110, '{}', '${extra.status ?? 'created'}', ${extra.forward ?? 'NULL'}, ${extra.depositedAt ?? 'NULL'}, ${NOW}, ${NOW})`;
const transfer = (id: string, status: string, hash: string) =>
  `INSERT INTO transfers (id, sender_id, sender_wallet, recipient_id, recipient_email, recipient_wallet, amount, status, idempotency_key, authorization_data, expires_at, tx_hash, created_at, updated_at)
   VALUES ('${id}', 'u1', '0xa', 'u2', 'r@example.test', '0xb', 1000000, '${status}', '${id}', '{}', ${NOW}, ${hash}, ${NOW}, ${NOW})`;
const cardPayment = (id: string, status: string, hash: string) =>
  `INSERT INTO card_payments (id, user_id, wallet, merchant, amount, status, idempotency_key, authorization_data, expires_at, tx_hash, created_at, updated_at)
   VALUES ('${id}', 'u1', '0xa', 'Store', 1000000, '${status}', '${id}', '{}', ${NOW}, ${hash}, ${NOW}, ${NOW})`;
const mx = (id: string, status: string, hash: string, fee = 'NULL') =>
  `INSERT INTO mx_withdrawals (id, user_id, user_wallet, amount, status, idempotency_key, bridge, deposit_tx_hash, quote_fee_cents, created_at, updated_at)
   VALUES ('${id}', 'u${id.slice(-1)}', '0xa', 20000000, '${status}', '${id}', false, ${hash}, ${fee}, ${NOW}, ${NOW})`;
const okData = (extra: object = {}) => ({ status: 'completed', amountUsdc: '12.5', idempotencyKey: 'k', ...extra });

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

describe('preflight.sql (spec 005, phase 0)', () => {
  beforeAll(recreate);
  afterAll(() => withDb(ADMIN_URL, (c) => c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`)));

  it('is wrapped in a read-only transaction that is rolled back', () => {
    const sql = readFileSync(FILE, 'utf8').replace(/--.*$/gm, '').trim();
    expect(sql.startsWith('BEGIN TRANSACTION READ ONLY;')).toBe(true);
    expect(sql.endsWith('ROLLBACK;')).toBe(true);
    // Nothing that writes: neither DDL nor DML.
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i);
  });

  it('returns one row per expected check, all zero on clean data, and changes nothing', async () => {
    await withDb(URL, async (c) => {
      // One valid row per table.
      await c.query(`INSERT INTO drips (user_id, address, amount, status, tx_hash) VALUES ('u1', '0xa', 10000, 'confirmed', ${H(1)})`);
      await c.query(purchase(uuid(1), { status: 'deposited', forward: H(2), depositedAt: NOW }));
      await c.query(wd(uuid(2), 'completed', okData({ depositTxHash: H(3).slice(1, -1), providerPayoutId: 'p-1' })));
      await c.query(transfer(uuid(3), 'confirmed', H(4)));
      await c.query(cardPayment(uuid(4), 'not_collected', 'NULL')); // legitimate: expired without being broadcast
      await c.query(mx(uuid(5), 'sending', H(5), '600'));
    });
    const before = byCheck(runPreflight());
    const rows = runPreflight();
    const checks = byCheck(rows);

    expect(rows.map((r) => r.check).sort()).toEqual([...MUST_BE_ZERO, ...INFO].sort());
    for (const r of rows) expect(['info', 'must_be_zero']).toContain(r.kind);
    for (const name of MUST_BE_ZERO) expect({ name, count: checks[name].count }).toEqual({ name, count: 0 });
    expect(checks.postgres_version.detail).toMatch(/^\d+/);
    expect(checks.last_migration.detail).toMatch(/^\d{3}_.*\.sql$/);
    // Running the check twice does not change any count.
    for (const name of INFO.filter((n) => n.startsWith('rows_'))) expect(checks[name].count).toBe(before[name].count);
    expect(checks.rows_withdrawals.count).toBe(1);
  });

  it('detects every problem it is meant to detect', async () => {
    await recreate();
    await withDb(URL, async (c) => {
      for (let i = 0; i < 2; i++) await c.query(`INSERT INTO drips (user_id, address, amount, status, tx_hash) VALUES ('u1', '0xa', 10000, 'confirmed', ${H(9)})`);
      await c.query(purchase(uuid(1), { status: 'deposited', forward: H(8), depositedAt: NOW }));
      await c.query(purchase(uuid(2), { status: 'forwarding', forward: H(8) }));
      await c.query(purchase(uuid(3), { status: 'deposited' })); // no deposited_at
      const dup = { depositTxHash: H(7).slice(1, -1), providerPayoutId: 'p-dup' };
      await c.query(wd(uuid(10), 'completed', okData(dup)));
      await c.query(wd(uuid(11), 'completed', okData(dup)));
      await c.query(wd(uuid(12), 'weird', okData({ status: 'weird' })));
      await c.query(wd(uuid(13), 'completed', okData({ status: 'failed' })));
      await c.query(wd(uuid(14), 'completed', okData({ amountUsdc: '1e3' })));
      await c.query(wd(uuid(15), 'completed', okData({ amountUsdc: '0' })));
      await c.query(wd(uuid(16), 'completed', { amountUsdc: '1', idempotencyKey: 'k' })); // no status in the JSON
      await c.query(wd(uuid(17), 'completed', okData({ amountUsdc: 12.5 }))); // a number, not text
      await c.query(transfer(uuid(20), 'pending', 'NULL'));
      await c.query(cardPayment(uuid(21), 'collected', 'NULL'));
      await c.query(mx(uuid(31), 'sending', 'NULL'));
      await c.query(mx(uuid(32), 'completed', H(6), '-1'));
      await c.query(wd(uuid(18), 'completed', okData({ amountUsdc: '9223372036855' }))); // desborde
      await c.query(wd(uuid(19), 'completed', { status: 'completed', idempotencyKey: 'k' })); // no amount
      await c.query(wd(uuid(22), 'completed', okData({ amountUsdc: null })));
      await c.query(wd(uuid(23), 'completed', okData({ status: null })));
      for (const [n, col] of [[33, 'quote_receive_cents'], [34, 'final_fee_cents'], [35, 'final_receive_cents']] as const) {
        await c.query(mx(uuid(n), 'completed', H(n)));
        await c.query(`UPDATE mx_withdrawals SET ${col} = -1 WHERE id = '${uuid(n)}'`);
      }
    });
    const checks = byCheck(runPreflight());
    for (const name of MUST_BE_ZERO) expect({ name, detected: (checks[name].count ?? 0) >= 1 }).toEqual({ name, detected: true });
    // Each invalid row shows up in the check that corresponds to it.
    const expectRows: Record<string, string[]> = {
      withdrawals_amount_bad_format: [uuid(14), uuid(17), uuid(19), uuid(22)],
      withdrawals_amount_zero_or_overflow: [uuid(15), uuid(18)],
      withdrawals_status_json_missing_or_not_string: [uuid(16), uuid(23)],
      withdrawals_status_column_vs_json: [uuid(13), uuid(16), uuid(23)],
      withdrawals_unknown_status: [uuid(12)],
      transfers_pending_or_confirmed_without_hash: [uuid(20)],
      card_payments_collecting_without_hash: [uuid(21)],
      purchases_deposited_without_deposited_at: [uuid(3)],
      mx_sending_without_deposit_hash: [uuid(31)],
      mx_negative_amounts: [uuid(32), uuid(33), uuid(34), uuid(35)],
    };
    for (const [name, ids] of Object.entries(expectRows)) for (const id of ids) expect({ name, id, found: checks[name].detail.includes(id) }).toEqual({ name, id, found: true });
    expect(checks.withdrawals_amount_zero_or_overflow.count).toBe(2);
    expect(checks.mx_negative_amounts.count).toBe(4);
  });
});
