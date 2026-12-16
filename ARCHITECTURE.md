# Architecture

How the USDC Wallet works: the pieces, how money moves in each flow, who pays the gas,
how users authenticate, and how state is kept consistent. For *why* each choice was made,
see the ADRs in [docs/adr/](docs/adr/). For setup, see the [README](README.md).

## Overview

```
 Browser (Next.js client)                      Server (Next.js API, src/server/)          External
 ─────────────────────────                     ─────────────────────────────────          ────────
 Privy SDK: email login, embedded wallet  ──►  verifies the Privy token on every call ──►  Privy
 signs EIP-712 authorizations (no gas)         builds authorizations, decides destinations
 Coinflow checkout (iframe)               ──►  purchases flow + webhook               ◄──►  Coinflow
 Card: wallet login, card details (direct ──►  card flow, mirror, test payments      ◄──►  Immersve (public sandbox)
 from Immersve to the browser)
                                               cash-out flow (simulated Mural)        ◄──►  Mural (simulated)
 Transak iframe (login, KYC, card)        ──►  Mexico withdrawal flow                ◄──►  Transak (staging)
                                               treasury: signs & broadcasts, pays gas ──►  Polygon Amoy (RPC fallback)
                                               Postgres: state, locks, idempotency
```

- **One Next.js app** serves the UI and the API (`src/app/api/`). Server-only code lives in
  `src/server/` and is the only place with secrets.
- **Polygon Amoy** (testnet) holds the balances. The app never keeps balances in its database:
  balances are always read from the chain.
- **Postgres** stores operations (drips, purchases, cash-outs, transfers), their states and
  idempotency keys, and provides cross-instance locks.

## Key concepts

### The treasury
The treasury is **the admin account's Privy wallet** (`ADMIN_EMAILS`), whose private key is
in `TREASURY_PRIVATE_KEY` on the server ([ADR 0001](docs/adr/0001-admin-wallet-is-the-treasury.md)).
It has two jobs:
1. **Holds USDC** that it sends itself: test USDC for the faucet, and the USDC Coinflow settles
   that it forwards to buyers.
2. **Pays the gas** (in POL) for every on-chain transaction the app makes, including the ones
   that move *users'* USDC.

### Gas sponsorship: users never need POL
Users only hold USDC; they never have POL to pay gas. The treasury pays it in two ways
([ADR 0002](docs/adr/0002-treasury-sponsors-gas-with-eip-3009.md)):

| Flow | Whose USDC moves | How | Who pays the gas |
|---|---|---|---|
| Faucet drip | Treasury → user | Treasury sends a normal `transfer` | Treasury |
| Purchase forward | Treasury → user | Treasury sends a normal `transfer` | Treasury |
| Cash-out deposit | User → provider deposit address | User signs an EIP-3009 authorization, treasury broadcasts it | Treasury |
| USDC transfer | User → another user | User signs an EIP-3009 authorization, treasury broadcasts it | Treasury |
| Mexico withdrawal | User → Transak (testnet: user → treasury, then treasury → Transak in TRNSK) | User signs an EIP-3009 authorization, treasury broadcasts it; testnet bridge sends TRNSK | Treasury |

**How EIP-3009 works here.** Circle's USDC contract has `transferWithAuthorization`:
1. The server builds an authorization: `from` (the user's Privy wallet), `to` (decided by the
   server), `value` (exact amount), a validity window (15 minutes) and a random `nonce`
   (`src/server/eip3009.ts`).
2. The browser asks Privy to sign it (EIP-712, `useSignTypedData`). Signing is off-chain: no gas.
3. The server checks the signature belongs to `from`, then the treasury submits
   `transferWithAuthorization(...)` to the chain and pays the gas
   (`submitTransferWithAuthorization` in `src/server/treasury.ts`).
4. The contract verifies the signature again and moves the USDC directly from `from` to `to`.
   Nobody can change the destination or the amount, and a nonce can be used only once.

The treasury never holds the user's USDC in these flows: it only relays the signed message.

**Operational consequences**
- The treasury must keep POL. `/admin` shows its POL balance with a *Low gas* warning below
  0.05 POL. Top-up steps: [docs/runbooks/treasury-low-on-gas.md](docs/runbooks/treasury-low-on-gas.md).
- If the treasury has no POL, sends fail **before** broadcasting: faucet → `503 The faucet is out
  of funds`; transfers → *"Transfers are temporarily unavailable."*; nothing moves.
- Transfer limits (min 1, max 500 USDC per user per 24 h) also cap how much gas a user can make
  the treasury spend.
- Before production this has to change: a key in an environment variable is not acceptable for
  real money (see `docs/status.md`).

### Sending transactions safely
All treasury transactions go through one function (`sendTreasuryTx` in `treasury.ts`):
- **Serialized:** one at a time across instances (Postgres advisory lock `treasury-tx`), each
  with the `pending` nonce read from the chain.
- **Hash before broadcast:** the transaction is signed, its hash computed and handed to an
  `onSigned` callback that **stores it in the database first**; only then is it broadcast.
