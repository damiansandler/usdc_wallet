# USDC Wallet · Polygon Amoy

A USDC wallet prototype on **Polygon Amoy (testnet)**. Each user signs up with their email, gets their own wallet, and can request test USDC from a **treasury** managed by the admin account.

> Everything runs on **testnet**: the USDC and POL have no real value.

---

## Definitions

| Term | What it is |
|---|---|
| **User** | Anyone who signs up with their email. Privy automatically creates an embedded wallet for them on Polygon Amoy. |
| **Admin** | A user whose email is in `ADMIN_EMAILS`. Has access to `/admin`. |
| **Treasury** | The wallet the faucet USDC comes from. **It is the same Privy wallet as the admin account** (`damian@sandler.com.uy` → `0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`). It is topped up manually. |
| **Internal faucet** | The *Request* button that sends test USDC from the treasury to a user's wallet. |
| **Drip** | Each individual faucet send. |
| **USDC** | Circle's USDC on Amoy: `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582` (6 decimals). |
| **POL** | Polygon's native currency. The treasury needs it to pay the gas of each send. |

### The admin account is the treasury
- The wallet the admin sees on their main screen **is** the treasury. There is a single wallet, so the balance is the same in the user view and in `/admin`.
- The server signs sends with that wallet's private key, stored in `TREASURY_PRIVATE_KEY`. The key was obtained with **Export admin wallet key** in `/admin`, which opens a secure Privy window.
- `/admin` confirms this relationship: it shows *"The treasury is your admin wallet"* when the configured key matches the logged-in admin's wallet.

---

## User view (`/`)

**Login**
- Sign-up and login by **email with an OTP code** (Privy). It is the only enabled method.
- On first login, Privy creates the user's embedded wallet on Polygon Amoy. If the code sign-in doesn't create it, the app creates it itself (with *Try again* / *Sign out* if that fails).

