# 005 — Data model improvement: consolidated proposal and plan

Status: revision 3 — direction, names and phase order approved by the PM (2026-11-22). Phases 0–2 are specified in [spec.md](spec.md); later phases get their own specs.
**Paused 2026-11-23 by the PM:** phases 0 and 1 are done and deployed; phases 2–7 are on hold until further notice.
Based on [audit.md](audit.md) and the code on `main` at `0884ab5`.
Date: 2026-11-22.

## Revision 3 — PM decisions (2026-11-22)
| Topic | Decision |
|---|---|
| Direction, names, phase order | Approved. |
| Retention | Pending review. |
| Abandonment | Derived states in analytics for now. |
| `analytics.daily_operations` | **Not included**; Metabase aggregates. |
| Reconciliation | Every 5 minutes, subject to Railway validation. |
| Naming | Approved names, implemented last. |
| Extra acceptance criteria | Historical TPV (§5.2), idempotency with a pending provider call (spec phase 2), deleted operations (§5.1), backfill timestamps (§5.1). |
| Correction found by the pre-flight | The `card_payments` invariant excludes `not_collected` (§2.4). |

## Revision 2 — PM decisions (2026-11-22)
| # | Topic | Decision |
|---|---|---|
| 1 | Idempotency | Verify the frontend reuses the key on double click and that concurrent requests can't create duplicate provider orders, before relying on the Postgres guard (§2.1). |
| 2 | Amounts | Tests for decimal precision, USDC unit conversion, invalid values, rounding and overflow in generated columns (§2.3). |
| 3 | Operation events | Cover abandoned and deleted operations explicitly; `DELETE` gets its own trigger; no history invented before the backfill (§5.1). |
| 4 | Analytics | Formal metric definitions (TPV, successful transactions, refunds, corridor volume, active users), anti-double-counting rules, and a clear split between test funds, internal treasury movements and commercial activity (§5.2). |
| 5 | Reconcile / retention | Separate responsibilities. Reconciliation every 5 minutes as the initial proposal. Retention period **not fixed** until requirements and data use are reviewed. Tests for cron execution and termination (§5.4, §2.6). |
| 6 | Analytics security | Verify the read-only user's effective permissions, including that no sensitive data can be reached through the views. Never exposed publicly (§5.3). |
| 7 | Table names | Section 3 names **approved**. |
| 8 | Naming migration | Stays last. Every real query validated in an isolated database against the compatibility views, especially `INSERT`, `UPDATE`, `RETURNING`, `ON CONFLICT` (§6, phase 7). |

## 1. Principles

- **Preserve data and flows.** Every migration is additive or reversible by a forward migration;
  Coinflow, Privy, Mural (simulated), Transak and Immersve flows keep working unchanged.
- **Structure first, names last.** Structural changes are built and tested on the current names.
  Renames come in a separate phase and spec, with compatibility views.
- **New things use the final naming convention from day one** (section 4), so nothing is renamed twice.
- **No `users`/`wallets` tables, no ledger, no BigQuery.** Privy owns identity, the chain owns
  balances, Postgres owns operations.
- **The database is the last line of defense:** a guard that matters for money is a constraint,
  not only code.
- **Evidence only:** every change below points to code or schema that justifies it.

## 2. Data integrity and reliability

### 2.1 Idempotency for Colombia cash-outs
**What the code does today (verified):**
- `src/components/cash-out.tsx` → `confirm()` calls `POST /api/withdrawals` with no key. The
  button is disabled with `busy` React state, which only takes effect on the next render, so two
  very fast clicks (or a retry after a network error) can send two requests.
- `startWithdrawal` (`src/server/withdrawals/flow.ts`) validates the key and quotes (reads only),
  then **inserts the row before calling the provider** (`insertWithdrawal`, then `createPayout`).
  Each row gets its own server-generated `idempotencyKey` for Mural, so two requests = two rows =
  two payouts at the provider (never executed without a signature, but orphaned).