- **Three outcomes:** `broadcast`, `unknown` (at least one RPC left it in doubt: it may have gone
  out) and `rejected` (certain it didn't go out: it failed before signing, or every RPC that was
  asked refused it when validating it).
- **Never failed because of a timeout:** a send stays `pending` and is reconciled against the
  chain later. It becomes `failed` only on certainty (reverted, rejected by validation, or —
  for EIP-3009 — not found after its authorization expired and the contract confirms the nonce
  is unused).
- **RPC fallback:** `amoyTransport()` tries several public Amoy RPCs (see
  [docs/providers/polygon-rpc.md](docs/providers/polygon-rpc.md)).

### Authentication with Privy
See [docs/providers/privy.md](docs/providers/privy.md) and
[ADR 0007](docs/adr/0007-privy-email-login-verified-on-the-server.md).
1. **Sign-in (client):** the custom sign-in screen uses Privy's headless email flow
   (`useLoginWithEmail`: `sendCode` → `loginWithCode`), without Privy's modal.
2. **Wallet:** Privy creates an embedded Ethereum wallet for new users (`createOnLogin:
   'users-without-wallets'`). Because the headless flow doesn't always trigger it,
   `wallet-app.tsx` creates it with `useCreateWallet` if a signed-in user has none.
3. **Every API call** sends `Authorization: Bearer <Privy access token>` (`useApi` in
   `src/lib/api.ts`).
4. **The server** (`requireUser` in `src/server/auth.ts`) verifies the token with the Privy App
   Secret, then fetches the user from Privy to read their **email** and **embedded wallet
   address**. Those values come from Privy, never from the browser.
5. **Admin role:** the user is admin if their email is in `ADMIN_EMAILS`. `requireAdmin` guards
   `/api/admin`; user-only routes reject admins with `403`.
6. **Demo link** ([spec](specs/007-demo-login/spec.md), [ADR 0016](docs/adr/0016-demo-account-credentials-are-public.md)):
   `/?demo` signs in automatically with a Privy test account whose credentials are public
   (`NEXT_PUBLIC_DEMO_EMAIL`, `NEXT_PUBLIC_DEMO_CODE`). Off when they are unset or the demo email is
   an admin; an open session is never replaced. All visitors share that account,
   so the API never tells it who the other party of a transfer is (`src/server/shared-account.ts`).
7. **Looking up other users:** USDC transfers find the recipient with Privy's
   `getByEmailAddress` on the server (`findUserByEmail`). The wallet found is used as the
   destination and is never returned by the lookup endpoint.

## Money flows

### Faucet (test USDC)
`POST /api/faucet` → `reserveDrip` checks limits and inserts the drip in one transaction (per-user
lock) → treasury `sendUsdc` (hash stored first) → `reconcilePending` checks `pending` drips
against the chain on every faucet/admin read.

### Add funds (card → USDC) — [spec](specs/001-add-funds/spec.md), [ADR 0003](docs/adr/0003-coinflow-settles-into-the-treasury.md)
1. Server quotes with Coinflow and creates a hosted payment link (`purchases` row, `created`).
2. User pays in Coinflow's iframe; Coinflow charges the card and **settles USDC into the treasury**.
3. Webhook (or polling Coinflow on read) moves the purchase to `paid`.
4. Server verifies with Coinflow **and** on chain that exactly this purchase's USDC arrived
   (same hash, exact amount, 2 confirmations).
5. Treasury forwards the USDC to the user's Privy wallet. A conditional `UPDATE` guarantees a
   single forward. → `deposited`.

### Cash-out to COP (Send → Bank account → Colombia) — [ADR 0006](docs/adr/0006-mural-simulated-until-sandbox-access.md)
1. Validate the Bre-B key (holder name), quote, check balance, **create the payout first**. The
   client's idempotency key (unique per user) returns the same cash-out if the request is repeated.
2. User signs an EIP-3009 authorization to the provider's deposit address; treasury broadcasts it.
   The app says *no funds were moved* only on certainty (see *Sending transactions safely*).
3. When the provider balance went up by the amount (vs. `providerBalanceBefore`), execute the
   payout. States advance every time the cash-out is queried, under a per-cash-out lock.

### Withdraw → Mexico — [spec](specs/003-cash-out-mexico-transak/spec.md), [ADR 0010](docs/adr/0010-transak-for-withdrawals-to-mexico.md), [ADR 0011](docs/adr/0011-testnet-bridge-to-transak-test-token.md)
1. Validate the amount (min 20, balance, 200 per 24 h), one withdrawal at a time (unique index),
   the treasury's POL (and TRNSK on testnet), reserve → `created`. Create Transak's single-use
   widget session with the amount locked and the user's details (passed through, never stored).
2. The user completes Transak's iframe (email code, KYC, card). The iframe tells the browser the
   order id; the server reads the order from Transak and checks SELL, amount, USDC, Polygon, MXN,
   `partnerOrderId` and status → `awaiting_signature` with the EIP-3009 authorization (to Transak's
   deposit address; testnet: to the treasury).
