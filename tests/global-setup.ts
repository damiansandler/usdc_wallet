import pg from 'pg';
import { migrate } from '../scripts/migrate.mjs';

/** Before running the tests: migrates the test database and leaves it empty. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL || 'postgres://localhost:5432/offramp_test';
  if (!/offramp_test|_test\b/.test(url)) throw new Error(`Refusing to wipe a non-test database: ${url}`);
  await migrate(url, { log: () => undefined });
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query('TRUNCATE drips, settings, withdrawals, sim_mural_kv, purchases, coinflow_webhook_events, transfers, card_accounts, card_payments, mx_withdrawals, rate_limits RESTART IDENTITY');
  await client.end();
}