**Change:**
1. **Frontend:** a key per cash-out attempt held in a `useRef`, created when the user confirms,
   reused on double click and on retry after a network error, reset when the user goes back to the
   form or starts a new cash-out. Same pattern as `withdraw-mx.tsx` (lines 66–129).
2. **Server:** `startWithdrawal` takes `idempotencyKey`. It first looks up `(user_id, key)`; if a
   row exists it returns it (and its authorization) **without calling the provider**.
3. **Database:** new nullable column `request_idempotency_key` with a partial unique index
   `(user_id, request_idempotency_key)`. Because the row is inserted **before** `createPayout`,
   a concurrent duplicate fails at the insert (unique violation → return the winner's row) and
   never reaches the provider. The Mural key (`data.idempotencyKey`) stays as is.
4. **Contract first:** document the cash-out endpoints in `openapi.yaml` (known gap).

**Tests:**
- UI-level: two clicks on Confirm send the same key (component test or a test on the key helper).
- Flow: same key twice → one row, `createPayout` called once (fake provider counts calls).
- Concurrency: two `startWithdrawal` calls with the same key in parallel → one row, one payout,
  both callers get the same withdrawal id.
- Different keys → two withdrawals (no false positives). Missing key → `400`.
- Old rows without a key still list and advance.

### 2.2 Unique on-chain hashes
- **Problem:** `drips.tx_hash`, `purchases.forward_tx_hash` and the Colombia deposit hash
  (`withdrawals.data->>'depositTxHash'`) have no unique guard; every other hash column does.
- **Change:** partial unique indexes `WHERE ... IS NOT NULL`. For `withdrawals`, a stored
  generated column `deposit_tx_hash` derived from `data`, then the index. No code change.
- **Tests:** inserting/updating a second row with an existing hash fails; `NULL` hashes are
  allowed many times; the existing flows still pass.

### 2.3 Status and amount validation
- `withdrawals.status`: `CHECK` with the 7 values of `src/server/withdrawals/status.ts`.
- `withdrawals.amount_usdc_units BIGINT`, stored generated column from `data->>'amountUsdc'`.
  Today `normalizeAmount` only stores positive values with **at most 2 decimals** (e.g. `"12.5"`).
  The expression converts with `numeric`, never floating point:
  `((data->>'amountUsdc')::numeric * 1000000)::bigint`, plus
  `CHECK (amount_usdc_units > 0)` and a **format `CHECK`** on the text,
  `data->>'amountUsdc' ~ '^[0-9]+(\.[0-9]{1,6})?$'`, so a cast can never round silently and
  forms Postgres would otherwise accept as numbers (`1e3`, `-1`, ` 5`) are rejected.
- `mx_withdrawals`: `CHECK (... >= 0)` on the six quote/final fee and receive amounts.
- All `CHECK`s added `NOT VALID` and then `VALIDATE`d, after the pre-flight check (phase 0).

**Amount tests (new `tests/db.amounts.test.ts`):**

| Case | Input `amountUsdc` | Expected |
|---|---|---|
| Integer | `"20"` | `20000000` |
| 1 and 2 decimals | `"12.5"`, `"0.01"` | `12500000`, `10000` |
| 6 decimals (max precision) | `"1.123456"` | `1123456` |
| 7 decimals | `"1.1234567"` | rejected (no rounding) |
| Zero / negative | `"0"`, `"-1"` | rejected |
| Not a number / empty / exponent | `"abc"`, `""`, `"1e3"` | rejected |
| Overflow | `"9223372036855"` (> BIGINT max / 10⁶) | rejected (`bigint out of range`), never wrapped |
| Large valid | `"1000000"` | `1000000000000` |
| Equality with app code | random valid amounts | generated column = `usdcToOnchainUnits()` from `amounts.ts` |

"Rejected" means the `INSERT`/`UPDATE` fails, which is what we want: a malformed amount can't be stored.
The same table also covers `CHECK`s on `mx_withdrawals` amounts.

### 2.4 Lifecycle consistency (cross-field checks)
Only invariants the code already guarantees (verified in the flows):

| Table | Invariant | Where the code guarantees it |
|---|---|---|
| `transfers` | `status IN ('pending','confirmed') → tx_hash IS NOT NULL` | `transfers/flow.ts:249` sets both together |
| `card_payments` | `status IN ('collecting','collected') → tx_hash IS NOT NULL` (`not_collected` excluded: `payments.ts:324` reaches it with no hash when an approved payment expires unsent) | `cards/payments.ts:240, 335, 339` |
| `purchases` | `status = 'deposited' → deposited_at IS NOT NULL` | `purchases/flow.ts:484` |
| `mx_withdrawals` | `status = 'sending' → deposit_tx_hash IS NOT NULL` | `mx-withdrawals/flow.ts:371` |

`drips` is excluded on purpose: a drip is inserted `pending` before it has a hash (`reserveDrip`).
**Tests:** one per invariant (violating update rejected) plus the full flow suites.

### 2.5 Traceability and provider references
- `operation_events` (§5.1) records every state change, deletion, provider reference and hash.
- `withdrawals`: generated column `provider_payout_id` (from `data`), indexed.

### 2.6 Personal data protection and retention (separate from reconciliation)
- **Problem:** `withdrawals.data` keeps the recipient's Bre-B key (may be a phone, email or ID
  number) and name, people who are not users, with no retention rule.
