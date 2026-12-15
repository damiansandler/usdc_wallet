# 005 — PostgreSQL database audit

Status: audit only — nothing has been changed. Proposals await PM approval before a spec is written.
Date: 2026-11-22. Scope: `db/migrations/001–007`, `scripts/migrate.mjs`, every `store.ts`, `db.ts`,
the money flows in `src/server/` and the ADRs.

## 1. Summary

The schema is in good shape for a testnet prototype. The money-critical guards are real and
enforced by the database, not only by code: per-user idempotency keys, unique on-chain hashes,
"one in progress per user" partial unique indexes, conditional `UPDATE ... WHERE status = $from`
transitions, and advisory locks around limits and the treasury. Balances are never stored.

The issues found are about **consistency between tables**, **traceability** (no history of
state changes) and **analytics readiness**, not about losing money. One table, `withdrawals`
(Colombia), is the outlier: it keeps almost everything in JSONB and misses guards the other
tables have.

## 2. How data is split today

| Data | Source of truth | Local copy |
|---|---|---|
| Identity, email, embedded wallet | Privy | `user_id` (Privy DID) and wallet/email snapshots per operation |
| USDC balances | Polygon Amoy (USDC contract) | none (read from chain) |
| Operation state (purchase, transfer, cash-out, card payment, drip) | Postgres | — |
| Final truth of a send | Chain (tx receipt, `authorizationState`) | `tx_hash` + status, reconciled on read |
| Card payment, KYC, card data | Coinflow / Transak / Immersve | provider ids, last 4 digits, sealed Immersve session |
| Mural payouts | Simulator (`sim_mural_kv`) | `withdrawals.data.providerPayoutId` |

Relationships are **logical only**: there are no foreign keys. Every table points to the user
by the Privy `user_id` (text). The only id that points to another local table is
`coinflow_webhook_events.purchase_id`.

## 3. Findings

Severity: **P1** = verified, worth fixing soon · **P2** = verified, matters for analytics or
traceability · **P3** = minor / nice to have. "Verified" means checked in the code or migrations.

### P1-1. `withdrawals` (Colombia) lacks the guards the other money tables have — verified
- No unique index on the deposit hash (it lives in `data->>'depositTxHash'`). `transfers`,
  `card_payments` and `mx_withdrawals` all have one.
- No `CHECK` on `status`; every other operation table has one.
- The amount is a decimal string in JSON (`amountUsdc: "12.5"`), not on-chain units as `BIGINT`
  like every other table. Not wrong (the code converts with `amounts.ts`), but it can't be summed
  in SQL without a cast and breaks the "units as bigint" convention.
- *(Fixed 2026-12-15, migration `009`.)* `startWithdrawal` has no client idempotency key: a double tap creates two withdrawals (each
  with its own payout). Low money risk because each one still needs its own signature, but it
  leaves orphan payouts at the provider.

**Proposal:** add *generated columns* derived from `data` (`deposit_tx_hash`, `amount`
in units, `provider_payout_id`) with a unique index on the hash, and a `CHECK` on `status`
added `NOT VALID` then validated. Generated columns need **no application code change**.
The idempotency key at start is a small code change (same pattern as transfers).
Complexity: low. Migration risk: low (check existing rows for duplicates first).

### P1-2. Uniqueness of on-chain hashes is inconsistent — verified
`drips.tx_hash` and `purchases.forward_tx_hash` have no unique index, while
`purchases.settle_tx_hash`, `transfers.tx_hash`, `card_payments.tx_hash/refund_tx_hash` and the
`mx_withdrawals` hashes do. Today the code only writes treasury-generated hashes, so no duplicate
is expected, but the database is the last line of defense against double sends (AGENTS.md).

**Proposal:** partial unique indexes `WHERE tx_hash IS NOT NULL` on both.
Complexity: low. Migration risk: low.

### P1-3. Personal data of third parties in `withdrawals.data` — verified
Each Colombian cash-out stores the recipient's Bre-B key (which can be a phone number, email or
ID number), the holder's name and the sender's email, with no retention rule. The recipient is
not a user of the app. The other tables were designed to avoid this (`mx_withdrawals` stores
only the last 4 digits).

**Proposal:** keep them (receipts need them), but (a) never expose them in analytics views,
(b) decide a retention rule (for example, mask the key after N days), recorded in an ADR.
Complexity: low (views) / medium (masking job). Migration risk: none for views.

### P2-1. No history of state changes — verified
Every table keeps only the current `status` and `updated_at`. When a purchase went from
`paid` to `forwarding` to `deposited`, or a transfer failed and why, is not recoverable from the
database. Provider logs go to `logs/*.jsonl` on the container disk, which on Railway is very
likely wiped on every deploy (needs verification) and is not queryable.

**Proposal (optional, the main new table worth considering):** one append-only
`operation_events` table (`id`, `operation_type`, `operation_id`, `user_id`, `from_status`,
`to_status`, `reason`, `tx_hash`, `created_at`), written in the same place each `transition`
runs. It gives traceability, time-in-state metrics and funnels for analytics.
Complexity: medium (touch each flow's transition function). Migration risk: low (new table,
nothing existing changes).

