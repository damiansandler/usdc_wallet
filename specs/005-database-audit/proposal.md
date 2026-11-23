# 005 — Data model improvement: consolidated proposal and plan

Status: proposal — awaiting PM approval. Nothing has been implemented.
Based on [audit.md](audit.md) and the code on `main` at `0884ab5`.
Date: 2026-11-22.

## 1. Principles

- **Preserve data and flows.** Every migration is additive or reversible by a forward migration;
  Coinflow, Privy, Mural (simulated), Transak and Immersve flows keep working unchanged.
- **Structure first, names last.** Structural changes (guards, history, views) are tested on the
  current names. Renames come in a separate phase and spec, with compatibility views, so they
  can be tested and rolled back on their own.
- **New things use the final naming convention from day one** (section 4), so nothing is renamed twice.
- **No `users`/`wallets` tables, no ledger, no BigQuery.** Privy owns identity, the chain owns
  balances, Postgres owns operations.
- **The database is the last line of defense:** a guard that matters for money is a constraint,
  not only code.

## 2. Data integrity and reliability

### 2.1 Idempotency for Colombia cash-outs
- **Problem:** `startWithdrawal` (`src/server/withdrawals/flow.ts`) has no client key. A double
  tap creates two withdrawals and two payouts at the provider. Every other money flow has a
  `UNIQUE (user_id, idempotency_key)`.
- **Change:** new nullable column `request_idempotency_key` on `withdrawals` with a partial
  unique index `(user_id, request_idempotency_key)`. The cash-out screen sends a key per attempt
  (same pattern as Send → USDC); the server returns the existing withdrawal on repeat.
  The existing `data.idempotencyKey` (sent to Mural) is unchanged.
- **Contract first:** document the cash-out endpoints in `openapi.yaml` (today a known gap).

### 2.2 Unique on-chain hashes
- **Problem:** `drips.tx_hash`, `purchases.forward_tx_hash` and the Colombia deposit hash
  (`withdrawals.data->>'depositTxHash'`) have no unique guard; every other hash column does.
- **Change:** partial unique indexes `WHERE ... IS NOT NULL`. For `withdrawals`, a **stored
  generated column** `deposit_tx_hash` derived from `data` (no code change), then the index.

### 2.3 Status and amount validation
- `withdrawals.status`: `CHECK` with the 7 values of `src/server/withdrawals/status.ts`.
- `withdrawals`: generated column `amount_usdc_units BIGINT` (from `data->>'amountUsdc'` × 10⁶)
  with `CHECK (amount_usdc_units > 0)`, so the amount can be summed and validated in SQL.
- `mx_withdrawals`: `CHECK (... >= 0)` on the six quote/final fee and receive amounts.
- All added `NOT VALID` and then `VALIDATE`d, after the pre-flight check (phase 0).

### 2.4 Lifecycle consistency (cross-field checks)
Only invariants the code already guarantees (verified in the flows), so nothing legitimate is rejected:

| Table | Invariant | Where the code guarantees it |
|---|---|---|
| `transfers` | `status IN ('pending','confirmed') → tx_hash IS NOT NULL` | `transfers/flow.ts:249` sets both together |
| `card_payments` | `status IN ('collecting','collected','not_collected') → tx_hash IS NOT NULL` | `cards/payments.ts:240` |
| `purchases` | `status = 'deposited' → deposited_at IS NOT NULL` | `purchases/flow.ts:484` |
| `mx_withdrawals` | `status = 'sending' → deposit_tx_hash IS NOT NULL` | `mx-withdrawals/flow.ts:371` |

`drips` is excluded on purpose: a drip is inserted `pending` before it has a hash (`reserveDrip`).
Any further invariant is added only if the build proves it against the code and the live data.

### 2.5 Traceability and provider references
- **`operation_events`** (section 5.1) records every state change, with provider reference and hash.
- `withdrawals`: generated column `provider_payout_id` (from `data`), indexed, so a Mural payout
  can be traced back with SQL. Other tables already have provider id columns.

