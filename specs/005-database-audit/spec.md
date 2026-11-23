Status: approved — phases 0 and 1 (PM, 2026-11-22 and 2026-11-23). Phase 2 starts only after the PM approves the phase 1 results.

# SPEC 005 (phases 0–2): Database preparation, integrity guards and Colombia cash-out idempotency

Part of the data model plan in [proposal.md](proposal.md) (revision 2) and [audit.md](audit.md).
This spec covers **phases 0, 1 and 2 only**. Phases 3–6 and the renaming (spec 006) get their own
specs later. Each phase is built, validated and approved **separately**: no phase starts until
the PM approves the previous one, and nothing reaches Railway without the PM's go-ahead.

## Goal
Make the database itself refuse the mistakes that could duplicate or corrupt a money operation,
and stop a double tap on *Send → Cash → Colombia* from creating two cash-outs, without changing
how any flow works for the user and without losing data.

## Phases and gates

| Phase | What | Changes production? | Gate before it starts |
|---|---|---|---|
| 0 | Pre-flight check + backup procedure | No (read-only) | This spec approved |
| 1 | Integrity guards (migration `008`) | Yes, schema only | Phase 0 run on Railway with all checks at 0 + backup verified + PM approval |
| 2 | Colombia cash-out idempotency (migration `009` + code) | Yes | Phase 1 deployed and validated + PM approval |

Builds run on `build/data-model` (or a branch per phase from it). No `/deploy` without the PM.

---

## Phase 0 — Preparation

### 0.1 Pre-flight check
File: [preflight.sql](preflight.sql) (already written, read-only, wrapped in a
`READ ONLY` transaction that ends in `ROLLBACK`). It returns one table, one row per check:
- `info`: Postgres version, whether the current user can create roles, last applied migration,
  row counts, withdrawals stuck before the payout.
- `must_be_zero`: duplicate hashes and provider payout ids, unknown or inconsistent `withdrawals`
  statuses, `withdrawals` amounts with a bad format, zero or overflow, each lifecycle invariant of
  phase 1, negative MXN amounts.

**Who runs it:** the PM, in Railway's query tab or with `psql`, before migration `008` and again
before `009`. The output is pasted into `decisions.md`. Any `must_be_zero` row above 0 stops the
phase: the rows are looked at one by one and the PM decides (fix the data with a reviewed
migration, or change the guard). Nothing is "cleaned" silently.

Already validated locally (2026-11-22) against `offramp_test`: the script runs, and it found that
(a) the test fakes reuse hashes and payout ids across tests (see 1.4), and (b) an invariant first
proposed for `card_payments` was wrong (`not_collected` can have no hash); the invariant was
corrected before this spec.

### 0.2 Backup and restore procedure
Deliverables: `scripts/db-backup.sh`, `scripts/db-restore-check.sh` and
`docs/runbooks/database-backup-and-restore.md`. **The PM runs them on the Mac**; the database URL
is a credential: it is typed at a hidden prompt, kept only in the script's memory, and never written
to the repo, a file, the shell history or the chat.

`scripts/db-backup.sh` (bash, `set -euo pipefail`):
1. **Checks tools:** `pg_dump`, `pg_restore`, `psql`, `createdb`, `dropdb` exist (also looks in
   `/opt/homebrew/opt/postgresql@17/bin`); prints an install hint (`brew install postgresql@17`) and
   exits if one is missing.
2. **Asks for the URL** with a hidden prompt (`read -rs`), refuses an empty value or one that points
   to `localhost`.
3. **Checks versions:** reads the server version with `psql`; stops if the local `pg_dump` major
   version is lower.
4. **Creates the folder** `~/Backups/offramp` (`mkdir -p`, `chmod 700`); the dump file is `chmod 600`.
5. **Dumps** with `pg_dump --format=custom --no-owner --no-privileges` to
   `railway-<YYYYMMDD-HHMM>-<label>.dump`; stops on a non-zero exit or an empty file.
6. **Saves row counts** of every table right after the dump to `<file>.counts` (same folder).
   Writes between the dump and the count can make them differ slightly: the restore check says so.
7. Prints the file path and its SHA-256.