- **Now (phase 5):** personal data is excluded from every analytics view and from the read-only
  role (§5.3). This protects it without deleting anything.
- **Retention period: pending.** Before fixing a number, review what uses the data: receipts
  (`withdrawals/receipt.ts` prints holder and key), `/admin`, support of a disputed cash-out, and
  what the provider (Mural) keeps on its side. The outcome is an ADR with the period and the
  masking rule (e.g. key → last 4, names → initials).
- **Later (phase 6):** a **separate** retention job, with its own schedule and endpoint/command,
  never inside the reconciliation run.

## 3. Table names — approved

| Current | Final name |
|---|---|
| `drips` | `faucet_disbursements` |
| `settings` | `app_settings` |
| `purchases` | `onramp_orders` |
| `withdrawals` | `offramp_cop_orders` |
| `mx_withdrawals` | `offramp_mxn_orders` |
| `sim_mural_kv` | `mural_simulator_state` |
| `transfers` | `p2p_transfers` |
| `card_accounts` | `card_accounts` (kept) |
| `card_payments` | `card_payments` (kept) |
| `coinflow_webhook_events` | kept |
| `schema_migrations` | kept |

## 4. Column naming convention

| Kind | Convention | Today (examples) | Proposed |
|---|---|---|---|
| USDC amount | `<what>_usdc_units` (BIGINT, 6 decimals) | `amount` in 5 tables; decimal string in `withdrawals.data` | `amount_usdc_units` |
| Fiat amount | `<what>_<ccy>_cents` | `total_cents` (USD), `quote_fee_cents` (MXN) | `total_usd_cents`, `quote_fee_mxn_cents`, … |
| FX rate | `<what>_fx_rate` (decimal text) | `quote_rate`, `final_rate` | `quote_fx_rate`, `final_fx_rate` |
| User | `<role>_user_id` (Privy id) | `user_id`, `sender_id`, `recipient_id` | `user_id`, `sender_user_id`, `recipient_user_id` |
| Wallet | `<role>_wallet_address` | `address`, `wallet`, `user_wallet`, `sender_wallet` | `wallet_address`, `sender_wallet_address`, `recipient_wallet_address` |
| Hash | `<leg>_tx_hash` | already consistent | — |
| Provider id | keep provider-specific names | `coinflow_payment_id`, `transak_order_id`, `provider_account_id` | no change |
| Status | `status`, `<leg>_status` | already consistent | — |
| Failure | `failure_reason` (+ `failure_category`) | `error`, `failure_message`, `failure_reason` | `failure_reason` everywhere |
| Timestamps | `<event>_at` | `expires_at` vs `auth_expires_at` | `authorization_expires_at` for EIP-3009 expiries |

