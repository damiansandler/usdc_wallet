# Tasks — spec 005, phase 0 only

Scope: pre-flight check, backup / restore-check scripts, runbook. No migrations (`008`/`009`),
no application code, no deploy. Phases 1 and 2 get their own task list after the PM approves phase 0.

## T1 — Pre-flight check is tested ✅
Covers: phase 0 criterion 1.
1. `specs/005-database-audit/preflight.sql` already exists (written during `/spec`).
2. New test `tests/preflight.test.ts`: runs the file with `psql` against `offramp_test` and checks
   - it exits 0 and returns one row per expected check name (list in the test);
   - every row's `kind` is `info` or `must_be_zero`;
   - it changes nothing: `pg_stat_database.xact_commit` doesn't count a commit from it and the
     table row counts are the same before and after (the script ends in `ROLLBACK`);
   - each `must_be_zero` check really detects its problem: in a scratch database
     (`offramp_preflight_test`, migrated, seeded with one bad row per check) every check returns ≥ 1,
     and in a clean seeded copy every check returns 0.
3. Run `npx vitest run tests/preflight.test.ts`, lint.

## T2 — Backup and restore-check scripts ✅
Covers: phase 0 criteria 2 (scripts run on the Mac, check tools, create the folder, stop on any
error incl. `pg_restore`, compare counts automatically).
1. `scripts/db-backup.sh` and `scripts/db-restore-check.sh` as described in spec §0.2.
   Test hooks (documented, never needed by the PM): `BACKUP_DIR` (default `~/Backups/offramp`),
   `ALLOW_LOCAL_DB=1` (lets tests back up a local database), URL read from stdin when not a terminal.
2. New test `tests/db-backup-scripts.test.ts` (sequential, its own scratch databases
   `offramp_backupsrc_test`, never `offramp_test` or `offramp_dev`):
   - normal run: dump + `.counts` created with `600` permissions in a folder created with `700`;
     restore-check exits 0 and reports equal counts;
   - missing tool (restricted `PATH`) → non-zero exit and an install hint;
   - empty URL, and a localhost URL without `ALLOW_LOCAL_DB` → refused;
   - corrupted dump → restore-check exits non-zero and shows the `pg_restore` error;
   - count mismatch (edited `.counts`) → non-zero exit naming the table;
   - restore-check refuses any target name other than `offramp_restore_check` and always drops it at the end;
   - the URL never appears in the script output or in any file written.
3. Run the test, lint (`shellcheck` if installed; otherwise `bash -n`).

## T3 — Runbook ✅
Covers: phase 0 criterion 2b.
1. `docs/runbooks/database-backup-and-restore.md`: when to use it, prerequisites, where the URL is
   in Railway, running both scripts, reading the output, private storage and deletion, optional
   Railway-native backup (to verify), emergency restore (PM decision only), running the pre-flight
   on Railway and where to paste its result.
2. Add it to `docs/runbooks/README.md`.

## T4 — Railway run ✅ — done 2026-11-23 (see decisions.md)
Covers: phase 0 criteria 3, 4, 5. Needs the PM with Railway access: run the pre-flight, run the
backup and restore check, record the results and Railway facts in `decisions.md`. Marked ⚠️ until done.

## Result (2026-11-22)
- T1: `tests/preflight.test.ts` (3 tests); refuter approved. Proven to fail when a check is broken.
- T2: `tests/db-backup-scripts.test.ts` (8 tests); refuter approved after one round of fixes.
- T3: runbook linked from `docs/runbooks/README.md`.
- Full suite 349 passed / 2 skipped (live), `tsc`, `eslint src tests` and `next build` green.
- T4 done 2026-11-23: pre-flight all 0 on Railway; JSON backup verified (hash + full row-by-row restore).

---

# Tasks — spec 005, phase 1 (approved 2026-11-23)

Scope: migration `008_integrity_guards.sql`, test fakes, tests. Local only: `008` is not applied to Railway and
nothing is deployed until the PM approves the results.

## T5 — Integrity and amount tests, written first ✅
Covers: phase 1 criteria 1–4 (spec §1.1–1.3) and the `NULL`/missing-key table.
1. `tests/db.integrity.test.ts` (runs against `offramp_test`, own ids/hashes so it doesn't clash with other files):
   unique hashes and payout ids; `withdrawals` status known / matches `data`; `NULL`, missing and non-string
   `status`/`amountUsdc`; the four lifecycle invariants (violating update rejected, legitimate path accepted,
   incl. `card_payments` `approved → not_collected` with no hash); negative MXN amounts rejected, `NULL` accepted;
   generated columns follow `updateWithdrawal` merges.
2. `tests/db.amounts.test.ts`: the amount table of spec §1.4 through real `withdrawals` inserts, plus 200 random
   valid amounts compared with `usdcToOnchainUnits()`.
3. Run them before the migration exists: they must fail for the right reason (no constraint / no column).

## T6 — Migration `008_integrity_guards.sql` and unique test fakes ✅
Covers: phase 1 criteria 1–4 and 6; spec §1.4.
1. `db/migrations/008_integrity_guards.sql` exactly as spec §1.1–1.3 (NULL-safe `coalesce(…, false)` checks,
   `amount_usdc_units … STORED NOT NULL`).
2. Run the full suite; every failure caused by fakes reusing hashes or payout ids is fixed in the fake (unique
   values), never by loosening an assertion. Files expected: `tests/purchases.flow.test.ts` fake chain,
   `tests/transfers.flow.test.ts`, `tests/transfers.http.test.ts` fixtures.
3. Full suite green.

## T7 — Existing data kept, rollback documented and tested ✅
Covers: phase 1 criteria 5 and 8.
1. `tests/db.migration-008.test.ts`: in a scratch database migrated to `007`, insert one row per table (including
   a Colombia cash-out), apply `008`, check every row is unchanged and the generated columns are computed; then
   run `specs/005-database-audit/rollback-008.sql` and check every object `008` added is gone and the data is intact.
2. `specs/005-database-audit/rollback-008.sql`: drops what `008` adds (not a migration file, so it never runs by itself).

## T8 — Rehearsal with the real Railway data (local) ✅
Covers: phase 1 criterion 7 (the Railway pre-flight already ran in phase 0).
Load the phase 0 JSON backup into a scratch database at `007`, apply `008`, confirm it succeeds and every row is
kept. Recorded in `decisions.md`; the scratch database is dropped. Nothing touches Railway.

## Phase 1 result (2026-11-23)
- T5/T6: `tests/db.integrity.test.ts` (21), `tests/db.amounts.test.ts` (21), written first and seen failing for the
  right reason; refuter approved. Fakes made unique, no assertion changed.
- T7: `tests/db.migration-008.test.ts` (2): existing rows unchanged by `008`; rollback removes all 12 constraints,
  4 indexes and 3 columns and keeps every row; `008` re-applies after rollback.
- T8: real Railway data (phase 0 backup) migrated locally to `008` with every row kept.
- Not done on purpose: `008` is NOT applied to Railway; waiting for the PM.
