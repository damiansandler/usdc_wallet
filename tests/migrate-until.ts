import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

// Migrates a test database only up to a given migration (inclusive), just like scripts/migrate.mjs:
// it lets us test the "before" state of a migration (pre-flight check, existing data, rollback).

const DIR = path.resolve(import.meta.dirname, '../db/migrations');

export async function migrateUntil(url: string, lastFile: string) {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  if (!files.includes(lastFile)) throw new Error(`Unknown migration ${lastFile}`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    for (const file of files) {
      if (file > lastFile) break;
      await c.query('BEGIN');
      await c.query(readFileSync(path.join(DIR, file), 'utf8'));
      await c.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [file]);
      await c.query('COMMIT');
    }
  } finally {
    await c.end();
  }
}
