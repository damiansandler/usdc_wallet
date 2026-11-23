# Decisions — spec 005

## Phase 0 build (2026-11-22)
- Ruling: build on the existing `build/data-model` branch instead of a new branch from `main` — it already holds the audit, proposal and spec this phase depends on, and `main` doesn't — cost if wrong: none, the branch is still unmerged.
- Ruling: the scripts accept the URL from stdin when it isn't a terminal, and `ALLOW_LOCAL_DB=1` / `BACKUP_DIR` overrides, only so the tests can run them against a local scratch database — the PM's normal run still uses the hidden prompt, refuses localhost and writes to `~/Backups/offramp` — cost if wrong: low, the overrides are documented as test-only.
- Ruling: the script tests use their own scratch databases (`offramp_backupsrc_test`, `offramp_preflight_test`) instead of `offramp_test` — other test files write to `offramp_test` in parallel, so dump-vs-count comparisons would be flaky — cost if wrong: none.
- Ruling: T1 proves "changes nothing" by checking the file statically (starts with `BEGIN TRANSACTION READ ONLY`, ends with `ROLLBACK`, no write statements) instead of counting commits in `pg_stat_database.xact_commit` as `tasks.md` first planned — a read-only transaction makes any write fail, and commit counters are shared by every session so the count would be flaky — cost if wrong: low.
- Ruling: the test reads `psql` output line by line, so a `detail` value containing a newline would confuse the test (not the check itself) — no current data has one — cost if wrong: a confusing test failure, never a false pass.
