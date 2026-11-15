# Tasks — 004 Virtual card (Immersve)

Contract order: storage and provider adapter → card flows → mirror and payments → API → UI → docs.
Criteria numbers refer to "Acceptance criteria" in `spec.md`. Provider facts: `docs/providers/immersve.md`.

## T1 — Foundations: config, token encryption, schema, Immersve HTTP client ✅
1. `src/server/config.ts`: `config.immersve()` (API URL, client app id, login origin, card program,
   funding channel), `config.cardMirrorEnabled()`, `config.cardTokenKey()` (32-byte key, hex or base64).
   Document all in `.env.example`. (criterion 16)
2. `src/server/cards/crypto.ts`: AES-256-GCM `sealToken` / `openToken` for Immersve tokens.
3. `db/migrations/007_cards.sql`: `card_accounts` (one row per user: Immersve account, funding source,
   sealed tokens, card id/last4/expiry/name, nickname, phone-sent flag, pin_set_at, frozen) and
   `card_payments` (test payments + refunds, idempotency key, EIP-3009 authorization, states,
   one in-progress payment per user via partial unique index). Add both tables to the TRUNCATE in
   `tests/global-setup.ts`.
4. `src/server/cards/immersve/http.ts`: the single exit to Immersve: timeout, retries only for safe
   calls, `logs/immersve.jsonl` with path, status, ms, response keys; never bodies, tokens, PAN, CVV,
   PIN or callback URLs. `logEvent` channel `immersve`. (criterion 15)
5. `src/server/cards/immersve/provider.ts` + `mapping.ts`: implements `CardProvider`
   (`src/server/cards/types.ts`) with Immersve names only inside `immersve/`. Mapping of
   spending-prerequisites → `kyc: required|pending|approved|rejected`, cents conversion helpers.
- Tests: `tests/cards.foundations.test.ts` (crypto round trip and tamper, config validation, mapping,
  cents ↔ units, HTTP wrapper redaction/retry with a fake `fetch`).

## T2 — Card onboarding and card management (server) ✅
`src/server/cards/flow.ts` (with `CardDeps`: provider, chain, clock) and `store.ts`.
1. Session: `startLogin(user)` → message to sign; `completeLogin(user, requestId, signature)` stores
   the sealed tokens; `withSession` refreshes (single-use refresh token) under advisory lock
   `card-session:<user>`. Login also sends the email and expected spend.
2. `cardState(user)`: stage `not_started | kyc_required | kyc_pending | kyc_rejected | ready | active`,
   card public view, KYC link when needed (fresh every call). (criteria 2, 3, 4)
3. `createCard(user, { phone, nickname })`: requires KYC approved; sends phone; creates the card only
   if the row has none (lock `card:<user>`); returns the same card on repeat. (criteria 2, 4, 13, 17)
4. `setNickname`, `setPin` (local rules first, then Immersve; never stored/logged), `setFrozen`,
   `detailsToken` (returns only the callback URL), `billingAddress`. (criteria 7, 8, 9, 17)
5. Admin is rejected (`403`) by the HTTP layer (T4). Provider errors → `card_unavailable` (503). (criterion 14)
- Tests: `tests/cards.flow.test.ts` with a fake provider and the test database.

## T3 — Mirror, test payments, refunds, activity (server) ✅
1. `syncMirror(user)`: under lock `card:<user>`, target = on-chain USDC − approved-not-collected +
   refunds-not-confirmed; deposit/withdraw the difference in Immersve. Runs on `cardState`. (criteria 5, 6)
2. `startPayment(user, { merchant, amountUsdc, idempotencyKey })`: validates (0.01–100, balance,
   one in progress), builds the EIP-3009 authorization to the treasury → `created` + typed data. (10, 11, 13)
3. `submitPayment(user, id, signature)`: lock; verify signature/expiry; frozen → `declined`; sync;
   Immersve authorize+clear (PAN fetched in memory only); declined → `declined` (nothing broadcast);
   approved → hash stored → treasury broadcasts → `collecting` → reconciled to `collected` /
   `not_collected` (only after expiry + unused nonce). (10, 11, 13)
4. `refundPayment(user, id)`: only `collected`, once; Immersve refund+clear → `refunding`; treasury
   sends USDC back (hash stored first, retried on read until it has a hash) → `refunded`. (12, 13)
5. Card payments and refunds appear in `activityFor` (Home transactions). (10)
- Tests: `tests/cards.payments.test.ts` (fake provider + fake chain, real signatures).

## T4 — API routes and contract ✅
1. `openapi.yaml`: `/api/card`, `/api/card/login`, `/api/card/login/complete`, `/api/card/create`,
   `/api/card/details-token`, `/api/card/pin`, `/api/card/freeze`, `/api/card/billing-address`,
   `/api/card/payments`, `/api/card/payments/{id}`, `/api/card/payments/{id}/submit`,
   `/api/card/payments/{id}/refund`.
2. Routes in `src/app/api/card/**/route.ts`, all with `requireCardUser` (rejects admin 403). (1)
3. `src/server/cards/http.ts`: error mapping and public views (no wallet, tokens or authorization).
- Tests: `tests/cards.http.test.ts` (session mocked like `transfers.http.test.ts`).

## T5 — UI ⏳
1. `src/components/card/*`: card art, Home widget (half width, name + Available to spend), get-card
   flow (intro → type → verify with link + QR → checking → details → PIN → ready), Card section
   (large card + Your cards + Card transactions + Test a payment), right-side details drawer
   (show details with Copy + 60 s, PIN, freeze, billing address, edit nickname).
2. `src/app/card/page.tsx`; `wallet-app.tsx`: `card` view, nav item (hidden for admin), Home grid.
3. Signing: SIWE message with Privy `useSignMessage`; payment with `useSignTypedData`.
- Verified with `tsc`, `eslint`, `next build`; manual steps in the final summary. (1, 2, 3, 5, 7, 9, 17)

## T6 — Docs and finish ⏳
README, ARCHITECTURE.md (card flow + mirror), docs/status.md, docs/runbooks (Immersve sandbox revoked),
`.env.example`. Full `tsc`, `eslint`, `npm test`, `npm run build`.