3. The user signs; the order is re-read; hash stored, treasury broadcasts → `sending`.
4. Reconciled on read: deposit confirmed → (testnet: treasury sends TRNSK once, hash stored first,
   order re-read) → `processing` → Transak status → `completed` / `on_hold` / `failed` / `refunded`.

### USDC transfer (Send → USDC) — [spec](specs/002-send-usdc/spec.md), [ADR 0004](docs/adr/0004-usdc-transfers-only-to-registered-users-by-email.md)
1. Look up the recipient by email in Privy (server). Reject self, admin, unregistered, `0x…`.
2. Check minimum, balance and the 24 h maximum, and reserve the transfer in one transaction
   (per-user lock, idempotency key) → `created`, with the authorization to sign.
3. User signs; server re-checks balance (minus the sender's pending transfers), stores the hash,
   treasury broadcasts → `pending`.
4. Reconciled on read: `confirmed`, or `failed` only on certainty.

### Virtual card (testnet) — [spec](specs/004-virtual-card-immersve/spec.md), [ADR 0012](docs/adr/0012-immersve-card-via-wallet-login-public-sandbox.md), [ADR 0013](docs/adr/0013-testnet-card-mirrors-wallet-balance.md)
1. **Login:** the server starts Immersve's SIWE login with the user's Privy wallet; the browser signs
   the message (no gas); the server checks the signature recovers to that wallet and stores the
   Immersve tokens **encrypted** (`card_accounts`). Access tokens (~20 min) are renewed with the
   single-use refresh token under a per-user lock.
2. **KYC:** Immersve's own screen (link valid 5 min, fresh on every read, QR in the UI). Email and
   expected spend are sent by the server; the phone is typed by the user when creating the card.
3. **Card:** one per user (lock `card:<user>`, an existing card at Immersve is adopted). PIN, freeze
   and nickname. Card details: the server returns a one-time link and **the browser** reads the
   number/CVV from Immersve, so our server never sees them.
4. **Mirror (testnet only, `CARD_MIRROR_ENABLED`):** on every card read the card balance at Immersve
   (simulated funding) is set to the wallet's USDC minus payments approved but not collected, plus
   refunds on their way.
5. **Test payment:** the user signs an EIP-3009 authorization to the treasury → Immersve's simulator
   authorizes it (the server reads the full card in memory for this sandbox-only call) → only if
   approved, the treasury broadcasts (hash stored first) → `collected` against the chain. Declined =
   nothing broadcast. Refund: Immersve credits the card, the treasury sends the USDC back once.

## State and consistency
- **Reconciliation on read, no cron:** pending operations are checked against the chain or the
  provider whenever someone queries them (activity, status, admin). Railway has no cron in the
  same service.
- **Idempotency:** client-generated keys for transfers; purchase id for Coinflow links; payout
  idempotency keys for Mural; `(payment, event)` dedupe for webhooks; unique `tx_hash` per transfer.
- **Locks, not memory:** limits, the treasury nonce queue and each operation's progress use
  Postgres advisory locks ([ADR 0005](docs/adr/0005-postgres-advisory-locks-instead-of-memory.md)),
  so several instances can run.
- **Request limits:** counted per user in Postgres (`rate_limits`). Every request counts (600 per minute), and
  the routes that reveal something about another person have a lower limit (30 every 10 minutes). Over it, the
  API answers `429` with `Retry-After`.
- **Migrations:** plain SQL in `db/migrations/`, applied on startup (`scripts/migrate.mjs`).

## Code map
```
src/app/            pages and API routes (api/faucet, admin, activity, purchases, webhooks,
                    withdrawals, transfers, send)
src/components/     wallet-app (shell and sign-in gate), sign-in, admin-app
  home/ card/       what each tab shows
  flows/            one file per money flow: add-money, send, send-usdc, send-colombia, withdraw-mexico
  ui/               shared pieces (buttons, inputs, waiting and success screens)
src/lib/            client helpers: api (authenticated fetch), rpc (Amoy fallback), usdc
src/server/         server only
  auth.ts           Privy token verification, user lookup, admin role
  config.ts         environment variables and limits
  rate-limit.ts     requests per user
  db.ts             pool, transactions, advisory locks, faucet
  treasury.ts       balances, serialized sends, EIP-3009 relay, tx status
  activity.ts       "Last transactions" for each viewer
  eip3009.ts        builds and checks the authorizations users sign
  amounts.ts        cents and on-chain units, without floating point
  purchases/        Add money flow (Coinflow)
  co-withdrawals/   Send → Colombia flow (Mural); its API is /api/withdrawals and its table withdrawals
  offramp/          what a payout provider must offer, in app terms (types, errors, which one is active)
  transfers/        USDC transfers between users
  cards/            virtual card: login/session, onboarding, mirror and test payments (Immersve)
  mx-withdrawals/   Withdraw → Mexico flow (Transak)
  providers/        one adapter per external provider (coinflow, immersve, mural with its simulator,
                    transak): the only place that knows each provider's names and formats
db/migrations/      schema
tests/              Vitest (fake providers and chain; tests/live/ only with LIVE=1)
specs/              one folder per feature: spec, tasks, build decisions, prototype
```

Specs are kept as they were approved, so some mention files by the path they had at the time.
