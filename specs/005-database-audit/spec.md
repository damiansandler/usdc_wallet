Status: draft — awaiting PM approval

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
Deliverable: `docs/runbooks/database-backup-and-restore.md` with these steps. **The PM runs them**;
the database URL is a credential and never goes into the repo, a file or the chat.

1. **Railway backup (if the plan offers it):** Postgres service → *Backups* → create a manual
   backup and note its date. *To verify: availability on this Railway plan (not in `docs/providers/`).*
2. **Independent logical dump (always, whatever Railway offers):**
   ```bash
   read -s RAILWAY_DB_URL   # paste the public connection URL from Railway, then Enter (not saved in history)
   ```
   ```bash
   pg_dump --format=custom --no-owner --no-privileges "$RAILWAY_DB_URL" -f ~/Backups/offramp/railway-$(date +%Y%m%d-%H%M)-pre008.dump
   ```
   ```bash
   unset RAILWAY_DB_URL
   ```
   `pg_dump`'s major version must be ≥ the server's (pre-flight shows it). If the database has no
   public URL (TCP proxy off), use the Railway CLI or temporarily enable the proxy, then disable it.
3. **Verify the dump restores:**
   ```bash
   createdb offramp_restore_check && pg_restore --no-owner -d offramp_restore_check ~/Backups/offramp/<file>.dump
   ```
   Run `preflight.sql` against `offramp_restore_check` and compare the `rows_*` counts with the
   Railway run. Equal counts = backup OK. Then `dropdb offramp_restore_check`.
4. **Keep it private:** the dump holds emails and Bre-B keys. It stays on the PM's Mac (outside
   the repo, outside shared cloud folders) and is deleted once phase 2 is validated.
5. **Restore (emergency only, PM decision):** stop the app service, restore the dump into an empty
   database, point `DATABASE_URL` to it, start. Documented, not rehearsed against production.

### Phase 0 acceptance criteria
1. `preflight.sql` runs without errors on Postgres 17 locally and on Railway, changes nothing
   (read-only transaction) and returns one row per check.
2. The runbook exists and covers backup, restore check, private storage and emergency restore.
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
- `CHECK (status IN ('quoted','payout_created','awaiting_deposit','deposit_confirmed','executed_pending','completed','failed'))`.
- `CHECK (status = data->>'status')`: the column and the JSON never disagree
  (`updateWithdrawal` writes both in one statement).
- Format `CHECK`: `data->>'amountUsdc' ~ '^[0-9]+(\.[0-9]{1,6})?$'`.
- Stored generated column `amount_usdc_units BIGINT` =
  `((data->>'amountUsdc')::numeric * 1000000)::bigint`, `CHECK (amount_usdc_units > 0)`.

### 1.3 Lifecycle and amount invariants (only those the code guarantees)
| Table | Constraint | Guaranteed by |
|---|---|---|
| `transfers` | `status NOT IN ('pending','confirmed') OR tx_hash IS NOT NULL` | `transfers/flow.ts:249` |
| `card_payments` | `status NOT IN ('collecting','collected') OR tx_hash IS NOT NULL` | `cards/payments.ts:240, 335, 339` |
| `purchases` | `status <> 'deposited' OR deposited_at IS NOT NULL` | `purchases/flow.ts:484` |
| `mx_withdrawals` | `status <> 'sending' OR deposit_tx_hash IS NOT NULL` | `mx-withdrawals/flow.ts:371` |
| `mx_withdrawals` | `quote_fee_cents`, `quote_receive_cents`, `final_fee_cents`, `final_receive_cents` `>= 0` (or null) | Transak amounts are never negative |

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
   details, or an amount that is zero, negative, badly formatted, has more than 6 decimals or overflows.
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
  `withAdvisoryTryLock('withdrawal-start:<user>:<key>')`, then:

| Situation found for `(user, key)` | Response | Provider called? |
|---|---|---|
| No row | today's flow; the row is inserted with the key **before** `createPayout` | once |
| Another request holds the lock (first one still waiting for the provider) | `409 withdrawal_in_progress` | no |
| Row exists, `payout_created` | `200` with the same withdrawal and the same authorization to sign | no |
| Row exists, already signed or later | `200` with the withdrawal, no authorization; the screen goes to progress | no |
| Row exists, `quoted` (first request died before the payout was stored) | resumes: `createPayout` with the row's **stored** Mural idempotency key, then `200`/`201` | once, same Mural key |
| Row exists, `failed` | the same error the first request got (stored `failureReason`) | no |
| Row exists but amount or Bre-B key differ | `409 idempotency_conflict` | no |
| Insert hits the unique index (lock bypassed by any path) | `409 withdrawal_in_progress` | no |

- On `409 withdrawal_in_progress` the screen retries the **same** request with the **same** key
  (every 1 s, up to 10 times), then shows "Still processing…" with the cash-out in the activity list.
- Resuming from `quoted` is safe because Mural deduplicates by idempotency key (same key + same body
  = original response). That's how the simulator behaves today; for the real Mural it is still
  `// UNVERIFIED` (`offramp/mural/api.ts`), to confirm when the real client is written.
- `openapi.yaml` documents `POST /api/withdrawals` (body, `400`/`409` codes and responses) **before**
  the code changes (contract first), plus the other cash-out endpoints already in use.

### 2.2 Database
- `ALTER TABLE withdrawals ADD COLUMN request_idempotency_key TEXT` (nullable: old rows have none).
- `CREATE UNIQUE INDEX ... ON withdrawals (user_id, request_idempotency_key) WHERE request_idempotency_key IS NOT NULL`.
- The JSON `data.idempotencyKey` (the Mural key) is unchanged.

### 2.3 Files
`openapi.yaml`, `src/components/cash-out.tsx`, `src/app/api/withdrawals/route.ts`,
`src/server/withdrawals/{flow,store,http}.ts`, `db/migrations/009_withdrawal_request_key.sql`, tests.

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
- Same key, different amount or Bre-B key → `idempotency_conflict`, no provider call.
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
4. Reusing a key for a different amount or Bre-B key is refused.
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