### P2-2. Statuses can be stale because reconciliation only happens on read — verified
By design (ARCHITECTURE.md "no cron"), a pending operation only advances when someone opens the
app or `/admin`. A dashboard reading the database directly will show `pending` operations that
are actually done (or failed) on chain.

**Proposal:** a scheduled call to an internal reconcile endpoint (for example a Railway cron
service) before relying on dashboards. Out of the database itself, but it decides whether the
data is trustworthy. Complexity: medium. Migration risk: none.

### P2-3. Not ready for Metabase / Claude: no read-only access and no unified view — verified
- There is a single database user (the app's `DATABASE_URL`). Connecting Metabase or Claude with
  it would give write access and expose the sealed Immersve tokens, emails and Bre-B keys.
- Each flow has its own statuses and units (USDC units, decimal strings, USD cents, MXN cents,
  COP strings). Every chart would re-implement the mapping that `activity.ts` does in code.

**Proposal:** an `analytics` schema with a few views and a read-only role that can only read
that schema:
- `analytics.operations` — one row per operation of any type: type, user_id, amount in USDC
  units, common status (`in_progress` / `completed` / `failed`), raw status, created/updated.
- `analytics.users` — distinct `user_id` with first-seen date (derived; no users table).
- Views exclude emails, Bre-B keys, names, tokens and signatures.

**Amplitude** is event-based product analytics: it should receive events from the app (screen
viewed, send started…), not read Postgres. The database stays the truth for money metrics.
Complexity: low–medium. Migration risk: none (views and a role only).

### P2-4. Currencies are implicit — verified
There is no currency column; the currency is implied by the column (`amount` = USDC units,
`total_cents` = USD, `quote_fee_cents` = MXN, `copAmount` = COP string, `quote_rate` = decimal
text). Correct for today's single-currency-per-flow design; the risk is analysts mixing them.

**Proposal:** no schema change; name the currency explicitly in the analytics views
(`fee_mxn_cents`, `total_usd_cents`). Complexity: low.

### P3 — minor
- **Two migrations numbered 007** (`007_cards.sql`, `007_mx_withdrawals.sql`). Harmless (the
  runner keys by file name) and applied migrations can't be renamed. Next one must be `008`.
- **`drips` has no `updated_at`/`confirmed_at`**: time-to-confirm can't be measured.
- **`settings` has no audit** of who changed a value or when (faucet pause).
- **Unpaid purchases are deleted** (`deleteUnpaidPurchase`): correct (no money moved), but
  checkout abandonment can't be measured. `operation_events` (P2-1) would cover it.
- **Email snapshots** are duplicated in `drips`, `purchases`, `transfers`, `withdrawals`.
  Acceptable as a point-in-time snapshot for receipts; Privy is the source of truth.
- **`card_payments.signature`** keeps a signed EIP-3009 authorization. It can only move funds to
  the treasury and expires, so the risk is low; worth noting for production.
- **`purchases.fees` JSONB** has a fixed shape; fine as is. Extract `totalFeesCents` in the view.

## 4. What is NOT recommended (to avoid overengineering)

- **`users` or `wallets` tables:** Privy owns identity and wallets; a copy would drift.
- **Foreign keys everywhere:** with no users table there is nothing to point to; the single
  candidate (`coinflow_webhook_events.purchase_id`) adds little.
- **A balances table or ledger:** the chain is the ledger (ADR 0005).
- **Splitting `authorization_data` JSONB into columns:** it's an opaque signed payload.
- **Lookup tables for statuses, an ORM, or partitioning:** no need at this size.
- **Rewriting `withdrawals` into normal columns:** generated columns get the guards without
  touching the flow; a full rewrite waits for the real Mural integration.

## 5. Proposed changes, prioritized

| # | Change | Fixes | Complexity | Migration risk | Code change |
|---|---|---|---|---|---|
| 1 | Unique hashes on `drips`, `purchases.forward_tx_hash` | P1-2 | Low | Low | No |
| 2 | Generated columns + unique hash + status `CHECK` on `withdrawals` | P1-1 | Low | Low | No |
| 3 | Idempotency key when starting a Colombia cash-out | P1-1 | Low | None | Yes (small) |
| 4 | `analytics` schema, views without personal data, read-only role | P2-3, P2-4, P1-3a | Low–Med | None | No |
| 5 | Retention rule for Bre-B recipient data (ADR) | P1-3b | Low–Med | Low | Maybe |
| 6 | `operation_events` history table | P2-1, P3 | Medium | Low | Yes |
| 7 | Scheduled reconciliation | P2-2 | Medium | None | Yes |
| 8 | `drips.confirmed_at`, `settings` audit columns | P3 | Low | Low | Yes (small) |

Before any migration: check the Railway database for rows that would violate the new unique
indexes or `CHECK`s; if any exist, stop and decide case by case.