### 2.6 Personal data protection and retention
- **Problem:** `withdrawals.data` keeps the recipient's Bre-B key (may be a phone, email or ID
  number) and name, people who are not users, forever.
- **Change:** a retention rule recorded in an **ADR**: N days after a cash-out reaches a final
  state, the key is masked (last 4 kept) and the holder/recipient names are replaced by initials.
  Receipts of old cash-outs show the masked values. Runs in the scheduled job (5.4).
- User emails stored as snapshots (`drips`, `purchases`, `transfers`, `withdrawals`) stay: they
  are the user's own data and `/admin` uses them. They never appear in analytics.
- **PM decision:** N (proposal: 90 days).

## 3. Table names

Each proposed name checked against what the table really holds:

| Current | PM proposal | Recommendation | Why |
|---|---|---|---|
| `drips` | `faucet_disbursements` | **`faucet_disbursements`** ✓ | Clear and domain-oriented. |
| `settings` | `app_settings` | **`app_settings`** ✓ | Clear. |
| `purchases` | `onramp_orders` | **`onramp_orders`** ✓ | It is the card → USDC order, not only the card charge. |
| `withdrawals` | `cop_breb_payouts` | **`offramp_cop_orders`** | A row is the whole cash-out (quote, user deposit, payout). "Payout" is only the fiat leg and already a field (`providerPayoutId`). Pairs with `onramp_orders`; the rail (`bre-b`) is a field. |
| `mx_withdrawals` | `mxn_card_payouts` | **`offramp_mxn_orders`** | Same reason: it covers the Transak order, the deposit and the bridge, not just the payout. |
| `sim_mural_kv` | `muralpay_simulator_state` | **`mural_simulator_state`** | The code, docs and ADRs call the provider "Mural". |
| `transfers` | `p2p_transfers` | **`p2p_transfers`** ✓ | Clear. |
| `card_accounts` | `immersve_card_accounts` | **keep `card_accounts`** | Project rule: provider names live in adapters; columns are already `provider_*`. If the card provider changes, the name would be wrong. |
| `card_payments` | `card_transactions` | **keep `card_payments`** | "Transaction" collides with on-chain transactions (`tx_hash`) and the rows are sandbox test payments plus their refund. |
| `coinflow_webhook_events` | keep | keep ✓ | |
| `schema_migrations` | keep | keep ✓ | The runner creates it by name. |

## 4. Column naming convention

| Kind | Convention | Today (examples) | Proposed |
|---|---|---|---|
| USDC amount | `<what>_usdc_units` (BIGINT, 6 decimals) | `amount` in 5 tables; decimal string in `withdrawals.data` | `amount_usdc_units` |
| Fiat amount | `<what>_<ccy>_cents` | `total_cents` (USD), `quote_fee_cents` (MXN) | `total_usd_cents`, `quote_fee_mxn_cents`, … |
| FX rate | `<what>_fx_rate` (decimal text) | `quote_rate`, `final_rate` | `quote_fx_rate`, `final_fx_rate` |
| User | `<role>_user_id` (Privy id) | `user_id`, `sender_id`, `recipient_id` | `user_id`, `sender_user_id`, `recipient_user_id` |
| Wallet | `<role>_wallet_address` | `address`, `wallet`, `user_wallet`, `sender_wallet` | `wallet_address`, `sender_wallet_address`, `recipient_wallet_address` |
| Hash | `<leg>_tx_hash` | already consistent | — |
| Provider id | keep provider-specific names (`coinflow_payment_id`, `transak_order_id`, `provider_account_id`) | mixed | no change: low value, each flow has one provider |
| Status | `status`, `<leg>_status` | already consistent | — |
| Failure | `failure_reason` (+ `failure_category`) | `error`, `failure_message`, `failure_reason` | `failure_reason` everywhere |
| Timestamps | `<event>_at` | `expires_at` vs `auth_expires_at` | `authorization_expires_at` where it is an EIP-3009 expiry |

