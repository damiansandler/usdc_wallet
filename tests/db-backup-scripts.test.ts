import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import { testDbEnv, testDbUrl } from './helpers';

// Spec 005, phase 0, criterion 2: the backup and verification scripts run on the Mac, check
// their tools, create the folder, stop on any error (including pg_restore's) and
// compare the counts on their own. They use their own database, never offramp_test or offramp_dev.

const ROOT = path.resolve(import.meta.dirname, '..');
const BACKUP = path.join(ROOT, 'scripts/db-backup.sh');
const RESTORE = path.join(ROOT, 'scripts/db-restore-check.sh');
const ADMIN_URL = testDbUrl('postgres');
// Unique names per process: two parallel runs (e.g. the reviewer and the hook) don't step on each other.
const SRC_DB = `offramp_backupsrc_test_${process.pid}`;
const RESTORE_DB = `offramp_restore_check_${process.pid}`;
const SRC_URL = testDbUrl(SRC_DB);

let workDir: string;

async function admin(sql: string) {
  const c = new pg.Client({ connectionString: ADMIN_URL });
  await c.connect();
  try {
    return await c.query(sql);
  } finally {
    await c.end();
  }
}

function run(script: string, args: string[], opts: { input?: string; env?: Record<string, string> } = {}) {
  const r = spawnSync('bash', [script, ...args], {
    input: opts.input ?? '',
    encoding: 'utf8',
    env: { ...process.env, ...testDbEnv(), RESTORE_DB, ...opts.env },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function backup(dir: string, input = `${SRC_URL}\n`, env: Record<string, string> = {}) {
  return run(BACKUP, ['test'], { input, env: { BACKUP_DIR: dir, ALLOW_LOCAL_DB: '1', ...env } });
}

const dumpIn = (dir: string) => {
  const f = readdirSync(dir).find((n) => n.endsWith('.dump'));
  if (!f) throw new Error(`no dump in ${dir}`);
  return path.join(dir, f);
};

/** PATH with the basics and no Postgres. /usr/bin is not enough: on Linux `pg_dump` lives right there. */
function pathWithoutPostgres() {
  const bin = path.join(workDir, 'basic-tools');
  mkdirSync(bin);
  for (const tool of ['bash', 'dirname', 'grep']) {
    symlinkSync(['/usr/bin', '/bin'].map((d) => path.join(d, tool)).find((f) => existsSync(f))!, path.join(bin, tool));
  }
  return bin;
}

async function databaseExists(name: string) {
  return (await admin(`SELECT 1 FROM pg_database WHERE datname = '${name}'`)).rowCount === 1;
}

// Runs pg_dump, pg_restore and real databases: it may take several seconds per case.
describe('db-backup.sh / db-restore-check.sh (spec 005, phase 0)', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    workDir = mkdtempSync(path.join(tmpdir(), 'offramp-backup-test-'));
    await admin(`DROP DATABASE IF EXISTS ${SRC_DB} WITH (FORCE)`);
    await admin(`CREATE DATABASE ${SRC_DB}`);
    await migrate(SRC_URL, { log: () => undefined });
    const c = new pg.Client({ connectionString: SRC_URL });
    await c.connect();
    await c.query(`INSERT INTO drips (user_id, address, amount, status) VALUES ('u1', '0xa', 10000, 'confirmed'), ('u2', '0xb', 10000, 'pending')`);
    await c.query(`INSERT INTO settings (key, value) VALUES ('faucet_paused', 'false')`);
    await c.end();
  });

  afterAll(async () => {
    await admin(`DROP DATABASE IF EXISTS ${SRC_DB} WITH (FORCE)`);
    await admin(`DROP DATABASE IF EXISTS ${RESTORE_DB} WITH (FORCE)`);
    rmSync(workDir, { recursive: true, force: true });
  });

  it('backs up into a private folder it creates, and the restore check passes with equal counts', async () => {
    const dir = path.join(workDir, 'nested', 'backups');
    const b = backup(dir);
    expect(b.code, b.out).toBe(0);
    const dump = dumpIn(dir);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(dump).mode & 0o777).toBe(0o600);
    expect(statSync(`${dump}.counts`).mode & 0o777).toBe(0o600);
    expect(readFileSync(`${dump}.counts`, 'utf8')).toContain('drips|2');
    expect(b.out).toMatch(/SHA-256: +[0-9a-f]{64}/);

    const r = run(RESTORE, [dump]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('RESULT: restore OK');
    expect(r.out).toContain('Pre-flight on the restored copy');
    expect(await databaseExists(RESTORE_DB)).toBe(false); // dropped when done
  });

  it('never shows or writes the database URL', () => {
    const dir = path.join(workDir, 'secret-check');
    const b = backup(dir);
    expect(b.code, b.out).toBe(0);
    expect(b.out).not.toContain(SRC_URL);
    for (const f of readdirSync(dir)) expect(readFileSync(path.join(dir, f)).includes(SRC_URL)).toBe(false);
  });

  it('stops with an install hint when a tool is missing', () => {
    const env = { PATH: pathWithoutPostgres(), PG_BIN_FALLBACK: '/nonexistent' };
    const r = backup(path.join(workDir, 'no-tools'), `${SRC_URL}\n`, env);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('brew install postgresql@17');
    // With a valid dump, so the script reaches the tools check.
    const dir = path.join(workDir, 'tools-restore');
    expect(backup(dir).code).toBe(0);
    const r2 = run(RESTORE, [dumpIn(dir)], { env });
    expect(r2.code).not.toBe(0);
    expect(r2.out).toContain('brew install postgresql@17');
  });

  it('refuses an empty URL, a non-Postgres URL and a local URL without the test override', () => {
    const dir = path.join(workDir, 'refused');
    expect(backup(dir, '\n').out).toContain('no database URL');
    expect(backup(dir, 'https://example.test\n').code).not.toBe(0);
    const local = run(BACKUP, ['test'], { input: `${SRC_URL}\n`, env: { BACKUP_DIR: dir, ALLOW_LOCAL_DB: '' } });
    expect(local.code).not.toBe(0);
    expect(local.out).toContain('points to this Mac');
    // Other ways of writing a local database: the text filter or the server reject them.
    for (const url of [
      `postgres:///${SRC_DB}`,
      `postgres://LOCALHOST:5432/${SRC_DB}`,
      `postgres://[::1]:5432/${SRC_DB}`,
      `postgres://127.0.0.1:5432/${SRC_DB}`,
      `postgres://0.0.0.0:5432/${SRC_DB}`,
      `postgres://localhost`,
      `postgresql://u@/${SRC_DB}?host=/tmp`,
    ]) {
      const r = run(BACKUP, ['test'], { input: `${url}\n`, env: { BACKUP_DIR: dir, ALLOW_LOCAL_DB: '' } });
      expect({ url, code: r.code, refused: r.out.includes('points to this Mac') }).toEqual({ url, code: 1, refused: true });
    }
  });

  it('fails loudly when the dump is corrupted', async () => {
    const dir = path.join(workDir, 'corrupt');
    expect(backup(dir).code).toBe(0);
    const dump = dumpIn(dir);
    const bytes = readFileSync(dump);
    writeFileSync(dump, bytes.subarray(0, Math.floor(bytes.length / 2))); // archivo truncado
    const r = run(RESTORE, [dump]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('RESTORE FAILED');
    expect(r.out).toContain('pg_restore:'); // shows pg_restore's real message
    expect(await databaseExists(RESTORE_DB)).toBe(false); // also dropped on failure
  });

  it('fails and names the table when the row counts differ', () => {
    const dir = path.join(workDir, 'mismatch');
    const b = backup(dir);
    expect(b.code, b.out).toBe(0);
    const dump = dumpIn(dir);
    const counts = readFileSync(`${dump}.counts`, 'utf8').replace('drips|2', 'drips|3');
    writeFileSync(`${dump}.counts`, counts);
    const r = run(RESTORE, [dump]);
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/drips +3 +2 +<-- DIFFERENT/);
  });

  it('only ever uses offramp_restore_check as the scratch database', () => {
    const dir = path.join(workDir, 'target');
    expect(backup(dir).code).toBe(0);
    for (const name of ['offramp_dev', 'offramp_test', SRC_DB, 'offramp_restore_check_x', 'offramp_restore_checker']) {
      const r = run(RESTORE, [dumpIn(dir)], { env: { RESTORE_DB: name } });
      expect(r.code).not.toBe(0);
      expect(r.out).toContain('only offramp_restore_check is allowed');
    }
  });

  it('refuses a missing dump or a dump without its counts file', () => {
    expect(run(RESTORE, []).code).not.toBe(0);
    expect(run(RESTORE, ['/nonexistent.dump']).out).toContain('file not found');
    const lone = path.join(workDir, 'lone.dump');
    writeFileSync(lone, 'x');
    expect(run(RESTORE, [lone]).out).toContain('row counts not found');
    writeFileSync(`${lone}.counts`, ''); // empty backup or from another database
    expect(run(RESTORE, [lone]).out).toContain('no schema_migrations table');
  });
});