JSON keys inside `withdrawals.data` are not renamed; the generated columns already use the convention.

## 5. Data architecture and analytics

### 5.1 `operation_events` (history)
- **Table:** `id`, `operation_type` (`faucet_disbursement`, `onramp_order`, `offramp_cop_order`,
  `offramp_mxn_order`, `p2p_transfer`, `card_payment`), `operation_id` (text), `user_id`,
  `event` (`created` / `changed` / `deleted` / `snapshot`), `field` (`status`, `forward_status`,
  `refund_status`), `from_value`, `to_value`, `failure_reason`, `tx_hash`, `amount_usdc_units`,
  `operation_created_at`, `occurred_at`, `occurred_at_estimated`.
  No emails, keys, names, tokens, signatures or JSON blobs.
- **Triggers on the six operation tables:**
  - `AFTER INSERT` → `created` with the initial status.
  - `AFTER UPDATE` → `changed`, only when a status field actually changes (`IS DISTINCT FROM`).
  - **`AFTER DELETE` → `deleted`**, with the last status. Today the only delete in the code is
    `deleteUnpaidPurchase` (a purchase whose Coinflow link could not be created); the trigger also
    leaves a trace of any manual delete. `TRUNCATE` (used only by the test setup) does not fire
    row triggers, by design.
  - The operation type is a trigger argument, so renames don't break it. Triggers also catch
    updates written outside the stores (e.g. the raw `UPDATE` in `mx-withdrawals/flow.ts:232`).
- **Abandoned operations — how each flow ends today (verified):**

  | Flow | Abandoned when | Recorded as |
  |---|---|---|
  | `p2p_transfers` | unsigned `created` past `expires_at` | transition to `failed` (expired) → event |
  | `card_payments` | unsigned `created` past expiry | transition to `expired` → event |
  | `offramp_mxn_orders` | closed, not signed, expired | transition to `cancelled` + `cancel_reason` → event |
  | `onramp_orders` with no link | Coinflow link failed | row deleted → `deleted` event |
  | `onramp_orders` with link, never paid | link expired (`LINK_COUNTS_MS`, 45 min) | **no transition: stays `created`** |
  | `offramp_cop_orders` never signed | authorization expired | **no transition: stays `payout_created`** |

  For the last two the app has no state change today. This plan **does not change that
  behavior**: the analytics view derives `status_group = 'abandoned'` from the expiry
  (`created_at + 45 min` for onramp; `data.authorization.validBefore` for Colombia). Whether the
  app should close them with a real state is a product decision, left pending.
- **Backfill:** one `snapshot` event per existing row with its current state, `occurred_at` =
  the row's `updated_at`. **Nothing earlier is reconstructed**; analytics treats history before the
  snapshot as unknown.
- **Tests:** each transition of each flow writes exactly one event with the right from/to; a
  non-status update writes none; delete writes `deleted`; the backfill writes one `snapshot` per
  row and is not re-run; a trigger error fails the statement (so it never silently skips).

### 5.2 Analytics views and metric definitions
Schema `analytics`, views only, explicit column names in the final convention:
`analytics.operations`, `analytics.operation_events`, `analytics.users`. No daily aggregate view:
Metabase aggregates (PM decision, revision 3). The status mapping lives once, in the view; a test checks it agrees with `src/server/activity.ts`.

**Activity classes** (column `activity_class`). Everything is testnet money; the class says what the
operation *would* be in production:

| Class | Operations | In commercial metrics? |
|---|---|---|
| `commercial` | `onramp_order`, `offramp_cop_order`, `offramp_mxn_order`, `p2p_transfer` | Yes |
| `card_simulation` | `card_payment` (sandbox "Test a payment", merchant = treasury, ADR 0013) | No — reported separately |
| `test_funds` | `faucet_disbursement` | No |
| `internal_treasury` | legs inside an order: Coinflow settlement, treasury forward, TRNSK bridge, card refund transfer | Never a row of its own |

