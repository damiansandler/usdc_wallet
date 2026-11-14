# Tasks: Withdraw to Mexico (Transak)

Spec: [spec.md](spec.md). Branch: `build/withdraw-mexico`. Minor rulings: [decisions.md](decisions.md).
Names: domain `src/server/mx-withdrawals/`, table `mx_withdrawals`, API `/api/mx-withdrawals/*`
(the existing `withdrawals` are the Colombia cash-out).

Legend: ✅ done · ⚠️ done with a caveat · ⏳ pending.

## T1 · Contract and configuration ⚠️ (`.env.example` not editable by the build, see decisions.md)
1. `openapi.yaml`: document `GET /api/mx-withdrawals/quote`, `GET /api/mx-withdrawals/limits`,
   `POST /api/mx-withdrawals`, `GET /api/mx-withdrawals/{id}`, `POST /api/mx-withdrawals/{id}/order`,
   `POST /api/mx-withdrawals/{id}/submit`, `POST /api/mx-withdrawals/{id}/cancel`.
2. `src/server/config.ts`: `transak()` (env, key, secret, URLs, referrer domain), `mxWithdrawals()`
   (min 10, max 200 per 24 h), `transakTestnetBridge()` (refused with `TRANSAK_ENV=production`).
3. `.env.example`: new variables. Test: `tests/mx-withdrawals.config.test.ts` (defaults, invalid
   values, bridge refused in production). Covers: business rules (limits), ADR 0011 switch.

## T2 · Transak adapter ✅
1. `src/server/offramp/transak/http.ts`: single HTTP wrapper (timeout, retries for safe calls,
   `logs/transak.jsonl` with call/status/ms/keys only), partner access token cached until expiry
   and refreshed once on 401.
2. `src/server/offramp/transak/api.ts`: `quote`, `createWidgetUrl`, `getOrder` (Transak formats).
3. `src/server/offramp/transak/mapping.ts`: Transak status → app status; order → app `MxOrder`
   (exact amounts with `toScaled`, never floats); widget params (SELL, MXN, USDC, polygon, locked
   amount, card, walletRedirection, partnerOrderId, userData).
4. `src/server/mx-withdrawals/types.ts`: provider interface in app terms.
5. Tests: `tests/transak.mapping.test.ts` (status table, order parsing, widget params, userData
   shape, no Transak names outside the adapter). Covers: technical notes (status mapping), edge 4/13.

## T3 · Treasury: test-token leg ⚠️ (no unit test of the viem plumbing, same as the other treasury sends; covered through the flow's fake chain)
1. `src/server/treasury.ts`: `sendTreasuryTx` takes the contract address; `sendTestToken(to, units)`,
   `testTokenBalance()`, `polBalance()`. Bridge token constant in `src/lib/usdc.ts`.
   Covered through the flow's fake chain (same pattern as the other flows).

## T4 · Store and migration ✅
1. `db/migrations/007_mx_withdrawals.sql` (no personal-data columns).
2. `src/server/mx-withdrawals/store.ts`: insert, get, conditional `transition`, usage (24 h),
   active-of-user, list. Covered by T5 tests.

## T5 · Flow ✅
`src/server/mx-withdrawals/flow.ts` + `deps.ts`. Test: `tests/mx-withdrawals.flow.test.ts`.
1. `quoteWithdrawal` — amount validation (min, balance, 24 h max) + provider quote. AC 2, 3.
2. `startWithdrawal` — details validation (not stored), one at a time, treasury ready, reserve,
   widget URL with locked amount and details. AC 4, 5, 13; edge 3, 7, 9, 11.
3. `attachOrder` — read the order on the server and validate it; build the EIP-3009 authorization
   (to the treasury with the bridge, to Transak's address without it). AC 6; edge 10.
4. `submitWithdrawal` — signature, balance re-check, hash stored before broadcast. AC 6, 13; edge 7, 8.
5. `advance` — deposit confirmation, bridge leg (TRNSK, hash stored first, stock checked),
   Transak status polling, cancellations and expiry. AC 7, 8, 10, 11, 12; edge 1, 2, 5, 6, 12.
6. `cancelWithdrawal`, `listUserMxWithdrawals`, `mxWithdrawalLimits`.

## T6 · API routes ✅
`src/app/api/mx-withdrawals/**`, `src/server/mx-withdrawals/http.ts` (public view without wallet
addresses or personal data). Test: `tests/mx-withdrawals.http.test.ts`. AC 14 (admin 403) and the
request/response shapes from `openapi.yaml`.

## T7 · Activity and receipt ✅ (PDF receipt at `/api/mx-withdrawals/{id}/receipt`)
`src/server/activity.ts` (Withdrawal · Mexico in Last transactions / Transactions),
receipt data in the public view. Test in `tests/mx-withdrawals.http.test.ts`. AC 9.

## T8 · Frontend ⚠️ (checked with tsc, lint, build and a review; not walked through signed in — needs the PM's Privy login)
1. `src/components/wallet-app.tsx`: fourth button **Withdraw** (hidden for admins).
2. `src/components/withdraw-mx.tsx`: country → amount + quote → details (when needed) → Transak
   iframe (listens to `TRANSAK_WALLET_REDIRECTION` / `TRANSAK_ORDER_CREATED` / `TRANSAK_WIDGET_CLOSE`)
   → sign (Privy `signTypedData`) → progress (polling) → done / failed / cancelled.
   Checked with `tsc`, lint and the browser (not unit-tested, like the other sheets).

## T9 · Full check and docs ✅
Full tests, lint, build. `docs/providers/transak.md`, runbook for refunds after deposit,
`ARCHITECTURE.md`, `docs/status.md`, `docs/business.md`, README if needed.

## Acceptance criteria status
| AC | Status | Where |
|---|---|---|
| 1-3 amount, quote, limits | ✅ automated | flow + http tests |
| 4 details asked, validated, not stored | ✅ automated | flow test (row has no personal data) |
| 5 Transak with amount locked and details pre-filled | ✅ automated (params) · ⚠️ real widget not run | mapping test; live test builds a real widget URL |
| 6 sign, exact amount, no POL | ✅ automated | flow + http tests |
| 7 USDC → treasury, TRNSK → Transak | ✅ automated (fake chain) · ⚠️ not on Amoy yet | flow test |
| 8 order in Transak dashboard, progress to "sent" | ⚠️ needs the manual staging run | — |
| 9 receipt | ✅ automated (PDF and fields) | http test |
| 10 `+failed` / `+refund` | ✅ automated (mapped states) · ⚠️ real Transak run pending | flow test |
| 11 close / not signing → no money moved | ✅ automated | flow test |
| 12 USDC in / TRNSK out record | ✅ automated | flow test (deposit and bridge hashes) |
| 13 one at a time, no double send | ✅ automated | flow test |
| 14 admins blocked | ✅ automated | http test; button hidden in UI |
| 15 tests with Transak simulated | ✅ | full suite |
