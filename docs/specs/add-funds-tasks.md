# TASKS: Add funds (docs/specs/add-funds.md)

Contract order: server first, then UI. Criteria = numbers in the spec.

## 1. Contract and schema
- `openapi.yaml` (root): new purchase endpoints and the webhook.
- `db/migrations/002_purchases.sql`: `purchases` and `coinflow_webhook_events` tables.

## 2. Coinflow adapter
- `src/server/logs.ts`: JSONL logging to `logs/` (no secrets or personal data; off in tests).
- `src/server/onramp/coinflow/http.ts`: single wrapper with timeout, retries (only GET, or POST with an idempotency key) and logging.
- `src/server/onramp/coinflow/api.ts`: `CoinflowApi` (totals, payment link, payment by id, recent payments) and the HTTP implementation.
- `src/server/onramp/coinflow/mapping.ts`: Coinflow payment status → own stage; decline code → 4 messages; webhook parsing.
- Tests: `tests/coinflow.mapping.test.ts` (criterion 6: categories; criterion 13: parsing).

## 3. Purchase domain
- `src/server/purchases/store.ts`: access to `purchases` (Postgres).
- `src/server/purchases/flow.ts`:
  - `quotePurchase` / `startPurchase`: amount validation (min. 5, 2 decimals), 24 h cap with a per-user lock (criterion 2), payment link with `webhookInfo` and `idempotencyKey` = purchase id.
  - `bindPayment`: the browser reports the `paymentId`; it is verified against Coinflow (amount and customer) before storing it.
  - `applyWebhook`: authentication, deduplication by (payment, event), state change (criterion 13).
  - `advancePurchase`: reconciliation against Coinflow (criterion 17), validation of the deposit into the treasury (criterion 14), single forward with lock + conditional UPDATE (criterion 15), `delayed` after 10 min (criterion 16).
- `src/server/treasury.ts`: `usdcTransferTo(hash, to)` to validate Coinflow's deposit on chain (amount and confirmations).
- Tests: `tests/purchases.flow.test.ts` with a fake Coinflow and chain (criteria 2, 5, 6, 7, 12, 14, 15, 16, 17).

## 4. API routes
- `src/app/api/purchases/quote/route.ts`, `purchases/route.ts`, `purchases/[id]/route.ts`, `purchases/[id]/payment/route.ts`, `purchases/[id]/receipt/route.ts`, `webhooks/coinflow/route.ts` (responds 200 and processes with `after()`).
- `src/server/purchases/http.ts`: `requirePurchaseUser` (admin = 403, criterion 11) and public view.
- Tests: `tests/purchases.http.test.ts` (criteria 11, 13).

## 5. UI
- `src/components/add-funds.tsx`: full screen (amount → summary with expandable Fees → Coinflow payment in an iframe → states → receipt).
- `src/components/wallet-app.tsx`: **Add funds** button to the left of Send (non-admin only).
- `src/server/activity.ts`: purchases as **Deposit · Card purchase** (criterion 8).
- Purchase PDF receipt (criterion 9), reusing the cash-out receipt drawing.
- `CoinflowPurchaseProtection` in the layout.

## 6. Wrap-up
- `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`.
- README (Add funds section), `.env.example`.
- `refuter` review, push the branch.