Plus `provider_simulated` = true for `offramp_cop_order` (Mural is simulated, ADR 0006).

**Status groups:** `in_progress`, `completed`, `failed`, `abandoned` (§5.1), `reversed`.

| Operation | `completed` | `reversed` | `failed` |
|---|---|---|---|
| onramp | `deposited` | `refunded`, `charged_back` | `failed` |
| offramp COP | `completed` | — | `failed` |
| offramp MXN | `completed` | `refunded` (USDC returned) | `failed`; `cancelled` → `abandoned` |
| p2p | `confirmed` | — | `failed` (expired unsigned → `abandoned`) |
| card payment | `collected` | `refund_status = 'refunded'` (separate refund) | `declined`, `not_collected`; `expired` → `abandoned` |

**Metric definitions:**
- **TPV (gross):** sum of `amount_usdc_units` of `commercial` operations that reached `completed`,
  dated by the moment they completed (`completed_at`). USDC only; fiat amounts are never summed
  into TPV.
- **Net TPV:** gross TPV minus reversals of operations that had already counted as completed
  (an onramp `charged_back` after `deposited`), dated by the reversal.
- **Successful transactions:** count of `commercial` operations in `completed`.
  **Success rate** = completed / (completed + failed); `in_progress` and `abandoned` excluded.
  Abandonment rate reported separately.
- **Refunds:** count and USDC volume of reversals, by type (card refund, chargeback, Transak refund).
  Card simulation refunds reported only inside the card simulation metrics.
- **Volume by corridor:** `USD card → USDC` (onramp), `USDC → COP / Bre-B`, `USDC → MXN / card`,
  `USDC → USDC / p2p`. USDC volume is comparable across corridors; the fiat side is reported in its
  own currency (COP, MXN, USD cents) and never added across currencies.
- **Active users:** distinct `user_id` that **initiated** at least one `commercial` operation that
  reached `completed` in the window (daily / weekly / monthly). Recipients of p2p transfers are not
  "active" for receiving. Faucet-only and card-simulation-only users are reported separately.
  The admin (treasury) account never counts.

**Anti-double-counting rules:**
1. One operation = one row. Legs (`settle_tx_hash`, `forward_tx_hash`, `bridge_tx_hash`,
   `refund_tx_hash`) are attributes, never extra rows.
2. A p2p transfer counts once (sender side), never as one outflow + one inflow.
3. An operation counts in TPV once, when it completes; a later reversal is a separate negative
   entry, never a change to the past day.
4. `completed_at` comes from the row when it exists (`deposited_at`, `completed_at`); otherwise
   from the first `operation_events` transition into the completed status. For rows completed
   **before the backfill** with no timestamp column (`drips`, `transfers`, `withdrawals`), the
   snapshot's `updated_at` is used and the row is flagged `completed_at_estimated = true`.
5. Fiat is never summed across currencies; USDC is the only cross-corridor unit.

**Tests:** fixture rows for every flow and status, asserting each metric (TPV, net TPV,
successes, refunds, corridor volume, active users) and each anti-double-counting rule.

### 5.3 Read-only access for Metabase and Claude
- A migration creates a **`NOLOGIN` role `analytics_reader`**: `USAGE` on schema `analytics`,
  `SELECT` on its views, nothing else. Views are `security_barrier` and run with their owner's
  rights, so the reader never touches base tables.
- Hardening in the same migration: `REVOKE CREATE ON SCHEMA public FROM PUBLIC`, no default
  privileges for the role, `statement_timeout` and `connection limit` on the role.
- The login user (with password) is created **by hand in Railway** and granted that role: no
  password in the repo. Runbook in `docs/runbooks/`.
