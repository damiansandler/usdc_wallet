# Decisions — spec 005

## Phase 0 build (2026-11-22)
- Ruling: build on the existing `build/data-model` branch instead of a new branch from `main` — it already holds the audit, proposal and spec this phase depends on, and `main` doesn't — cost if wrong: none, the branch is still unmerged.
- Ruling: the scripts accept the URL from stdin when it isn't a terminal, and `ALLOW_LOCAL_DB=1` / `BACKUP_DIR` overrides, only so the tests can run them against a local scratch database — the PM's normal run still uses the hidden prompt, refuses localhost and writes to `~/Backups/offramp` — cost if wrong: low, the overrides are documented as test-only.
- Ruling: the script tests use their own scratch databases (`offramp_backupsrc_test`, `offramp_preflight_test`) instead of `offramp_test` — other test files write to `offramp_test` in parallel, so dump-vs-count comparisons would be flaky — cost if wrong: none.
- Ruling: T1 proves "changes nothing" by checking the file statically (starts with `BEGIN TRANSACTION READ ONLY`, ends with `ROLLBACK`, no write statements) instead of counting commits in `pg_stat_database.xact_commit` as `tasks.md` first planned — a read-only transaction makes any write fail, and commit counters are shared by every session so the count would be flaky — cost if wrong: low.
- Ruling: the test reads `psql` output line by line, so a `detail` value containing a newline would confuse the test (not the check itself) — no current data has one — cost if wrong: a confusing test failure, never a false pass.
- Ruling: `db-backup.sh` checks only the tools it uses (`pg_dump`, `psql`); `db-restore-check.sh` checks its own (`pg_restore`, `psql`, `createdb`, `dropdb`, `pg_isready`) — spec §0.2 listed all five for the backup script, but checking tools a script doesn't use adds nothing — cost if wrong: none.
- Ruling: the database URL is passed to `psql`/`pg_dump` as an argument, so while they run (seconds) another user of the same Mac could see it with `ps` — it is never printed, written to a file or kept in shell history; splitting it into `PGPASSWORD` would mean parsing URLs in bash 3.2, more fragile than the risk on a single-user Mac — cost if wrong: low on the PM's own Mac; revisit for shared machines.
- Ruling: "points to this Mac" is decided by asking the server how we reached it (`inet_server_addr()`: unix socket or loopback), plus a text filter before connecting — a text filter alone can't cover every way to write a local URL — cost if wrong: low (the backup only reads).
- Ruling: `RESTORE_DB` (test-only) accepts `offramp_restore_check` or `offramp_restore_check_<digits>`, and the script tests use per-process database names — two test runs at once (the refuter and the Stop hook) dropped each other's fixed databases and made a case fail; the script still can never touch any other database — cost if wrong: none.

## Phase 0 run on Railway (2026-11-23, done by the build session at the PM's request)
- **Pre-flight on Railway** (read-only query in the Postgres service's *Data* tab): all 14 `must_be_zero` checks = 0.
  Info: Postgres **18.6**; current user can create roles: **yes**; last migration `007_mx_withdrawals.sql` (8 applied);
  rows: drips 1, purchases 8, withdrawals 0, mx_withdrawals 6, transfers 3, card_accounts 2, card_payments 1,
  coinflow_webhook_events 12, settings 0, sim_mural_kv 0; withdrawals stuck in `quoted`: 0.
- **Railway facts:** plan is **Trial**; native backups need Pro (the *Backups* tab only lists existing ones; none exist).
  The database has **no public URL** (`DATABASE_URL` is `*.railway.internal`; no TCP proxy), so `scripts/db-backup.sh`
  can't reach it from the Mac, and the Mac's `pg_dump` 17 is older than the server's 18.
- Ruling (PM approved "Sí, exportalos"): back up by exporting every table as JSON through a read-only query in the *Data*
  tab instead of `pg_dump` — no public access opened, nothing installed; the schema is already in `db/migrations/`, and
  migration `008` adds constraints/columns without changing data — cost if wrong: a restore needs the JSON loader below
  instead of `pg_restore`.
- **Backup:** `~/Backups/offramp/railway-20261123-pre008.json` (27,081 bytes, mode 600, folder 700),
  SHA-256 `315cc58a34b1ff1a2f035fea90f85205fb8673c4bfa9144000daaa21e0b522af` — identical to the hash computed in the browser
  on the Railway export. Contains user emails: keep private, delete after phase 1 is validated.
- **Restore check:** loaded into a scratch `offramp_restore_check` (migrations 001–007 + `json_populate_recordset` per table):
  row counts equal for all 11 tables and every row identical to the backup (compared as JSON in UTC); pre-flight on the
  restored copy: 0 on all 14 checks. Scratch database dropped.
- Phase 0 criteria 3, 4 and 5: met (criterion 4 with the JSON backup instead of a dump, per the ruling above).

## Phase 1 build (2026-11-23)
- Ruling: `tests/migrate-until.ts` migrates a scratch database only up to a given file, so the pre-flight test and
  the 008 tests can build the "before 008" state — `scripts/migrate.mjs` is unchanged — cost if wrong: none (test only).
- Ruling: the pre-flight test now stops its scratch database at `007`, because the check is meant to run before
  `008` and `008` itself rejects the bad rows the test seeds — cost if wrong: none.
- Ruling: rollback lives in `specs/005-database-audit/rollback-008.sql` (outside `db/migrations`, so it never runs on
  its own); it also removes the `schema_migrations` row so the runner would re-apply `008` — tested in
  `tests/db.migration-008.test.ts` — cost if wrong: low.
- Ruling: the fakes in `purchases.flow`, `transfers.flow` and `transfers.http` tests now produce unique hashes and
  payout ids (random), like the real chain and provider; no assertion depended on the old fixed values — cost if wrong: none.
- **Rehearsal with real data (T8):** the phase 0 JSON backup of Railway loaded into a local scratch database at `007`,
  then `008` applied with the real runner (`scripts/migrate.mjs`): `migrated: 008_integrity_guards.sql`, all rows kept
  (drips 1, purchases 8, transfers 3, card_payments 1, mx_withdrawals 6, webhooks 12, card_accounts 2). Scratch dropped.
  Nothing touched Railway.
- Known limit (refuter, low): hash uniqueness is case-sensitive (`0xABC…` ≠ `0xabc…` for the index), the same as the
  existing unique hashes since `003`/`006`/`007`; viem always returns lowercase, so no app path produces both forms.
  Not changed in this phase.
- Note: Postgres 18 (Railway) makes generated columns `VIRTUAL` by default; `008` declares them `STORED` explicitly,
  which the unique indexes need. The local rehearsal ran on 17; the pre-flight is re-run on Railway right before deploy.

## Phase 1 deployed (2026-11-23)
- PM approved ("Sí, aplicala"). Pre-flight re-run on Railway right before: all 14 `must_be_zero` = 0, row counts equal
  to the phase 0 backup.
- Merged `build/data-model` into `main` (`c5cf4a3`); Railway redeployed; `/` → 200 and `POST /api/purchases/quote`
  without a session → 401.
- Checked on Railway (read-only query): last migration `008_integrity_guards.sql` (applied 2026-11-23 03:07:34 UTC);
  12 constraints, 4 unique indexes and 3 generated columns present; rows drips/purchases/transfers/card_payments/
  mx_withdrawals/webhooks = 1/8/3/1/6/12, the same as before.
- The phase 0 backup (`~/Backups/offramp/railway-20261123-pre008.json`) can now be deleted (it holds user emails).