`scripts/db-restore-check.sh <dump file>`:
1. Same tool check. Refuses to run if the target name isn't `offramp_restore_check`.
2. Drops any leftover `offramp_restore_check`, creates it, restores with
   `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges`; **any restore error
   stops the script with a non-zero exit** and the error output.
3. Counts rows in the restored database and **compares them with `<file>.counts`**; prints a table
   and exits non-zero on any difference.
4. Runs `preflight.sql` against the restored copy (so the check can also be rehearsed offline).
5. Drops `offramp_restore_check` at the end (also on failure, via `trap`).

The runbook also covers: where the URL is in Railway (and what to do if there's no public URL),
optional Railway-native backup (*to verify on this plan*), keeping the dump private (it contains
emails and Bre-B keys; outside the repo and shared folders; delete after phase 2 is validated), and
emergency restore (PM decision only: stop the app, restore into an empty database, point
`DATABASE_URL` to it, start).

Both scripts are tested locally with a dump of `offramp_test` (no Railway access needed): a normal
run, a missing tool, a corrupted dump (restore must fail loudly), and a count mismatch.

### Phase 0 acceptance criteria
1. `preflight.sql` runs without errors on Postgres 17 locally and on Railway, changes nothing
   (read-only transaction) and returns one row per check.
2. The backup and restore-check scripts run on the PM's Mac (zsh, Homebrew Postgres): they check
   their tools, create the folder, stop on any error (including any `pg_restore` error) and compare
   row counts automatically. Tested locally against `offramp_test`, including failure cases.
2b. The runbook explains every step in plain language, including private storage and emergency restore.
3. The PM has run the pre-flight on Railway; every `must_be_zero` is 0 (or each exception has a
   recorded decision).
4. A dump exists and restoring it gives the same row counts as Railway.
5. Railway facts recorded in `decisions.md`: Postgres version, whether the user can create roles,
   whether backups and the public TCP proxy are enabled.

---

## Phase 1 — Integrity guards (migration `008_integrity_guards.sql`)

No application code changes. Only the schema and the test fakes.

### 1.1 Unique on-chain hashes and provider ids
- `drips.tx_hash` and `purchases.forward_tx_hash`: partial unique indexes `WHERE ... IS NOT NULL`.
- `withdrawals`: stored generated columns `deposit_tx_hash` (`data->>'depositTxHash'`) and
  `provider_payout_id` (`data->>'providerPayoutId'`), each with a partial unique index.

### 1.2 `withdrawals` status and amount
A `CHECK` whose result is `NULL` passes in PostgreSQL, and `data->>'key'` is `NULL` both when the
key is missing and when its value is JSON `null`. So every required value is tested for presence
explicitly, never left to a comparison that could evaluate to `NULL`:

| Constraint | Definition | A missing / `NULL` value is |
|---|---|---|
| `withdrawals_status_known` | `status IN ('quoted','payout_created','awaiting_deposit','deposit_confirmed','executed_pending','completed','failed')` | rejected: `status` is already `NOT NULL` |
| `withdrawals_status_matches_data` | `coalesce(jsonb_typeof(data->'status') = 'string', false) AND coalesce(status = data->>'status', false)` | rejected: missing key or JSON `null` makes the first term `false` |
| `withdrawals_amount_format` | `coalesce(jsonb_typeof(data->'amountUsdc') = 'string', false) AND coalesce(data->>'amountUsdc' ~ '^[0-9]+(\.[0-9]{1,6})?$', false)` | rejected; a JSON number like `12.5` is rejected too (the app always writes a string) |
| `amount_usdc_units` (generated) | `BIGINT GENERATED ALWAYS AS (((data->>'amountUsdc')::numeric * 1000000)::bigint) STORED NOT NULL` | rejected by `NOT NULL` |
| `withdrawals_amount_positive` | `amount_usdc_units > 0` | can't be `NULL` (column is `NOT NULL`) |

**Why `coalesce(..., false)`:** `jsonb_typeof` of a missing key is `NULL`, and `NULL AND x` can be
`NULL`, which a `CHECK` accepts. Wrapping each term makes it strictly `true` or `false`. The tests
below prove a missing key and a JSON `null` are both rejected.

### 1.3 Lifecycle and amount invariants (only those the code guarantees)
| Table | Constraint | Guaranteed by |
|---|---|---|
| `transfers` | `status NOT IN ('pending','confirmed') OR tx_hash IS NOT NULL` | `transfers/flow.ts:249` |
| `card_payments` | `status NOT IN ('collecting','collected') OR tx_hash IS NOT NULL` | `cards/payments.ts:240, 335, 339` |
| `purchases` | `status <> 'deposited' OR deposited_at IS NOT NULL` | `purchases/flow.ts:484` |
| `mx_withdrawals` | `status <> 'sending' OR deposit_tx_hash IS NOT NULL` | `mx-withdrawals/flow.ts:371` |
| `mx_withdrawals` | `(x IS NULL OR x >= 0)` for `quote_fee_cents`, `quote_receive_cents`, `final_fee_cents`, `final_receive_cents` | Transak amounts are never negative; `NULL` means "not quoted yet" and is allowed on purpose |

The four lifecycle constraints can't evaluate to `NULL` because `status` is `NOT NULL` in every
table and `IS NOT NULL` is never `NULL`.

### 1.4 Test fakes
The new unique indexes are enforced across the whole test run (the test database is emptied once
per run, not per test). Today some fakes reuse values: the fake chain in
`tests/purchases.flow.test.ts` numbers hashes per instance (`0xff…f1` repeats), and fixtures in
`tests/transfers.flow.test.ts` / `tests/transfers.http.test.ts` reuse `providerPayoutId: 'p1'` and a
fixed deposit hash. They will generate **unique** values (random or run-wide counters). This makes
the fakes behave like the real chain and provider (hashes and payout ids are unique there); no
assertion is removed or weakened.

### Phase 1 tests
New `tests/db.integrity.test.ts`:
- A second `drips` / `purchases.forward_tx_hash` / `withdrawals` deposit hash / payout id equal to an
  existing one is rejected; many `NULL`s are allowed.
- A `withdrawals` row with an unknown status, or with a column status different from the JSON, is rejected.
- Each lifecycle invariant: the violating `UPDATE` is rejected; the legitimate path is accepted
  (including `card_payments` going `approved → not_collected` with no hash).
- Negative MXN amounts rejected; `NULL` accepted.
- Generated columns follow `updateWithdrawal` merges (`depositTxHash` set, then reset to `null` on rejection).
- **`NULL` and missing values (`withdrawals`), each must be rejected:**

  | Attempt | Expected |
  |---|---|
  | `data` without `amountUsdc` | rejected (format check + `amount_usdc_units NOT NULL`) |
  | `data.amountUsdc` = JSON `null` | rejected |
  | `data.amountUsdc` = JSON number `12.5` | rejected (must be a string) |
  | `data` without `status` | rejected |
  | `data.status` = JSON `null` | rejected |
  | `data.status` = JSON number / object | rejected |
  | column `status = 'completed'`, `data.status = 'failed'` | rejected (inconsistent) |
  | column `status` `NULL` | rejected (`NOT NULL`) |
  | `UPDATE ... SET data = data - 'amountUsdc'` on a valid row | rejected |
  | `UPDATE ... SET data = data - 'status'` on a valid row | rejected |
  | `UPDATE ... SET status = 'completed'` without changing `data` | rejected |
  | the real `insertWithdrawal` / `updateWithdrawal` paths | accepted |

New `tests/db.amounts.test.ts` (through real `withdrawals` inserts):

| Case | `amountUsdc` | Expected |
|---|---|---|
| Integer | `"20"` | `20000000` |
| 1 and 2 decimals | `"12.5"`, `"0.01"` | `12500000`, `10000` |
| 6 decimals | `"1.123456"` | `1123456` |
| 7 decimals | `"1.1234567"` | rejected (never rounded) |
| Zero / negative | `"0"`, `"-1"` | rejected |
| Not a number / empty / exponent / spaces | `"abc"`, `""`, `"1e3"`, `" 5"` | rejected |
| Missing key | no `amountUsdc` | rejected |
| Overflow | `"9223372036855"` | rejected, never wrapped |
| Largest valid | `"9223372036854.775807"` | `9223372036854775807` |
| Same as app code | 200 random valid amounts | equals `usdcToOnchainUnits()` (`offramp/amounts.ts`) |

Regression: the whole suite (`npm test`) passes after `008`, with special attention to
`purchases.flow`, `withdrawals.flow`, `offramp.contract`, `simulated.scenarios`, `transfers.*`,
`cards.payments`, `mx-withdrawals.*`, `admin.*`.

### Phase 1 acceptance criteria
1. Two operations can never share the same on-chain hash: faucet sends, purchase forwards and
   Colombia deposits now refuse a repeated hash, like every other table.
2. A Colombia cash-out can't be stored with an unknown status, a status that disagrees with its
   details, or an amount that is zero, negative, badly formatted, has more than 6 decimals or overflows,
   and it can't be stored with its status or amount **missing or empty** (including JSON `null`).
3. A Colombia cash-out amount can be summed in SQL in USDC units, and equals what the app computes.
4. The four lifecycle rules in 1.3 hold; every legitimate path of every flow still works.
5. All existing data is kept: the migration adds columns and constraints, deletes or rewrites nothing
   (the generated columns are computed from the existing JSON).
6. The whole test suite passes; no test was removed, skipped or weakened.
7. Pre-flight on Railway was 0 on every `must_be_zero` row right before the deploy, and a verified
   backup exists (phase 0).
8. Rollback is documented: a forward migration that drops the new indexes, constraints and columns.

---

## Phase 2 — Colombia cash-out idempotency (migration `009_withdrawal_request_key.sql` + code)

### 2.1 Behavior
- The cash-out screen creates **one key per attempt** when the user taps *Confirm*. It reuses it
  on a double tap and on a retry after a network error or timeout. It creates a new one when the
  user goes back to the form, changes the amount or key, or starts a new cash-out after a
  definitive error. A second tap while a request is in flight is ignored (a `useRef` guard, not
  React state).
- `POST /api/withdrawals` requires `idempotencyKey` (string, 8–100 chars). Missing → `400`.
- The server serializes requests for the same `(user, key)` with
  `withAdvisoryTryLock('withdrawal-start:<user>:<key>')` (lock rules in 2.1.1), then:

| Situation found for `(user, key)` | Response | Provider called? |
|---|---|---|
| No row | today's flow; the row is inserted with the key **before** `createPayout` | once |
| Another request holds the lock (first one still waiting for the provider) | `409 withdrawal_in_progress` | no |
| Row exists, `payout_created` | `200` with the same withdrawal and the same authorization to sign | no |
| Row exists, already signed or later | `200` with the withdrawal, no authorization; the screen goes to progress | no |
| Row exists, `quoted` (first request died before the payout was stored) | resumes: `createPayout` with the row's **stored** Mural idempotency key, then `200`/`201` | once, same Mural key |
| Row exists, `failed` | the same error the first request got (stored `failureReason`) | no |
| Row exists but any material parameter differs (2.1.2) | `409 idempotency_conflict` | no |
| Insert hits the unique index (lock bypassed by any path) | `409 withdrawal_in_progress` | no |

- On `409 withdrawal_in_progress` the screen retries the **same** request with the **same** key
  (every 1 s, up to 10 times), then shows "Still processing…" with the cash-out in the activity list.
- **Provider idempotency — verified in the simulator only, NOT in the real MuralPay API.**
  Resuming from `quoted` relies on Mural deduplicating by idempotency key (same key + same body =
  original response). The simulator does this (`offramp/mural/simulated/api.ts:145`), but only for
  calls in sequence: two concurrent calls with the same key could both miss its cache. Our lock
  guarantees our calls for one key never overlap. For the real MuralPay API the behavior is
  `// UNVERIFIED` (the conflict error name in `offramp/mural/api.ts` is unconfirmed); it must be
  confirmed against the sandbox before the real client is used. The payout body is rebuilt from the
  stored row only (amount, recipient, Bre-B key, `reference` = withdrawal id), so a resume sends the
  identical body.

#### 2.1.1 Lock rules (`withAdvisoryTryLock` in `src/server/db.ts`)
Verified in the code today:
- It takes **one** pooled connection, runs `pg_try_advisory_lock` on it, runs `fn`, then
  `pg_advisory_unlock` on **the same** connection in a `finally`, then returns it to the pool. The
  lock is session-level, so it lives on that connection for the whole operation even though `fn`'s
  own queries use other pooled connections.
- An error thrown by `fn` still reaches the `finally`: the lock is released.

**Gap found and fixed in phase 2:** if the `pg_advisory_unlock` query itself fails, the error is
swallowed and the connection goes back to the pool **still holding the lock**. Every later attempt
on that key would get "in progress" until that pooled connection is recycled. Fix: when unlocking
fails, discard the connection (`client.release(err)`), which closes it, and Postgres frees its
locks. The same fix applies to `withAdvisoryLock`, which has the same pattern.

Timeouts and cancellations:
- **Provider timeout:** `createPayout` runs with a time limit (`WITHDRAWAL_START_TIMEOUT_MS`,
  default 20 s). On timeout the row stays `quoted`, the lock is released, the user gets a retryable
  error, and a retry with the same key resumes with the same Mural key (the payout may or may not
  exist at the provider; idempotency covers both).
- **Client disconnects mid-request:** expected: the handler keeps running and the `finally` releases
  the lock. *To verify in the build* (Next.js 16 docs in `node_modules/next/dist/docs/` and a test
  that aborts the request); if the handler can be aborted, the `finally` still runs because the
  abort surfaces as an error inside `fn`.
- **Process crash / instance killed:** the connection drops and Postgres releases its session locks.
- **Database connection lost while holding the lock:** same as a crash for the lock; `fn`'s error is surfaced.

#### 2.1.2 Material parameters of a reused key
A request with an existing key is the same request only if all of these match the stored row:

| Parameter | Compared as |
|---|---|
| user | part of the key's scope `(user_id, key)` |
| amount | normalized (`normalizeAmount`: `"12.50"` = `"12.5"`), compared in USDC units |
| Bre-B key | trimmed, exact |
| rail | `bre-b` (only rail today; compared so a future rail can't reuse a key) |
| quote | **not a request parameter today**: the server quotes when it creates the cash-out, stores it, and a reused key always gets the **stored** quote back (never a new one) |

Anything else in the body is ignored. If the screen should later send the quote the user reviewed
(so the server refuses to create the cash-out at a different rate), that is a product change with
its own decision; it is not part of this phase.
- `openapi.yaml` documents `POST /api/withdrawals` (body, `400`/`409` codes and responses) **before**
  the code changes (contract first), plus the other cash-out endpoints already in use.

### 2.2 Database
- `ALTER TABLE withdrawals ADD COLUMN request_idempotency_key TEXT` (nullable: old rows have none).
- `CREATE UNIQUE INDEX ... ON withdrawals (user_id, request_idempotency_key) WHERE request_idempotency_key IS NOT NULL`.
- The JSON `data.idempotencyKey` (the Mural key) is unchanged.

### 2.3 Files
`openapi.yaml`, `src/components/cash-out.tsx`, `src/app/api/withdrawals/route.ts`,
`src/server/withdrawals/{flow,store,http}.ts`, `src/server/db.ts` (lock release fix),
`src/server/config.ts` (`WITHDRAWAL_START_TIMEOUT_MS`), `db/migrations/009_withdrawal_request_key.sql`, tests.

### Phase 2 tests
Flow (`tests/withdrawals.flow.test.ts`, fake provider counting calls):
- Same key twice in sequence → one row, `createPayout` called once, same id and same typed data.
- **Two requests in parallel with the same key → one row, one `createPayout`; one gets the
  withdrawal, the other `withdrawal_in_progress` (or the same withdrawal if it arrives after).**
- **Second request while the first is held inside `createPayout` (fake provider paused on a
  promise) → `withdrawal_in_progress` immediately, provider still called once; after releasing,
  a retry with the same key returns the same withdrawal.**
- **First request dies after the insert and before `createPayout` returns (row left in `quoted`) →
  a retry with the same key resumes with the same Mural key; the fake provider sees the same key
  twice and returns the same payout; one payout in total.**
- Same key after `failed` → the same error, no new row, no provider call.
- Same key, different amount or Bre-B key → `idempotency_conflict`, no provider call; same key with
  an equivalent amount (`"12.50"` vs `"12.5"`) → the same withdrawal.
- A reused key returns the **stored** quote even if the provider's rate changed in between (fake provider changes its rate).
- `createPayout` exceeding `WITHDRAWAL_START_TIMEOUT_MS` (fake provider never answers) → retryable
  error, row stays `quoted`, lock released; a retry resumes it.
Lock (`tests/db.locks.test.ts`, real Postgres):
- `fn` throws → the lock is free afterwards (another `withAdvisoryTryLock` on the key succeeds).
- `fn` succeeds → the lock is free afterwards.
- The unlock query fails (simulated by making the holding connection error) → the connection is
  discarded and the lock is free (checked from another session in `pg_locks`).
- The holding session is terminated (`pg_terminate_backend`) → the lock is free.
- While held, a second `withAdvisoryTryLock` on the same key returns `null` and on another key runs.
- No connection leak: after 50 lock/unlock cycles with errors, the pool's `totalCount` / `idleCount` are back to normal.
- Same tests for `withAdvisoryLock`.
- Different keys → two withdrawals (no false positive).
- Old rows without a key still list, advance and produce receipts.
HTTP (new `tests/withdrawals.http.test.ts`): missing / too short / too long key → `400`; status
codes and bodies of the table above; admin still `403`.
UI: the key logic lives in a small pure helper (new key / reuse / reset rules) with unit tests;
during `/build` the screen is checked in the browser: double-tapping *Confirm* sends at most two
requests with the **same** key and creates **one** cash-out.
Regression: `offramp.contract`, `simulated.scenarios`, `withdrawals.status`, `receipt`, full suite.

### Phase 2 acceptance criteria
1. Tapping *Confirm* twice, or retrying after a network error, never creates a second cash-out or
   a second payout at the provider.
2. If a second request arrives while the first is still waiting for the provider, the provider is
   not called again; the user ends up with the single cash-out the first request created.
3. If the server stopped halfway (cash-out saved, payout not confirmed), retrying with the same key
   finishes that same cash-out with the same provider key instead of starting another.
4. Reusing a key for a different amount, Bre-B key or rail is refused; a reused key always gets the
   original quote back, never a new one.
4b. A lock is always released, after success, errors, timeouts, a failed unlock or a crashed process;
   no key stays stuck "in progress".
4c. The documentation says plainly that the provider's idempotency is verified in the simulator,
   not yet in the real MuralPay API.
5. A new, deliberate cash-out (new attempt) always works.
6. Old cash-outs keep working: listing, progress, receipts.
7. `openapi.yaml` documents the cash-out endpoints, and the code matches it.
8. The whole test suite passes; nothing removed, skipped or weakened.

---

## Edge cases
- **Pre-flight finds bad rows on Railway:** stop; per-row decision recorded in `decisions.md`.
- **Railway's Postgres older than 12** (no generated columns): stop and re-plan (pre-flight shows the version).
- **Deploy overlap (old and new instance at once):** `008` only adds guards the old code already
  respects; `009` adds a nullable column the old code ignores. During `009`'s overlap the old screen
  may still send no key; the new server answers `400` and the user retries after the page reloads.
  Acceptable on testnet; noted in the deploy summary.
- **Migration fails halfway:** the runner wraps each migration in a transaction; nothing is applied.
- **Advisory lock held by a crashed process:** Postgres releases it when the connection drops.

## Out of scope
- `operation_events`, reconciliation, analytics, retention (phases 3–6) and the renaming (spec 006).
- Changing what happens to abandoned cash-outs (they stay `payout_created`; analytics derives them).
- A real Mural HTTP client.

## Technical notes
- Constraints are added directly (validated on creation), not `NOT VALID` + `VALIDATE`: the tables
  are small and the pre-flight already proved the data complies. Recorded as a build decision.
- Stored generated columns rewrite `withdrawals` once; seconds at the current size.
- `withAdvisoryTryLock` keeps a pooled connection while waiting for the provider (ADR 0005: pool of 20).
- No ADR needed: these phases apply existing rules (idempotency, last line of defense in the database).
- Migration numbering continues at `008` (there are two `007` files; harmless, not renamed).
