# TASKS: Send with options (Cash / USDC) and USDC transfers by email (SPEC.md)

Contract order: server first, then UI. "C<n>" = SPEC.md criterion n.
The Add funds tasks are in `docs/specs/add-funds-tasks.md`.

## 1. Configurable limits and schema ✅
1. `src/server/config.ts`: `config.transfers()` → `{ min, maxPerDay }` in 6-decimal units
   (`TRANSFER_MIN_USDC`, default `1`; `TRANSFER_MAX_USDC_PER_DAY`, default `500`). Invalid
   values = `ConfigError`. (C14)
2. `.env.example`: document the two variables (added by hand by the PM; the permission settings block Claude from editing `.env*`).
3. `db/migrations/006_transfers.sql`: `transfers` table (id, sender, recipient, amount in
   units, state `created|pending|confirmed|failed`, idempotency key unique per sender,
   JSONB authorization, hash, expiry, failure reason, dates).
4. `tests/global-setup.ts`: include `transfers` in the TRUNCATE.
- Test: `tests/transfers.config.test.ts` (C14: defaults, change by variable, invalid values).

## 2. Transfer domain (server) ✅
1. `src/server/transfers/store.ts`: access to `transfers` (insert, read, update, 24 h usage,
   lists by sender/recipient, pending ones).
2. `src/server/transfers/flow.ts` with injectable dependencies (`TransferDeps`: user
   directory, chain, limits, TTL, clock):
   - `normalizeEmail` / `lookupRecipient`: lower case and no spaces (C9); `0x…` rejected (C8);
     `found` / `not_found` / `self` / `cannot_receive` (admin or no wallet) (C5, C6, C7).
   - `startTransfer`: amount with 2 decimals and ≥ minimum (C11); on-chain balance (C10); recipient
     looked up on the server (C16); reservation with a per-sender `pg_advisory_xact_lock` and 24 h cap
     (C12, C13); idempotency by key (C17); returns the EIP-3009 authorization to sign (C15).
   - `submitTransfer`: per-sender lock; valid signature; expiry; balance re-check (C19);
     hash stored before broadcasting; rejection → `failed` without moving funds (C21); repeating = same transfer (C17).
   - `advanceTransfer` / `reconcileTransfers`: `pending` → `confirmed` | `failed` (reverted, or not
     found after the authorization expired and the nonce is unused), never because of a timeout (C20); expired `created` → `failed`.
   - `recentRecipients`: latest USDC and Bre-B recipients without repeats (C4).
3. `src/server/transfers/activity.ts`: transfer → `Transfer · Sent to` (sender) / `Deposit · Received from` (recipient) (C24, C25).
4. `src/server/auth.ts`: `findUserByEmail` (Privy `getByEmailAddress`), without exposing the client.
5. `src/server/transfers/deps.ts`: real dependencies.
- Tests: `tests/transfers.flow.test.ts` (test Postgres, fake chain and directory, real EIP-3009 signatures).

## 3. API contract and routes ✅
1. `openapi.yaml`: `POST /api/transfers/lookup`, `GET /api/transfers/limits`, `POST /api/transfers`,
   `GET /api/transfers/{id}`, `POST /api/transfers/{id}/submit`, `GET /api/send/recents`, and
   `transfers` in `GET /api/admin`. Before implementing.
2. `src/server/transfers/http.ts`: `requireTransferUser` (admin = 403, C22), errors and public view.
3. Routes in `src/app/api/transfers/…` and `src/app/api/send/recents/route.ts`.
4. `src/server/activity.ts`: add the transfers (C24, C25).
5. `src/app/api/admin/route.ts`: return the current limits (C14).
- Test: `tests/transfers.http.test.ts` (C16, C17, C22, error codes).

## 4. UI ✅
1. `src/components/send.tsx`: Send screen (search, Cash/USDC, Recent) and Send cash (Colombia /
   Mexico *Soon*) (C1–C4).
2. `src/components/cash-out.tsx`: `onBack` prop to go back to the country list (C2).
3. `src/components/send-usdc.tsx`: email → amount → review → Privy → Processing → success / failure,
   notice after 2 min (C5–C12, C18–C23).
4. `src/components/wallet-app.tsx`: Send opens the new screen.
5. `src/components/admin-app.tsx`: read-only *USDC transfers* card (C14).
- Verification: `tsc`, `eslint`, `next build`, a browser walkthrough with a simulated API, and a
  real transfer of 1 USDC between two accounts on Amoy done by the PM.

## 5. Wrap-up ✅
- `npx tsc --noEmit && npx eslint src tests && npm test && npm run build`.
- README (Send, API, variables, tables), `docs/status.md`, links to `docs/specs/add-funds.md`.
- `refuter`, push the branch.
