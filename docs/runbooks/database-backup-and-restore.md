# Database: pre-flight check, backup and restore check

**When:** before any migration that changes existing tables on Railway (spec 005, phases 1 and 2),
or whenever you want a copy of the Railway database. Everything runs on your Mac; nothing here
changes the Railway database.

**What you need:**
- PostgreSQL client tools: `brew install postgresql@17` (the scripts also find them in
  `/opt/homebrew/opt/postgresql@17/bin` if they aren't on your `PATH`).
- The local PostgreSQL running, for the restore check: `brew services start postgresql@17`.
- The repo open in a terminal, in the project folder (`offramp-usdc`).
- The Railway database URL (next section). **It's a password**: don't paste it into chat, notes,
  files or commits.

## 1. Find the database URL in Railway
*Railway menu names below are from its dashboard at the time of writing and may move; they are not
listed in `docs/providers/`.*

Railway → project → **Postgres** service → **Variables** → copy `DATABASE_PUBLIC_URL`.
- If there is no `DATABASE_PUBLIC_URL`, the database has no public access (TCP proxy off). Either
  enable it temporarily (Postgres service → *Settings* → *Networking* → TCP proxy), or use the
  Railway CLI (`railway connect Postgres`) for the pre-flight check. Turn the proxy off afterwards
  if you turned it on just for this.
- `DATABASE_URL` (internal) only works from inside Railway; it won't work from your Mac.

## 2. Run the pre-flight check on Railway
The check is read-only (it runs inside a read-only transaction that ends in `ROLLBACK`).

**Option A, Railway's query tab:** Postgres service → **Data** → *Query* → paste the whole content of
`specs/005-database-audit/preflight.sql` → run.

**Option B, terminal:**
```bash
read -rs RAILWAY_DB_URL
```
(paste the URL, press Enter; nothing is shown and it isn't saved in your history)
```bash
psql "$RAILWAY_DB_URL" -X -f specs/005-database-audit/preflight.sql
```
```bash
unset RAILWAY_DB_URL
```

**Reading the result:** one row per check.
- `must_be_zero` rows must all show `0`. If any shows more than 0, **stop: don't migrate**. Paste
  the result into `specs/005-database-audit/decisions.md` (the `detail` column lists ids and
  hashes only, no personal data) and decide row by row with the build session.
- `info` rows are context: Postgres version, whether the user can create roles, last migration,
  row counts.

## 3. Back up
```bash
bash scripts/db-backup.sh pre008
```
(`pre008` is a label for the file name; use `pre009` before the next migration.)

It asks for the URL with a hidden prompt, then:
1. checks `pg_dump` and `psql` are installed and `pg_dump` isn't older than the server;
2. creates `~/Backups/offramp` (private: only your user can open it);
3. writes `railway-<date>-pre008.dump` and `railway-<date>-pre008.dump.counts` (rows per table);
4. prints the file, its SHA-256 and the next command.

Any error stops the script with `ERROR: …` and a non-zero exit; a failed dump leaves no file behind.
Common errors:
| Message | What to do |
|---|---|
| `'pg_dump' not found` | `brew install postgresql@17` |
| `could not connect to the database` | wrong URL, or the TCP proxy is off (section 1) |
| `pg_dump N is older than the server` | `brew install postgresql@<server version>` |
| `that URL points to this Mac` | you pasted a local URL; copy `DATABASE_PUBLIC_URL` from Railway |
| `that URL points to this Mac` with the right Railway URL | unexpected: Railway's proxy reached Postgres through a local address. Don't work around it; tell the build session (the server-side check in `db-backup.sh` would need adjusting) |

**Optional, Railway's own backup:** Postgres service → *Backups* → create a manual backup, if your
plan shows that tab (*not verified for this project*). It doesn't replace the dump above.

### 3b. If the database has no public URL (or `pg_dump` is too old): JSON export
Used on 2026-11-23 (Trial plan, no public URL, server on Postgres 18). In the Postgres service's *Data* tab, run a
read-only query that returns every table as one JSON document (add any new table to the list; `rate_limits` is left out on purpose, it only holds request counters):
```sql
SELECT json_build_object('exported_at', now(), 'tables', json_build_object(
  'schema_migrations', (SELECT coalesce(json_agg(t ORDER BY name), '[]'::json) FROM schema_migrations t),
  'drips', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM drips t),
  'settings', (SELECT coalesce(json_agg(t ORDER BY key), '[]'::json) FROM settings t),
  'withdrawals', (SELECT coalesce(json_agg(t ORDER BY created_at, id), '[]'::json) FROM withdrawals t),
  'sim_mural_kv', (SELECT coalesce(json_agg(t ORDER BY key), '[]'::json) FROM sim_mural_kv t),
  'purchases', (SELECT coalesce(json_agg(t ORDER BY created_at, id), '[]'::json) FROM purchases t),
  'coinflow_webhook_events', (SELECT coalesce(json_agg(t ORDER BY id), '[]'::json) FROM coinflow_webhook_events t),
  'transfers', (SELECT coalesce(json_agg(t ORDER BY created_at, id), '[]'::json) FROM transfers t),
  'card_accounts', (SELECT coalesce(json_agg(t ORDER BY user_id), '[]'::json) FROM card_accounts t),
  'card_payments', (SELECT coalesce(json_agg(t ORDER BY created_at, id), '[]'::json) FROM card_payments t),
  'mx_withdrawals', (SELECT coalesce(json_agg(t ORDER BY created_at, id), '[]'::json) FROM mx_withdrawals t))) AS backup
```
Save the result to
`~/Backups/offramp/railway-<date>-<label>.json` (`chmod 600`) and check its SHA-256 against the one computed in the
browser. To restore it: create a database, run the migrations up to the same version, then for each table
`INSERT INTO <table> SELECT * FROM json_populate_recordset(null::<table>, <json>->'tables'->'<table>')` in one
transaction, and compare row counts.

## 4. Check the backup restores
```bash
bash scripts/db-restore-check.sh ~/Backups/offramp/railway-<date>-pre008.dump
```
It restores the dump into a throw-away local database called `offramp_restore_check` (the only name
it accepts), then:
1. stops with `RESTORE FAILED` and `pg_restore`'s messages if anything goes wrong;
2. compares the rows of every table with the `.counts` file and prints a table; any difference is
   marked `<-- DIFFERENT` and the script fails;
3. runs the pre-flight check on the restored copy (for information);
4. deletes `offramp_restore_check` at the end, also when it fails.

`RESULT: restore OK…` means the backup is good. If counts differ because the app was in use during
the backup, run the backup again; if they still differ, don't migrate.

Record in `decisions.md`: date, dump file name, SHA-256, "restore OK".

## 5. Keep the backup private, then delete it
The dump contains user emails and Bre-B keys (recipients' phone numbers or ID numbers). Keep it in
`~/Backups/offramp` on your Mac only: not in the repo, not in iCloud/Dropbox/Google Drive, not sent
to anyone. Delete it once the phase it protects has been validated in production:
```bash
rm ~/Backups/offramp/railway-<date>-pre008.dump ~/Backups/offramp/railway-<date>-pre008.dump.counts
```

## 6. Emergency restore (your decision only)
Only if a migration broke the production data and a forward fix isn't possible. This **replaces**
data: anything written after the backup is lost.
1. Stop the `usdc_wallet` service in Railway (so nothing writes).
2. Create a new, empty Postgres database (a new Railway Postgres service, or a new database in the
   same one).
3. Restore into it:
   ```bash
   read -rs NEW_DB_URL
   ```
   ```bash
   pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname="$NEW_DB_URL" ~/Backups/offramp/<file>.dump
   ```
   ```bash
   unset NEW_DB_URL
   ```
4. Point the app's `DATABASE_URL` to the new database and start the service.
5. Write down what happened in `decisions.md`.

This procedure has been rehearsed locally (section 4), not against production.