- **Not exposed publicly:** the credentials are never committed, shared or published (not in the
  portfolio). Railway's Postgres can have a public TCP proxy: prefer private networking for
  Metabase; if the proxy must be used, rotate the password and restrict who has it. **To verify:**
  whether the public proxy is enabled on this project, and that Railway's user can `CREATE ROLE`.
- **Effective-permission tests (connected as a login with only `analytics_reader`):**
  - `SELECT` on every `public` table (incl. `card_accounts`, `withdrawals`) → permission denied.
  - `INSERT`/`UPDATE`/`DELETE`/`CREATE TABLE`/`CREATE FUNCTION` anywhere → denied.
  - Allowlist test: every column of every `analytics` view is in an approved list; no column
    named or containing `email`, `key_value`, `holder`, `recipient`, `name`, `token`, `sealed`,
    `signature`, `authorization`, `data`.
  - Values test: with fixtures holding a fake email / Bre-B key / token, no view row contains them
    (search every text column).
  - `pg_stats` / `pg_stat_activity` don't reveal base-table values or other sessions' queries.
  - A leaky function in a `WHERE` can't read rows the view filters out (`security_barrier`).

### 5.4 Scheduled reconciliation (separate from retention)
- **Problem:** pending operations only advance when someone opens the app, so the database can show
  `pending` for operations already settled on chain.
- **Recommended:** a Railway cron service calls `POST /api/internal/reconcile` with a
  `CRON_SECRET`, **every 5 minutes** (initial proposal). It reuses the existing `advance…` /
  `reconcile…` functions and their locks. Needs an **ADR**: first route authenticated by a machine
  secret instead of `requireUser`/`requireAdmin`.
- **Bounded run:** a global `withAdvisoryTryLock('reconcile-run')` (a second run exits at once),
  a batch limit per flow, a time budget (e.g. 60 s) after which it stops and leaves the rest for the
  next run, per-item `withAdvisoryTryLock` (skips anything a user is advancing), and per-item error
  isolation. Returns a summary (processed / advanced / skipped / errors) and logs it.
- **Tests (execution and termination):**
  - Wrong or missing secret → `401`, nothing processed.
  - A pending transfer, purchase, COP and MXN order, card payment and drip are advanced without a user request.
  - Two runs at the same time → the second returns "already running" and touches nothing.
  - A run with more items than the batch limit stops at the limit and the next run continues.
  - A run that exceeds the time budget stops cleanly and reports it (fake clock).
  - One item throwing (RPC down) doesn't stop the others; it's counted as an error.
  - The run always releases its lock (also after an error).
- **To verify:** Railway's cron schedule for a service (not in `docs/providers/`).

### 5.5 Amplitude — later, not in this plan
Product events sent from the app, Privy id hashed, no personal data. Never a source of financial
truth: money metrics come from `analytics.*`. Gets its own `/spec`.

## 6. Implementation plan

Two specs: **005 (structure, phases 1–6)** and **006 (naming, phase 7)**. Each phase is one
migration (when it needs one) and its own commits, deployable and testable on its own. Migrations
are forward-only: rollback = revert the code + a forward migration that undoes the change.

### Phase 0 — Preparation (essential, no production change)
- Audit and proposal committed on `build/data-model` ✓.
- `specs/005-database-audit/preflight.sql` (read-only): duplicate hashes in the three columns;
  distinct `withdrawals.status`; rows violating §2.4; `withdrawals.data->>'amountUsdc'` values that
  don't parse, have more than 6 decimals or overflow; existing `DELETE`-able rows. Run by the PM
  or during `/deploy`.
- Backup of the Railway database before the first migration (verify how Railway offers it).
- Risk: none. Depends on: nothing.

### Phase 1 — Integrity guards (essential) · `008_integrity_guards.sql`
- **Solves:** §2.2, §2.3, §2.4, §2.5 (provider reference).
- **Tables:** `drips`, `purchases`, `withdrawals` (generated `deposit_tx_hash`,
  `amount_usdc_units`, `provider_payout_id`), `transfers`, `card_payments`, `mx_withdrawals`.
