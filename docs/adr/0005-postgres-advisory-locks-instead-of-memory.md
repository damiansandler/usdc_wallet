# 0005. Postgres for all state, with advisory locks instead of in-memory state

- **Status:** accepted
- **Date:** 2026-11
- **Decided by:** build

## Context
Several rules need mutual exclusion: per-user limits (faucet, purchases, transfers), one treasury
transaction at a time (nonce order), and one actor advancing each cash-out or purchase. An earlier
version kept some of this in process memory, which breaks with more than one instance or a restart.

## Decision
- Postgres in every environment (local, tests, Railway); only `DATABASE_URL` changes. Plain SQL
  migrations in `db/migrations/`, applied on startup; an applied migration is never edited.
- No shared in-process state. Exclusion with Postgres advisory locks: `pg_advisory_xact_lock` when
  a check and an insert must be atomic (limits), `withAdvisoryLock` / `withAdvisoryTryLock` around
  treasury sends and operation progress.
- Balances are never stored: they're read from the chain.

## Consequences
- Works with several instances and survives restarts.
- Each lock in use holds a database connection, taken from connections reserved for locks (12, plus 6 and 4
  for locks taken inside another one). Waiting for one with `withAdvisoryLock` holds none: each
  instance serves its requests in order of arrival, and only the first in line asks again every 25 to 50 ms.
  Between instances the order isn't guaranteed. `pg_advisory_xact_lock` does hold its connection while it
  waits, so those transactions only run short queries. (Changed 2026-12-15; before, 40 simultaneous requests from one
  account could leave everyone waiting for about 10 seconds.)
- One instance can open up to 42 connections.
- Tests need a real Postgres (`offramp_test`).