**Wallet screen**
- **Header**: *Wallet* title and an avatar with initials. The avatar opens a menu with the email, the network and **Sign Out**.
- **Wallet Address**: shortened address, with the *Polygon Amoy* badge and the **Copy** button.
- **Balance**: USDC balance read directly from the chain.
  - **Send** opens a screen to choose **Cash** (pesos via Bre-B, see [Cash-out to COP](#cash-out-to-cop-user-view)) or **USDC** (to another user by email, see [Send USDC](#send-usdc-to-another-user-user-view)). Disabled for the admin account.
  - **Receive** copies the address to the clipboard.
  - **Sync Live Balance** reads the balance again.
- **Test Faucet** (only for users who are **not** admin):
  - **Request** sends a USDC drip from the treasury.
  - Shows how much the user has left in the last 24 h, for example *0.97 of 1 USDC left today*.
  - Shows progress with a spinner and bar: *Sending transaction…* → *Confirming on Polygon… Ns* (with a link to the transaction) → *Received 0.01 USDC*.
  - If confirmation takes more than 2 minutes, it says it will arrive and leaves the Polygonscan link. It never shows it as failed because of a delay.
  - Once confirmed, it updates the balance.
  - If the limit was reached, the button is disabled and says when it will be available again.
- **View on Polygonscan**: opens the wallet on `amoy.polygonscan.com`.
- **Last transactions**: the last 3 movements, with type, description, status, amount, age and a link to the transaction. It refreshes on its own only while something is in progress.
  - **Deposit** (+): USDC comes into the wallet. For a user: what was received from the faucet, card purchases and transfers from another user (*Received from …*).
  - **Transfer** (−): USDC leaves the wallet. For a user: each cash-out to COP (*Sent (sandbox)*, *Processing*, *Failed*…) and each USDC transfer to another user (*Sent to …*).
  - For the admin account (treasury) it is the other way around: what the faucet sends is a Transfer, and what comes in from cash-outs is a Deposit.
  - It only shows movements made by the app. It doesn't include external transfers, such as Circle's faucet.

**If the user is an admin**
- Next to *Wallet* an **Admin** label appears, linking to `/admin`. The avatar menu includes *Admin · Treasury*.
- The **Test Faucet** card isn't shown and **Send** is disabled. The treasury doesn't fund itself or cash out; the API also rejects it (`403`).

---

## Add funds: buying with a card (user view)

The user taps **Add funds** (to the left of Send), pays with a card on **Coinflow**'s secure screen and receives USDC in their wallet. All in sandbox: test cards (for example `4242 4242 4242 4242`) and testnet USDC. Full detail in [docs/specs/add-funds.md](docs/specs/add-funds.md).

**Steps**: amount (10, 25, 50 or other, minimum 5) → summary (*You get · Fees · You pay*, with a fee breakdown) → Coinflow payment screen inside the app → status → PDF receipt.

**The treasury is an intermediary.** The Coinflow sandbox account doesn't allow settling into a third party's wallet (`destinationAuthKey is disabled for this merchant`), so Coinflow settles into the treasury and the app forwards to the user:
- It only forwards after verifying in Coinflow and on chain (2 confirmations) that the exact amount of **that** purchase reached the treasury.
- A single forward per purchase: it is reserved with a conditional `UPDATE` in the database, even if the webhook arrives repeatedly or is queried in parallel.
- The treasury pays the forward's gas (POL).

**States**: `created` → `processing` | `in_review` → `paid` → `forwarding` → `deposited`; also `failed`, `delayed` (10 min without deposit), `refunded` and `charged_back`.

**Rules**: users only (admin = `403`); at most 200 USDC per user in 24 h; the user pays the fees; the server decides the destination wallet.

**Coinflow**: adapter in `src/server/onramp/coinflow/` (HTTP wrapper with timeout, retries and logging to `logs/coinflow.jsonl`). Flow in `src/server/purchases/`. Webhook at `/api/webhooks/coinflow` (version 3, `Authorization` header = `COINFLOW_WEBHOOK_KEY`); if it is lost, the purchase is reconciled by querying Coinflow. API contract in [openapi.yaml](openapi.yaml).

---

## Send USDC to another user (user view)

The user taps **Send → USDC** and sends USDC to another person **registered in the app**, by typing their **email**. Wallet addresses and people without an account are not accepted. Full detail in [SPEC.md](SPEC.md).

**Send screen**: search (*Search a contact or enter an email*; if it contains `@` it offers *Send USDC to …*), **Cash** and **USDC** cards, and **Recent** with the latest recipients (USDC and Bre-B). **Cash** shows Colombia (active) and Mexico (*Soon*).

**Steps**: email (*Find* → *USDC Wallet user* / not registered / own email / admin account) → amount (balance, *Max*, minimum and daily allowance) → review (fee 0, gas covered by the app) → Privy's *Confirm transfer* → *Processing…* → success with a receipt, or failure with *"No funds left your wallet"*. If it takes more than 2 minutes, it says it will arrive; it is never marked failed because of a delay.

**How the money moves**: the same as the cash-out deposit (EIP-3009). The server looks up the recipient's Privy wallet by email and builds the authorization (from the sender's wallet, to the recipient's, exact amount, 15 minutes). The user signs and the **treasury broadcasts it, paying the gas**. The USDC goes directly from wallet to wallet.

**Rules**:
- Minimum **1 USDC** and maximum **500 USDC per user in 24 h** (`TRANSFER_MIN_USDC`, `TRANSFER_MAX_USDC_PER_DAY`; `/admin` shows them). The check and the reservation run in one transaction with a per-user lock.
- The admin account doesn't send (`403`) or receive. You can't send to yourself.
- A double tap or a retry returns the same transfer (idempotency key). The hash is stored before broadcasting.
- A transfer that doesn't show up on chain is marked failed only once its authorization has expired and the contract confirms it wasn't used (`authorizationState`): so a double payment is never possible.
- The recipient only sees it inside the app (*Received from …*); there are no email notifications.

**States**: `created` (awaiting signature) → `pending` (broadcast) → `confirmed` | `failed`.

Code in `src/server/transfers/` and `src/components/send*.tsx`. Contract in [openapi.yaml](openapi.yaml).

---

## Cash-out to COP (user view)

The user taps **Send → Cash → Colombia**, converts USDC into Colombian pesos and sends them to a **Bre-B** key. Today it works with the **Mural simulator**: no real pesos are delivered.

**Steps on screen** (full screen, with the main action always at the bottom)
1. **Amount and recipient**:
   - Large USDC amount, with a *Max* button.
   - Bre-B key. When verified, it shows the **holder** as the recipient.
   - **It doesn't ask for recipient details** (no name or address): with Bre-B the key identifies who gets paid.
   - **Continue** button.
2. **Review**: estimated COP, fees, rate and a note that the final rate is set on execution. The app covers the gas. **Confirm & send** button.
3. **Confirmation**: Privy shows *Confirm transfer* with the amount and the recipient, and the *Confirm & send* button. Underneath, the user signs a **transfer authorization**, with no gas or POL.
4. **In progress**: only the status at the top (animated ring, COP amount, recipient and a bar with the current step) and the **timeline**: *Payout created* → *USDC sent* → *Deposit confirmed on Polygon* → *Converted to COP* → *Sent via Bre-B*.
5. **Success**: animated green check, the **receipt** (amount, what the recipient gets, rate, fees, gas, key, transaction with *Copy* and date) and **Download receipt**, which downloads a **PDF receipt**.
6. **Failure**: red icon, reason (and *"No funds left your wallet"* when applicable) and the timeline marking the step where it stopped.

While the server works (quoting, preparing or sending the transfer), a full-screen **Processing…** screen is shown with the step detail. It doesn't appear while Privy's confirmation window is open.

**How the money moves**
- Circle's USDC implements **EIP-3009** (`transferWithAuthorization`). The server builds the authorization (from the user's wallet, to the provider's deposit address, for the exact amount, valid 15 minutes and with a unique nonce).
- The user signs it. The server verifies the signature and the **treasury broadcasts it, paying the gas**. The contract verifies the signature again, so nobody can change the destination or the amount, and the same signature can't be used twice.
- In the simulator, the deposit address is the **treasury**: the test USDC goes back to it. When the deposit is confirmed on chain, it is credited to the simulated account.

**Cash-out states**

`quoted` → `payout_created` → `awaiting_deposit` → `deposit_confirmed` → `executed_pending` → `completed` | `failed`

- **The payout is created before the deposit.** If the provider rejects it (terms, documentation, minimum amount or recipient details), the user hasn't moved funds yet.
- The deposit is tracked by hash, like the faucet. It counts as credited when the provider's balance **went up** by at least the amount compared to before the send (not "balance ≥ amount", because the sandbox gives away 100 USDC).
- The payout runs in flexible mode: it executes even if the rate changed.
- With `PENDING_IS_SUCCESS=true` (default, testnet only), a `pending` fiat payment is shown as **Sent (sandbox)**.
- `on_hold` and *refund in progress* stay in `executed_pending` with a notice. `refunded`, `failed` and `canceled` move to `failed` with the reason.
- If something fails **after** the deposit, the reason says the deposit was received and needs a manual refund.
- States advance every time the cash-out is queried. Simultaneous queries don't execute the payout twice.

**Recipient details**: Mural's API requires first name, last name and `physicalAddress` for every individual recipient, also on Bre-B. Since the app doesn't ask for them:
- **First and last name** come from the **registered holder** returned by the Bre-B key validation (`recipientFromHolder` in `withdrawals/flow.ts`). The first word is the first name and the rest the last name. They are never taken from the client.
- **Address**: the adapter sends a generic one in Colombia (`DEFAULT_RECIPIENT_ADDRESS` in `mural/mapping.ts`).
- Still to confirm with Mural whether it accepts both.

**Validations before moving funds**: positive amount with at most 2 decimals, existing key, quote available, provider minimum amount and enough on-chain balance.

---

## Admin treasury view (`/admin`)

Accessible only to emails in `ADMIN_EMAILS`. Any other user sees *"Your account is not in ADMIN_EMAILS"*, and the API responds `403`.

- **Treasury status**: whether the configured key matches the admin's wallet. If it doesn't, it shows the steps and the **Export admin wallet key** button.
- **Treasury wallet**:
  - Full address, with **Copy** and a Polygonscan link.
  - **USDC** balance, with an estimate of how many sends it covers.
  - **POL** balance, with a *Low gas* warning below 0.05 POL.
  - Top-up buttons: [Circle faucet](https://faucet.circle.com) for USDC and [Polygon faucet](https://faucet.polygon.technology) for POL (the latter asks for a GitHub login).
  - **Refresh** to read the data again.
- **Faucet**: current settings (amount per send, maximum per user every 24 h and minimum seconds between requests) and a **Pause / Resume faucet** button.
- **USDC transfers**: current limits for transfers between users (minimum and maximum every 24 h), read-only. They are changed with environment variables.
- **Activity**: USDC sent in the last 24 h and in total, number of transfers and of users.
- **Recent transfers**: the last 50, with date, email and wallet, amount, status and a link to the transaction. The states are:
  - `pending`: broadcast, awaiting confirmation.
  - `confirmed`: confirmed on chain.
  - `failed`: rejected, reverted or not seen on chain within 10 minutes.

---

## Faucet rules

| Rule | Current value | Variable |
|---|---|---|
| Amount per send | 0.01 USDC | `FAUCET_DRIP_USDC` |
| Maximum per user | 1 USDC in the **last 24 h** (rolling window) | `FAUCET_MAX_USDC_PER_DAY` |
| Minimum time between requests | 10 s | `FAUCET_MIN_SECONDS_BETWEEN` |

- Admins can't use the faucet: the API responds `403`.
- If the faucet is paused, it responds `503`.
- If the treasury doesn't have enough USDC or has no POL, it responds `503` (*The faucet is out of funds*).
- `pending` sends count toward the limit; `failed` ones don't.
- **Every send is tracked by its hash.** The server signs the transaction, computes the hash and stores it **before** broadcasting. If the RPC is slow or drops, the send stays `pending` (not `failed`) and is checked against the chain every time `/api/faucet` or `/api/admin` is queried.
- It is only marked `failed` if the chain rejected it with certainty, if it reverted, or if it didn't show up within 10 minutes.
- Treasury sends go out one at a time, so each uses the next nonce.
- The connection to Amoy uses several public RPCs with *fallback* (publicnode, drpc, tenderly). If `NEXT_PUBLIC_AMOY_RPC_URL` is set, it goes first.
- The limit is checked and the send reserved in the same database transaction. That way, two simultaneous requests can't exceed the maximum.

---

## Security

- **Every API call validates the Privy access token** on the server.
- The destination of each send is the wallet **Privy has registered** for the user, never an address sent by the browser.
- The admin role is decided on the server by comparing the user's email with `ADMIN_EMAILS`. Hiding buttons in the UI is not the protection.
- The treasury key and the Privy App Secret only exist on the server (`.env.local`). Variables with the `NEXT_PUBLIC_` prefix reach the browser; that's why **no secret has that prefix**.
- `.env.local` and `data/` are in `.gitignore`.

---

## Architecture

**Stack**: Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · Privy (`@privy-io/react-auth` on the client, `@privy-io/node` on the server) · viem · **Postgres** (`pg`, custom SQL migrations) · Vitest.

```
src/
├── app/
│   ├── page.tsx              User view (renders WalletApp)
│   ├── admin/page.tsx        Admin view (renders AdminApp)
│   ├── providers.tsx         PrivyProvider: email login, embedded wallet, Polygon Amoy
│   ├── layout.tsx            Fonts (Geist, JetBrains Mono) and base layout
│   └── api/
│       ├── faucet/route.ts   GET faucet status · POST request a drip
│       └── admin/route.ts    GET treasury data · PATCH pause/resume
├── components/
│   ├── wallet-app.tsx        User UI (login, wallet, faucet)
│   ├── send.tsx              Send screen: choose Cash or USDC, search and recents
│   ├── send-usdc.tsx         USDC transfer to another user by email (email, amount, review, status)
│   ├── sheet.tsx             Shared frame for the full-screen flows
│   ├── cash-out.tsx          Cash-out to COP UI (Send → Cash → Colombia: form, review, progress)
│   └── admin-app.tsx         Admin UI (treasury, faucet, history)
├── lib/
│   ├── usdc.ts               USDC balance reads and transaction waits (client)
│   ├── rpc.ts                Transport with fallback between public Amoy RPCs
│   └── api.ts                fetch authenticated with the Privy token
└── server/                   Server only (`server-only`)
    ├── auth.ts               Verifies the token, gets email and wallet, admin role
    ├── config.ts             Environment variables and faucet rules
    ├── db.ts                 Postgres: pool, transactions, cross-instance locks, faucet and pause
    ├── treasury.ts           Treasury balances and USDC sends (sign, hash, broadcast)
    ├── reconcile.ts          Checks `pending` sends on chain and updates their state
    ├── activity.ts           Builds "Last transactions" from the faucet, purchases, cash-outs and transfers
    ├── transfers/            USDC transfers between users: email lookup, limits, EIP-3009, reconciliation
    ├── offramp/              Mural Pay adapter (see the Offramp section)
    ├── withdrawals/          Cash-outs to COP: states, EIP-3009 deposit, orchestration, table and PDF receipt (receipt.ts)
    └── http.ts               Error responses
scripts/create-treasury.mjs   Generates a new treasury wallet (unused: the treasury is the admin wallet)
design/stitch/                Original design exported from Stitch (HTML, screenshot and design system)
db/migrations/                SQL schema (applied in order by scripts/migrate.mjs)
scripts/migrate.mjs           Applies pending migrations (runs on its own on `npm run dev` and `npm start`)
```

### API

Every route requires the `Authorization: Bearer <Privy access token>` header.

| Method | Route | Who | What it does |
|---|---|---|---|
| `GET` | `/api/faucet` | User | Status: `isAdmin`, `paused`, amount, maximum, used and remaining in 24 h, next available time |
| `POST` | `/api/faucet` | Non-admin user | Sends a drip. Returns `txHash`, `amount` and `state` (`broadcast` or `unknown`; in both cases wait for confirmation by hash), or an error (`403`, `409`, `429`, `502`, `503`) |
| `GET` | `/api/admin` | Admin | Treasury (address, balances, whether it matches the admin wallet), settings, stats, transfer limits and the last 50 sends |
| `PATCH` | `/api/admin` | Admin | Body `{ "paused": boolean }` |
| `GET` | `/api/activity?limit=3` | User | Latest movements (Deposit / Transfer) from the wallet's point of view |
| `POST` | `/api/withdrawals/validate-key` | Non-admin user | Body `{ keyValue }`. Returns whether it exists and the holder |
| `POST` | `/api/withdrawals/quote` | Non-admin user | Body `{ amountUsdc }`. Estimated Bre-B quote |
| `POST` | `/api/withdrawals` | Non-admin user | Body `{ amountUsdc, keyValue }`. Starts a cash-out: validates, quotes and creates the payout. Returns the cash-out and the authorization to sign (`typedData`) |
| `GET` | `/api/withdrawals` | Non-admin user | The user's last 20 cash-outs (active ones are updated) |
| `GET` | `/api/withdrawals/[id]` | Cash-out owner | Cash-out status (updated against the chain and the provider) |
| `GET` | `/api/withdrawals/[id]/receipt` | Cash-out owner | PDF receipt. Only for completed cash-outs (`409` otherwise) |
| `POST` | `/api/withdrawals/[id]/deposit` | Cash-out owner | Body `{ signature }`. Verifies the signature and sends the deposit |
| `GET` | `/api/send/recents` | Non-admin user | Latest recipients (USDC and Bre-B), without repeats |
| `POST` | `/api/transfers/lookup` | Non-admin user | Body `{ email }`. Whether it is a registered user (`found`, `not_found`, `self`, `cannot_receive`). Doesn't return their wallet |
| `GET` | `/api/transfers/limits` | Non-admin user | Minimum, 24 h maximum, used and remaining |
| `POST` | `/api/transfers` | Non-admin user | Body `{ email, amountUsdc, idempotencyKey }`. Starts a transfer and returns the authorization to sign |
| `GET` | `/api/transfers/[id]` | Sender | Transfer status (updated against the chain) |
| `POST` | `/api/transfers/[id]/submit` | Sender | Body `{ signature }`. Verifies the signature and the treasury broadcasts the transfer |

Card purchase routes (`/api/purchases/*`) and the Coinflow webhook are documented in [openapi.yaml](openapi.yaml).

---

## Configuration (`.env.local`)

See [`.env.example`](.env.example).

| Variable | Public | Description |
|---|---|---|
| `NEXT_PUBLIC_PRIVY_APP_ID` | Yes | Privy App ID |
| `NEXT_PUBLIC_AMOY_RPC_URL` | Yes | Optional. Amoy RPC; if empty the public one is used |
| `PRIVY_APP_SECRET` | **No** | Privy App Secret, to verify tokens and look up users |
| `ADMIN_EMAILS` | No | Admin emails, comma-separated |
| `TREASURY_PRIVATE_KEY` | **No** | Key of the admin/treasury wallet. Accepts the format with or without `0x` |
| `FAUCET_DRIP_USDC` | No | Amount per send (default `0.01`) |
| `FAUCET_MAX_USDC_PER_DAY` | No | Maximum per user every 24 h (default `1`) |
| `FAUCET_MIN_SECONDS_BETWEEN` | No | Minimum seconds between requests (default `10`) |
| `TRANSFER_MIN_USDC` | No | USDC transfers between users: minimum per transfer, up to 2 decimals (default `1`) |
| `TRANSFER_MAX_USDC_PER_DAY` | No | USDC transfers between users: maximum per user in the last 24 h (default `500`) |
| `OFFRAMP_PROVIDER` | No | `simulated` (default). `mural` is not implemented yet |
| `PENDING_IS_SUCCESS` | No | Testnet only. Shows the `pending` fiat payment as *Sent (sandbox)* (default `true`) |
| `SIM_DEPOSIT_ADDRESS` | No | Simulated deposit address. Empty = the treasury |
| `SIM_*`, `MURAL_BLOCKCHAIN` | No | Simulator settings (see `.env.example`) |
| `COINFLOW_ENV` | No | `sandbox` (default) or `production` |
| `COINFLOW_MERCHANT_ID` | No | Coinflow merchant ID |
| `COINFLOW_API_KEY` | **No** | Coinflow API key |
| `COINFLOW_WEBHOOK_KEY` | **No** | Coinflow webhook validation key |

In Privy (dashboard.privy.io): the **Email** login method is enabled.

---

## Running it

Requires **Node 20 or later** (the project is used with Node 26) and **Postgres**.

```bash
brew install postgresql@17 && brew services start postgresql@17   # local Postgres (once)
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_dev            # development database
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_test           # test database
npm install
cp .env.example .env.local   # fill in; DATABASE_URL=postgres://localhost:5432/offramp_dev
npm run dev                  # applies migrations and starts http://localhost:3000
```

Other commands: `npm run build`, `npm run lint`, `npm test` and `npm run db:migrate`.

### Database
- **Postgres** in every environment: local in development and tests, managed (Railway) when published. Only `DATABASE_URL` changes.
- **Migrations**: SQL files in `db/migrations/`, applied in order and only once each (`schema_migrations` table). `npm run dev` and `npm start` apply them before starting. To change the schema, add a new file (`00N_...sql`); never edit one that was already applied.
- **Tables**: `drips` (faucet), `settings` (pause), `withdrawals` (cash-outs; the detail in JSONB), `purchases` and `coinflow_webhook_events` (Add funds), `transfers` (USDC transfers between users) and `sim_mural_kv` (simulator).
- **Several instances**: what used to live in memory now uses **Postgres advisory locks**, so it works with more than one instance. That includes the per-user faucet limit, the treasury send queue (nonce), each cash-out's progress and each user's transfer limit.
- **Tests**: use a separate database (`offramp_test`, or `TEST_DATABASE_URL`) that is migrated and emptied before each run. They never touch the development one.

### Topping up the treasury
1. Go to `/admin` with the admin account and copy the treasury address.
2. Request **USDC** at [faucet.circle.com](https://faucet.circle.com) (Polygon Amoy network; 20 USDC every 2 h per address).
3. Request **POL** at [faucet.polygon.technology](https://faucet.polygon.technology) (Amoy network).

---

## Offramp USDC → COP (simulated Mural Pay adapter)

Server layer to sell USDC and pay in Colombian pesos via **Bre-B** (key) or **ACH** (bank account) using Mural Pay. While there is no access to the Mural sandbox, it works with a **simulator**. The cash-out screen uses this layer, for now only with Bre-B.

### How it's built
```
src/server/offramp/
├── types.ts           App types (OffRampProvider, Quote, PayoutRequest, own states)
├── errors.ts          App errors (QuoteExpiredError, AgreementRequiredError, …)
├── amounts.ts         Amounts without floats: cents (2 dec.) and on-chain units (6 dec.)
├── factory.ts         Picks the provider according to OFFRAMP_PROVIDER
├── index.ts           getOffRampProvider() to use from the app
└── mural/             The ONLY place that knows Mural names and formats
    ├── wire.ts        Mural API formats (per its public OpenAPI)
    ├── api.ts         Interface of the endpoints used + error names
    ├── mapping.ts     Mural ↔ app types translation
    ├── provider.ts    MuralOffRampProvider (works the same for the simulator and real HTTP)
    └── simulated/     SimulatedMuralApi: mimics the Mural sandbox
```

`OffRampProvider` offers: `validateRecipientKey` (Bre-B, returns the holder), `listBanks` (ACH), `getQuote`, `getAccount`, `createPayout`, `executePayout` and `getPayout`. The simulator adds `simulateDeposit`.

### Simulator behavior
It replicates the Mural sandbox and doesn't "improve" its behavior:
- The account starts with **100 USDC**.
- `createPayout` leaves the request *awaiting execution* and the fiat payment *created*.
- `executePayout` deducts the amount and moves the request to *pending*. After `SIM_PENDING_DELAY_MS`, the request becomes *executed* and the fiat payment **pending forever**, because the real sandbox doesn't deliver funds.
- States advance by computing them from timestamps when queried, without timers.
- **Idempotency**: the same key with the same request returns the same payout; with a different request, it errors.
- The app's transfer id is stored in the `memo`.
- State is stored in Postgres (`sim_mural_kv` table). In tests it is kept in memory.

**Bre-B keys to force outcomes**

| Key | Outcome |
|---|---|
| `@sim-invalid` | The key is not valid |
| `@sim-fail` | The fiat payment ends `failed` |
| `@sim-refund` | Goes to refund in progress, then refunded, and the USDC returns to the account |
| `@sim-hold` | The fiat payment is held (`on_hold`) |
| `@sim-complete` | The fiat payment completes. **It's not real**: only useful for testing screens |

**Scenarios with `SIM_SCENARIO`**

| Value | Outcome |
|---|---|
| `quote_error` | The quote returns an error (*temporarily unavailable*) |
| `quote_expired` | Executing in strict mode throws `QuoteExpiredError`; in flexible mode it executes with the new rate |
| `tos_required` | Creating the payout throws `AgreementRequiredError` |
| `supporting_details` | Creating the payout requires a purpose and a document; resent with them, it works |

Invented values (rate, fees, minimum, quote expiry and the names of some errors) are marked `// UNVERIFIED` in the code and are configured with the `SIM_*` variables (see `.env.example`).

### Tests
```bash
npm test
```
- `tests/amounts.test.ts`: amount conversions.
- `tests/offramp.contract.test.ts`: the contract **any** provider must meet. It runs against the simulator and is meant to run against real Mural with `OFFRAMP_PROVIDER=mural`.
- `tests/simulated.scenarios.test.ts`: simulator scenarios and keys.
- `tests/mural.mapping.test.ts`: the shape of the request sent to Mural, and that no Mural name appears outside `src/server/offramp/mural/`.
- `tests/withdrawals.flow.test.ts`: the full cash-out flow with the simulator, an in-memory database and a fake chain, with real EIP-3009 signatures.
- `tests/withdrawals.status.test.ts`: translation of payout states into cash-out states.
- `tests/purchases.flow.test.ts` and `tests/purchases.http.test.ts`: card purchases with a fake Coinflow and chain.
- `tests/transfers.flow.test.ts`, `tests/transfers.http.test.ts`, `tests/transfers.config.test.ts` and `tests/admin.transfers.test.ts`: USDC transfers between users (lookup, limits, idempotency, real EIP-3009 signatures, reconciliation, activity and routes).
- `tests/receipt.test.ts`: the PDF receipt is valid, has one page and keeps accents and ñ. With `RECEIPT_OUT=/path/file.pdf` it saves a sample.
- `tests/live/eip3009.live.test.ts`: **live against Amoy**, only with `LIVE=1 npx vitest run tests/live`. Funds a throwaway wallet with 0.01 USDC, deposits with a signed authorization and checks that reusing it fails. Spends treasury gas.

---

## Current limitations

- *Last transactions* only shows movements made by the app: the public Amoy RPC doesn't allow querying transfer events.
- The treasury key lives in `.env.local`. It is acceptable only because this is testnet.
- Cash-out to COP only works with the simulator: `OFFRAMP_PROVIDER=mural` is not implemented yet and no real pesos are delivered.
- The cash-out screen only offers Bre-B. ACH is in the adapter but not in the UI.
- If a cash-out fails after the deposit, refunding the user is manual.
- `/admin` doesn't show cash-outs or USDC transfers between users; transfer limits are shown there but not edited.
- Sending USDC only works between registered users (by email): there are no sends to external addresses and no invitations.

## Open questions for Mural

To be answered once there is sandbox access. Everything invented is marked `// UNVERIFIED` in the code.

- Does it require the recipient's first name, last name and address on Bre-B payouts? Does it accept the name split from the holder and the generic address?
- Does it detect real USDC deposits sent on Amoy to the Account's address, or do only simulated funds work?
- The `blockchain` value for Amoy (the enum only has `POLYGON`).
- Minimum amount, real fees and whether the quote expires.
- Names and shape of the errors for insufficient funds, minimum amount, supporting documentation and idempotency.
- When the request moves from `PENDING` to `EXECUTED`.