JSON keys inside `withdrawals.data` are **not** renamed (they are the application's object);
the generated columns already use the convention.

## 5. Data architecture and analytics

### 5.1 `operation_events` (history of state changes) — recommended
- **Table:** `id`, `operation_type` (`faucet_disbursement`, `onramp_order`, `offramp_cop_order`,
  `offramp_mxn_order`, `p2p_transfer`, `card_payment`), `operation_id` (text), `user_id`,
  `field` (`status`, `forward_status`, `refund_status`), `from_value`, `to_value`,
  `failure_reason`, `tx_hash`, `source` (`live` / `backfill`), `occurred_at`. No emails, keys,
  names, tokens or signatures.
- **How it's written: a Postgres trigger** (`AFTER INSERT OR UPDATE`) on the six operation tables,
  firing only when a status field changes. Why a trigger instead of code in each flow: it can't be
  forgotten by a new code path, it is in the same transaction as the change, and it needs **no
  change to the money flows**. The operation type is a trigger argument, so renames don't break it.
- **Backfill:** one `source = 'backfill'` event with the current state of each existing row (the
  past history is unknown and is not invented).
- **Cost:** one extra insert per state change; negligible at this volume.

### 5.2 Analytics views — recommended
Schema `analytics`, views only, explicit column names in the final convention:
- `analytics.operations` — one row per operation of any type: `operation_type`, `operation_id`,
  `user_id`, `direction` (into / out of the user's wallet), `amount_usdc_units`, fiat currency and
  amount when there is one, `fee_usd_cents` where known, `status` (raw), `status_group`
  (`in_progress` / `completed` / `failed` / `reversed`), `provider`, `created_at`, `updated_at`,
  `completed_at`.
- `analytics.operation_events` — the history, same columns as the table.
- `analytics.users` — `user_id`, `first_seen_at`, counts per operation type (derived; no users table).
- `analytics.daily_operations` — date × type × status group: count and volume (optional; handy for Metabase).
- The status mapping lives once, in the view, and a test checks it matches `src/server/activity.ts`.

### 5.3 Read-only access for Metabase and Claude — recommended
- A migration creates a **`NOLOGIN` role `analytics_reader`** with `USAGE` on `analytics` and
  `SELECT` on its views only: no access to `public` tables, no writes. Views run with their
  owner's rights, so the reader never touches base tables, sealed tokens or personal data.
- The login user (with password) is created **by hand in Railway** and granted that role: no
  password in the repo. Runbook in `docs/runbooks/`.
- Metabase and Claude (e.g. a read-only Postgres MCP) connect with that login. Hosting Metabase
  is not part of this plan.
- **To verify:** that Railway's Postgres user can `CREATE ROLE` (expected, not documented in `docs/providers/`).

### 5.4 Scheduled reconciliation — recommended before any dashboard
- **Problem:** pending operations only advance when someone opens the app (by design, no cron),
  so the database can show `pending` for operations already settled on chain.
- **Options:**
  1. **Railway cron service calling `POST /api/internal/reconcile` with a `CRON_SECRET`** —
     reuses the existing `advance…`/`reconcile…` functions and their locks. Needs an ADR because it
     is the first route authenticated by a machine secret instead of `requireUser`/`requireAdmin`.
     **Recommended.**
  2. A cron service running a script directly — duplicates the runtime and the `server-only` setup.
  3. Keep reconcile-on-read — no new piece, but dashboards stay unreliable.
- Runs with `withAdvisoryTryLock` (skips anything already being advanced), in batches, every few
  minutes. The retention job (2.6) runs in the same call.
- **To verify:** Railway's cron schedule for a service (not in `docs/providers/`).
- **PM decision:** frequency (proposal: every 5 minutes).

### 5.5 Amplitude — later, not in this plan
Product events (screen viewed, send started, cash-out confirmed…) sent from the app, with the
Privy id hashed and no personal data. Never a source of financial truth: money metrics come from
`analytics.*`. Gets its own `/spec` with the event list.

## 6. Implementation plan

Two specs: **005 (structure, phases 1–5)** and **006 (naming, phase 6)**. Each phase is one
migration and one or more commits, deployable and testable on its own. Migrations are
forward-only (the runner has no "down"): rollback = revert the code + a forward migration that
undoes the change.

### Phase 0 — Preparation (essential, no production change)
- Audit and this proposal committed on `build/data-model` ✓ (audit done).
- **Pre-flight queries (read-only) on Railway:** duplicate hashes in the three columns, distinct
  `withdrawals.status` values, rows violating any invariant in 2.4, amounts in `withdrawals.data`
  that don't parse. A file `specs/005-database-audit/preflight.sql` for the PM (or `/deploy`) to run.
- **Backup** of the Railway database before the first migration (verify how Railway offers it).
- Risk: none. Dependencies: none.

### Phase 1 — Integrity guards (essential) · migration `008_integrity_guards.sql`
- **Solves:** 2.2, 2.3, 2.4, provider reference in 2.5.
- **Tables:** `drips`, `purchases`, `withdrawals` (generated columns `deposit_tx_hash`,
  `amount_usdc_units`, `provider_payout_id`), `transfers`, `card_payments`, `mx_withdrawals`.
- **Code:** none.
- **Risk:** low; medium only if pre-flight finds bad rows (then stop and decide per case).
  Adding stored generated columns rewrites `withdrawals` (small table, seconds).
- **Regression tests:** full suite; new tests that a duplicate hash, an invalid status, a zero
  amount and each invariant violation are rejected, and that the generated columns match `data`.
- **Rollback:** migration dropping the constraints/columns.
- **Depends on:** phase 0.

### Phase 2 — Colombia cash-out idempotency (essential) · migration `009_withdrawal_request_key.sql`
- **Solves:** 2.1.
- **Files:** `openapi.yaml`, `src/server/withdrawals/{flow,http,store}.ts`, the cash-out API
  route, the cash-out screen component.
- **Risk:** low. Old rows have no key (nullable, partial index).
- **Regression tests:** `withdrawals.flow.test.ts`, `offramp.contract.test.ts`,
  `simulated.scenarios.test.ts`; new: same key twice → one withdrawal and one payout; two
  concurrent requests with the same key → one row.
- **Depends on:** phase 1 (same table; migration order).

### Phase 3 — Operation history (essential for traceability) · migration `010_operation_events.sql`
- **Solves:** 2.5, audit P2-1 and the P3 items about `drips` confirmation time and abandoned purchases.
- **Tables:** new `operation_events`; trigger function and triggers on the six operation tables; backfill.
- **Code:** none in the flows.
- **Risk:** low–medium: a faulty trigger would make the flow's update fail. Mitigated by tests on
  every transition of every flow.
- **Regression tests:** full suite (every flow passes through the triggers); new: each
  transition writes exactly one event with the right from/to; no personal data columns.
- **Rollback:** migration dropping the triggers (the table can stay).
- **Depends on:** phase 1 (final constraints in place). Independent of phase 2.

### Phase 4 — Scheduled reconciliation + retention (essential before dashboards) · ADRs 0014, 0015
- **Solves:** 5.4 and 2.6.
- **Files:** new `src/app/api/internal/reconcile/route.ts`, `src/server/reconcile.ts` (extended
  to every flow), `src/server/config.ts` (`CRON_SECRET`, `RETENTION_DAYS`), `.env.example`,
  `withdrawals/receipt.ts` (masked values), `openapi.yaml`, runbook, Railway cron service config.
- **Migration:** none. Masking is a data update done by the job; it changes no status, so it is
  logged (not an `operation_events` row).
- **Risk:** medium: first background writer. Mitigated: it only calls the existing idempotent
  `advance…` functions under their locks.
- **Regression tests:** new: wrong/missing secret → 401; a pending transfer/purchase/cash-out is
  advanced without a user request; masking only touches final cash-outs older than N days and
  the receipt still renders.
- **Depends on:** phase 3 (so its changes appear in the history). Needs the PM decisions on N and frequency.

### Phase 5 — Analytics layer (essential for the portfolio goal) · migration `011_analytics.sql`
- **Solves:** 5.2, 5.3, audit P2-3, P2-4.
- **Tables:** schema `analytics`, the views, role `analytics_reader`. Runbook for the login user.
- **Code:** none in the app.
- **Risk:** low (read-only objects). Role creation is cluster-wide: the migration must be
  idempotent (`IF NOT EXISTS` pattern) because the test database shares the local cluster.
- **Regression tests:** new: views return the expected rows for fixtures of each flow; status
  groups match `activity.ts`; no view column is an email, key, name, token or signature (checked
  via `information_schema`); `analytics_reader` can't read `public` tables or write anything.
- **Depends on:** phases 1 (generated columns) and 3 (events).

### Phase 6 — Naming (optional, cosmetic but requested) · spec 006 · migrations `012`, `013`
- **6a — `012_rename.sql`:** rename tables (section 3) and columns (section 4), and create
  **compatibility views with the old names and old columns**. Simple views are automatically
  updatable in Postgres, so code still using old names keeps working (needed while Railway runs
  the old and the new instance side by side during a deploy, and for rollback). Code, tests
  (`tests/global-setup.ts` `TRUNCATE` list included), `openapi.yaml` and docs move to the new names.
- **6b — `013_drop_compat_views.sql`:** after one successful production deploy, drop the old views.
- **Files:** every `store.ts`, `db.ts`, `reconcile.ts`, tests, docs
  (~70 SQL references, mechanical).
- **Risk:** medium (wide, mechanical diff). Analytics views and triggers survive renames (Postgres
  tracks objects by id, and triggers get the type as an argument).
- **Regression tests:** full suite on new names; new: old-name views accept the
  `INSERT … RETURNING`, `UPDATE … RETURNING` and `INSERT … ON CONFLICT` statements the code uses
  (to be verified, not assumed); `analytics.*` unchanged.
- **Rollback:** before 6b, revert the code only (the views keep old names working).
- **Depends on:** phases 1–5 done and deployed.

### After implementation (not now)
`DATA_ARCHITECTURE.md`, final ERD, data-flow diagrams and the simplified public version.

## 7. Summary table

| Phase | Change | Essential now? | Complexity | Risk | Code change | Migration |
|---|---|---|---|---|---|---|
| 0 | Pre-flight + backup | Yes | Low | None | No | — |
| 1 | Integrity guards | Yes | Low | Low | No | 008 |
| 2 | Cash-out idempotency | Yes | Low | Low | Small | 009 |
| 3 | `operation_events` | Yes (traceability) | Medium | Low–Med | No | 010 |
| 4 | Scheduled reconcile + retention | Yes, before dashboards | Medium | Medium | Yes | — |
| 5 | Analytics views + read-only role | Yes, for the portfolio | Low–Med | Low | No | 011 |
| 6 | Renames + compat views | Optional | Medium | Medium | Wide, mechanical | 012, 013 |

## 8. Decisions needed from the PM
1. Approve the plan and the phase order.
2. Table names where the recommendation differs from the PM proposal (`offramp_cop_orders`,
   `offramp_mxn_orders`, `mural_simulator_state`, keeping `card_accounts` and `card_payments`).
3. Retention period N for Bre-B recipient data (proposal: 90 days).
4. Reconciliation: option 1 (internal route + secret, needs an ADR) and frequency (proposal: 5 min).
5. Include `analytics.daily_operations` or let Metabase aggregate.
