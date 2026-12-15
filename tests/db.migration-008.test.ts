import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import { testDbUrl } from './helpers';
import { migrateUntil } from './migrate-until';

// Spec 005, fase 1, criterios 5 y 8: la 008 conserva todos los datos existentes (solo agrega cosas) y el
// rollback documentado la deshace sin tocar filas. Base propia, migrada hasta la 007 con datos "de antes".

const ADMIN_URL = testDbUrl('postgres');
const DB = `offramp_m008_test_${process.pid}`;
const URL = testDbUrl(DB);
const ROLLBACK = path.resolve(import.meta.dirname, '../specs/005-database-audit/rollback-008.sql');
const TABLES = ['drips', 'settings', 'withdrawals', 'sim_mural_kv', 'purchases', 'coinflow_webhook_events', 'transfers', 'card_accounts', 'card_payments', 'mx_withdrawals'];
// Columnas que existían en la 007 (las de la 008 se excluyen al comparar).
const ADDED_COLUMNS = ['deposit_tx_hash', 'provider_payout_id', 'amount_usdc_units'];
const CONSTRAINTS_008 = [
  'withdrawals_status_known',
  'withdrawals_status_matches_data',
  'withdrawals_amount_format',
  'withdrawals_amount_positive',
  'transfers_hash_when_sent',
  'card_payments_hash_when_collecting',
  'purchases_deposited_at_when_deposited',
  'mx_withdrawals_hash_when_sending',
  'mx_withdrawals_quote_fee_not_negative',
  'mx_withdrawals_quote_receive_not_negative',
  'mx_withdrawals_final_fee_not_negative',
  'mx_withdrawals_final_receive_not_negative',
];

async function withDb<T>(url: string, fn: (c: pg.Client) => Promise<T>) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Todas las filas de todas las tablas, sin las columnas que agrega la 008, en UTC. */
function snapshot() {
  return withDb(URL, async (c) => {
    await c.query(`SET TIME ZONE 'UTC'`);
    const out: Record<string, unknown[]> = {};
    for (const t of TABLES) {
      const { rows } = await c.query(`SELECT * FROM ${t} ORDER BY 1`);
      out[t] = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !ADDED_COLUMNS.includes(k))));
    }
    return out;
  });
}