- **Code:** none.
- **Risk:** low; medium only if pre-flight finds bad rows (stop and decide per case). Stored
  generated columns rewrite `withdrawals` (small table).
- **Tests:** full suite + §2.2 + amount table §2.3 + invariants §2.4.
- **Rollback:** migration dropping the constraints/columns. **Depends on:** phase 0.

### Phase 2 — Colombia cash-out idempotency (essential) · `009_withdrawal_request_key.sql`
- **Solves:** §2.1.
- **Files:** `openapi.yaml`, `src/components/cash-out.tsx`, `src/app/api/withdrawals/route.ts`,
  `src/server/withdrawals/{flow,http,store}.ts`.
- **Risk:** low. **Tests:** §2.1 list + `withdrawals.flow.test.ts`, `offramp.contract.test.ts`,
  `simulated.scenarios.test.ts`.
- **Rollback:** revert code; the nullable column can stay. **Depends on:** phase 1 (same table).

### Phase 3 — Operation history (essential for traceability) · `010_operation_events.sql`
- **Solves:** §2.5, §5.1.
- **Tables:** new `operation_events`; trigger function; `INSERT`/`UPDATE`/`DELETE` triggers on six tables; snapshot backfill.
- **Code:** none in the flows.
- **Risk:** low–medium (a faulty trigger fails the flow's statement). Mitigated by the full suite,
  since every flow passes through the triggers.
- **Tests:** §5.1 list + full suite.
- **Extra acceptance criteria (revision 3):**
  - **Deleted operations:** a `deleted` event keeps everything analytics needs after the row is
    gone (operation type and id, user, last status, amount in USDC units, original `created_at`),
    so abandoned purchases deleted by `deleteUnpaidPurchase` can still be counted and dated.
    Test: create and delete a purchase, then compute abandonment from events alone.
  - **Backfill:** exactly one `snapshot` per existing row and nothing earlier; no event is invented
    for a transition that wasn't observed. Every event carries `occurred_at_estimated`: `false` for
    live events (trigger time), `true` for snapshots (taken from `updated_at`). Tests: snapshot count
    = row count; no `changed` events before the snapshot; all snapshots flagged estimated, all live
    events not.
- **Rollback:** migration dropping the triggers (table stays). **Depends on:** phase 1.

### Phase 4 — Scheduled reconciliation (essential before dashboards) · ADR 0014
- **Solves:** §5.4.
- **Files:** `src/app/api/internal/reconcile/route.ts`, `src/server/reconcile.ts` (all flows),
  `src/server/config.ts` (`CRON_SECRET`), `.env.example`, `openapi.yaml`, runbook, Railway cron config.
- **Migration:** none. **Risk:** medium (first background writer); only calls existing idempotent
  functions under their locks.
- **Tests:** §5.4 list. **Depends on:** phase 3 (its changes appear in the history).

### Phase 5 — Analytics layer + read-only role (essential for the portfolio goal) · `011_analytics.sql`
- **Solves:** §5.2, §5.3, audit P2-3/P2-4, and protects personal data now (§2.6).
- **Tables:** schema `analytics`, views, role `analytics_reader`. Runbook for the login user.
- **Code:** none. **Risk:** low. Role creation is cluster-wide: the migration is idempotent
  because the test database shares the local cluster.
- **Tests:** metrics and anti-double-counting (§5.2) + effective permissions (§5.3).
- **Extra acceptance criteria (revision 3):**
  - **Historical TPV:** an operation that completed and was later reversed keeps its contribution
    to gross TPV on the day it completed; the reversal appears separately on its own day. Gross TPV
    is computed from completion facts (completion timestamp or the first transition into
    `completed` in `operation_events`), never from the current status alone. Test: an onramp order
    `deposited` on day 1 and `charged_back` on day 3 → gross TPV day 1 includes it, net TPV day 3
    subtracts it, and re-running the query after the change gives the same day-1 figure.
  - **No operation lost by its current state:** every row of every operation table appears exactly
    once in `analytics.operations`, whatever its status (test: counts per table match), plus deleted
    ones reconstructed from `deleted` events.
  - **Estimated timestamps are visible:** `completed_at_estimated` (and the events'
    `occurred_at_estimated`) are exposed so Metabase can filter or flag them.
- **Depends on:** phases 1 and 3; phase 4 deployed before trusting dashboards.

### Phase 6 — Personal data retention (after review) · ADR 0015
- **Solves:** §2.6 (retention part).
- **Before building:** the data-use review and the PM's decision on the period.
- **Files:** a separate job (own endpoint or command, own schedule), `withdrawals/receipt.ts`
  (masked values), `config.ts`, runbook.
- **Risk:** low–medium (irreversible masking). **Tests:** only final cash-outs older than the
  period are masked; recent ones untouched; receipts still render; idempotent re-runs; bounded run
  like §5.4. **Depends on:** phase 5 and the decision. **Optional now**, essential before real data.

### Phase 7 — Naming (requested, last) · spec 006 · `012_rename.sql`, `013_drop_compat_views.sql`
- **7a:** rename tables (§3) and columns (§4); create **compatibility views with the old names and
  old columns**; move code, tests (`tests/global-setup.ts` `TRUNCATE` list), `openapi.yaml` and docs
  to the new names.
- **7b:** after one successful production deploy, drop the old views.
- **Validation in an isolated database** (e.g. local `offramp_compat`, never dev or Railway):
  1. Inventory every SQL statement in `src/` and `scripts/` (~70) by kind: `SELECT`,
     `INSERT … RETURNING`, `UPDATE … RETURNING`, `INSERT … ON CONFLICT DO UPDATE/NOTHING`,
     `DELETE`, advisory locks.
  2. **Old code against the new schema:** check out the commit before 7a and run its whole test
     suite against a database migrated to `012` (only the views have the old names). This proves the
     compatibility views during the deploy overlap and for rollback.
  3. **New code against the new schema:** the full suite on the 7a commit.
  4. Explicit tests per statement kind through the views, especially `ON CONFLICT` (Postgres
     support through auto-updatable views is **to be verified, not assumed**) and `RETURNING`
     column names.
  5. `analytics.*` and the `operation_events` triggers give the same results before and after.
- **Risk:** medium (wide, mechanical diff). **Rollback:** before 7b, revert the code only.
- **Depends on:** phases 1–5 done and deployed.

### After implementation (not now)
`DATA_ARCHITECTURE.md`, final ERD, data-flow diagrams and the simplified public version.

## 7. Summary

| Phase | Change | Essential now? | Complexity | Risk | Code change | Migration |
|---|---|---|---|---|---|---|
| 0 | Pre-flight + backup | Yes | Low | None | No | — |
| 1 | Integrity guards | Yes | Low | Low | No | 008 |
| 2 | Cash-out idempotency | Yes | Low | Low | Small | 009 |
| 3 | `operation_events` | Yes | Medium | Low–Med | No | 010 |
| 4 | Scheduled reconciliation | Yes, before dashboards | Medium | Medium | Yes | — |
| 5 | Analytics + read-only role | Yes, for the portfolio | Medium | Low | No | 011 |
| 6 | Retention | After review | Low–Med | Low–Med | Yes | — |
| 7 | Renames + compat views | Requested, last | Medium | Medium | Wide, mechanical | 012, 013 |

## 8. Pending decisions
1. **Retention period** and masking rule (phase 6), after the data-use review.
2. **Abandoned onramp and Colombia orders:** keep deriving `abandoned` in analytics (this plan) or
   later give them a real state in the app (product change, own spec).
3. **To verify with Railway** (not in `docs/providers/`): cron schedules for a service, backups,
   `CREATE ROLE` permission, whether the public TCP proxy is enabled.
4. **ADR 0014** (machine-authenticated reconcile route) needs PM approval when phase 4 starts.