const objectsAddedBy008 = () =>
  withDb(URL, async (c) => {
    const idx = await c.query(
      `SELECT indexname FROM pg_indexes WHERE indexname IN ('drips_tx_hash', 'purchases_forward_tx_hash', 'withdrawals_deposit_tx_hash', 'withdrawals_provider_payout_id') ORDER BY 1`,
    );
    const con = await c.query(`SELECT conname FROM pg_constraint WHERE conname = ANY($1) ORDER BY 1`, [CONSTRAINTS_008]);
    const col = await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'withdrawals' AND column_name = ANY($1) ORDER BY 1`, [ADDED_COLUMNS]);
    const mig = await c.query(`SELECT name FROM schema_migrations WHERE name = '008_integrity_guards.sql'`);
    return {
      indexes: idx.rows.map((r) => r.indexname),
      constraints: con.rows.map((r) => r.conname),
      columns: col.rows.map((r) => r.column_name),
      migration: mig.rowCount,
    };
  });

describe('migration 008: existing data kept, rollback tested', () => {
  beforeAll(async () => {
    await withDb(ADMIN_URL, async (c) => {
      await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
      await c.query(`CREATE DATABASE ${DB}`);
    });
    await migrateUntil(URL, '007_mx_withdrawals.sql');
    // Una fila por tabla, como las que hay hoy en Railway (incluido un retiro a Colombia completo).
    await withDb(URL, async (c) => {
      const t = `'2026-11-15T03:00:00Z'`;
      await c.query(`INSERT INTO drips (user_id, email, address, amount, tx_hash, status, created_at) VALUES ('u1', 'a@example.test', '0xa', 10000, '0x${'1'.repeat(64)}', 'confirmed', ${t})`);
      await c.query(`INSERT INTO settings (key, value) VALUES ('faucet_paused', 'false')`);
      await c.query(`INSERT INTO sim_mural_kv (key, value) VALUES ('k', '{}')`);
      await c.query(
        `INSERT INTO withdrawals (id, user_id, status, created_at, updated_at, data) VALUES ('11111111-1111-4111-8111-111111111111', 'u1', 'completed', ${t}, ${t}, $1)`,
        [JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', status: 'completed', amountUsdc: '5.5', depositTxHash: `0x${'2'.repeat(64)}`, providerPayoutId: 'p-1', idempotencyKey: 'k' })],
      );
      await c.query(
        `INSERT INTO purchases (id, user_id, wallet_address, amount, total_cents, fees, status, forward_status, forward_tx_hash, deposited_at, created_at, updated_at)
         VALUES ('22222222-2222-4222-8222-222222222222', 'u1', '0xa', 50000000, 5316, '{"totalFeesCents":316}', 'deposited', 'confirmed', '0x${'3'.repeat(64)}', ${t}, ${t}, ${t})`,
      );
      await c.query(`INSERT INTO coinflow_webhook_events (dedupe_key, event_type, payment_id, purchase_id) VALUES ('p:Settled', 'Settled', 'p', '22222222-2222-4222-8222-222222222222')`);
      await c.query(
        `INSERT INTO transfers (id, sender_id, sender_wallet, recipient_id, recipient_email, recipient_wallet, amount, status, idempotency_key, authorization_data, expires_at, tx_hash, created_at, updated_at)
         VALUES ('33333333-3333-4333-8333-333333333333', 'u1', '0xa', 'u2', 'b@example.test', '0xb', 1000000, 'confirmed', 'k1', '{}', ${t}, '0x${'4'.repeat(64)}', ${t}, ${t})`,
      );
      await c.query(
        `INSERT INTO card_accounts (user_id, wallet, provider_account_id, access_token_sealed, access_expires_at, refresh_token_sealed, created_at, updated_at)
         VALUES ('u1', '0xa', 'acc', 'sealed', ${t}, 'sealed', ${t}, ${t})`,
      );
      await c.query(
        `INSERT INTO card_payments (id, user_id, wallet, merchant, amount, status, idempotency_key, authorization_data, expires_at, tx_hash, created_at, updated_at)
         VALUES ('44444444-4444-4444-8444-444444444444', 'u1', '0xa', 'Test Store', 2000000, 'collected', 'k2', '{}', ${t}, '0x${'5'.repeat(64)}', ${t}, ${t})`,
      );
      await c.query(
        `INSERT INTO mx_withdrawals (id, user_id, user_wallet, amount, status, idempotency_key, bridge, deposit_tx_hash, quote_fee_cents, quote_receive_cents, created_at, updated_at)
         VALUES ('55555555-5555-4555-8555-555555555555', 'u1', '0xa', 20000000, 'completed', 'k3', true, '0x${'6'.repeat(64)}', 11103, 25970, ${t}, ${t})`,
      );
    });
  });

  afterAll(() => withDb(ADMIN_URL, (c) => c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`)));

  it('applies 008 over existing data without changing a single row, and computes the new columns', async () => {
    const before = await snapshot();
    await migrate(URL, { log: () => undefined });
    expect(await snapshot()).toEqual(before);
    const [w] = await withDb(URL, async (c) => (await c.query(`SELECT deposit_tx_hash, provider_payout_id, amount_usdc_units FROM withdrawals`)).rows);
    expect(w).toEqual({ deposit_tx_hash: `0x${'2'.repeat(64)}`, provider_payout_id: 'p-1', amount_usdc_units: '5500000' });
    const added = await objectsAddedBy008();
    expect(added.indexes).toHaveLength(4);
    expect(added.constraints).toEqual([...CONSTRAINTS_008].sort());
    expect(added.columns).toEqual(['amount_usdc_units', 'deposit_tx_hash', 'provider_payout_id']);
    expect(added.migration).toBe(1);
  });

  it('the documented rollback removes everything 008 added and keeps every row', async () => {
    const before = await snapshot();
    await withDb(URL, (c) => c.query(readFileSync(ROLLBACK, 'utf8')));
    expect(await snapshot()).toEqual(before);
    expect(await objectsAddedBy008()).toEqual({ indexes: [], constraints: [], columns: [], migration: 0 });
    // Y se puede volver a aplicar: el runner la ve como pendiente.
    await migrate(URL, { log: () => undefined });
    expect((await objectsAddedBy008()).migration).toBe(1);
  });
});
