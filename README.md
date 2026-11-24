# USDC Wallet · Polygon Amoy

A USDC wallet prototype on **Polygon Amoy (testnet)**. Users sign up with their email, get
their own wallet, top it up with a card, send USDC to other users by email, and cash out to
Colombian pesos via Bre-B.

> Everything runs on **testnet** with sandbox providers: the USDC and POL have no real value
> and no real pesos are delivered. This is a disposable prototype to learn the Colombian
> payments flow, not a production system.

**Live:** https://usdcwallet-testnet.up.railway.app

## Features

| Feature | What it does | Spec |
|---|---|---|
| **Sign-in** | Email + one-time code (Privy). A wallet is created on first sign-in. | — |
| **Add funds** | Buy USDC with a card in Coinflow's hosted checkout; the USDC lands in your wallet. | [001](specs/001-add-funds/spec.md) |
| **Send → USDC** | Send USDC to another registered user by typing their email. No fee. | [002](specs/002-send-usdc/spec.md) |
| **Send → Bank account** | Convert USDC to Colombian pesos and pay a Bre-B key (Mural, simulated). Mexico: soon. | [002](specs/002-send-usdc/spec.md) |
| **Virtual card** | A test Mastercard from Immersve's public sandbox that spends the USDC balance (testnet mirror): ID check, PIN, freeze, card details with Copy, test payments and refunds. | [004](specs/004-virtual-card-immersve/spec.md) |
| **Withdraw → Mexico** | Sell your own USDC for Mexican pesos to your own debit card, through Transak's iframe (staging). Testnet bridge to Transak's test token. | [003](specs/003-cash-out-mexico-transak/spec.md) |
| **Activity** | *Last transactions* and `/transactions`: deposits and transfers made by the app. | — |
| **Test faucet** | 0.01 USDC per request, up to 1 USDC per user every 24 h. | — |
| **Admin `/admin`** | Treasury balances (USDC, POL), faucet settings and pause, transfer limits, recent faucet sends. | — |

## Key concepts

- **The treasury is the admin's wallet.** One Privy wallet (the account in `ADMIN_EMAILS`)
  holds the faucet's USDC, receives Coinflow settlements and forwards them to buyers.
  Its private key lives on the server as `TREASURY_PRIVATE_KEY`.
- **The treasury pays all the gas.** Users never need POL. When a user moves their own USDC
  (a transfer or a cash-out deposit), they sign an EIP-3009 authorization in Privy and the
  treasury broadcasts it, paying the gas. The USDC goes straight from the user's wallet to the
  destination. The treasury needs POL; `/admin` warns below 0.05 POL.
- **Authentication is verified on the server.** The browser sends the Privy access token on
  every call; the server verifies it and reads the user's email and wallet from Privy. The
  admin role comes from `ADMIN_EMAILS`, never from the UI.
- **The server decides every destination and amount.** The browser only signs.
- **Nothing is marked failed because of a delay.** Every transaction's hash is stored before
  broadcasting and its final state is decided against the chain.

How each flow works, step by step: **[ARCHITECTURE.md](ARCHITECTURE.md)**.
Why it was built this way: **[docs/adr/](docs/adr/)**.

## Providers

| Provider | Used for | Status | Docs |
|---|---|---|---|
| **Privy** | Email login, embedded wallets, user lookup by email | Development app | [privy.md](docs/providers/privy.md) |
| **Coinflow** | Card → USDC (onramp), settles into the treasury | Sandbox, tested end to end | [coinflow.md](docs/providers/coinflow.md) |
| **Mural Pay** | USDC → COP via Bre-B (offramp) | **Simulated** (no sandbox access yet) | [mural.md](docs/providers/mural.md) |
| **Immersve** | Virtual card issuing (wallet login, ID check, card, payment simulator) | **Public sandbox** (shared; API keys disabled) | [immersve.md](docs/providers/immersve.md) |
| **Polygon Amoy** | Balances and transactions (Circle USDC) | Public RPCs with fallback | [polygon-rpc.md](docs/providers/polygon-rpc.md) |
| **Railway** | Hosting and Postgres | `main` deploys automatically | [Deploy](#deploy) |

## Quickstart

Requires **Node 20+** and **Postgres**.

```bash
brew install postgresql@17 && brew services start postgresql@17   # local Postgres (once)
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_dev            # development database
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_test           # test database
npm install
cp .env.example .env.local   # fill in; DATABASE_URL=postgres://localhost:5432/offramp_dev
npm run dev -- -p 3010       # applies migrations and starts http://localhost:3010
```

Port 3010 is the one allowed in Privy for local development.

Other commands: `npm test`, `npm run lint`, `npm run build`, `npm run db:migrate`, `npx tsc --noEmit`.

## Configuration (`.env.local`)

See [`.env.example`](.env.example). Variables with the `NEXT_PUBLIC_` prefix reach the browser,
so no secret has that prefix.

| Variable | Secret | Description |
|---|---|---|
| `DATABASE_URL` | — | Postgres connection string |
| `NEXT_PUBLIC_PRIVY_APP_ID` | No | Privy App ID |
| `PRIVY_APP_SECRET` | **Yes** | Privy App Secret: verifies tokens and looks up users |
| `ADMIN_EMAILS` | No | Admin emails, comma-separated |
| `TREASURY_PRIVATE_KEY` | **Yes** | Admin/treasury wallet key (with or without `0x`) |
| `NEXT_PUBLIC_AMOY_RPC_URL` | No | Optional RPC tried before the public ones |
| `FAUCET_DRIP_USDC` · `FAUCET_MAX_USDC_PER_DAY` · `FAUCET_MIN_SECONDS_BETWEEN` | No | Faucet: amount per send (0.01), max per user in 24 h (1), seconds between requests (10) |
| `TRANSFER_MIN_USDC` · `TRANSFER_MAX_USDC_PER_DAY` | No | USDC transfers: minimum (1) and max per user in 24 h (500), up to 2 decimals |
| `COINFLOW_ENV` · `COINFLOW_MERCHANT_ID` | No | `sandbox` (default) or `production`; merchant ID |
| `COINFLOW_API_KEY` · `COINFLOW_WEBHOOK_KEY` | **Yes** | Coinflow API key and webhook validation key |
| `OFFRAMP_PROVIDER` | No | `simulated` (default); `mural` isn't implemented yet |
| `PENDING_IS_SUCCESS` | No | Testnet only: show a `pending` fiat payment as *Sent (sandbox)* (default `true`) |
| `CARD_TOKEN_ENCRYPTION_KEY` | **Yes** | 32 bytes (64 hex chars or base64) to encrypt users' Immersve session tokens. Required for the card |
| `CARD_MIRROR_ENABLED` | No | Testnet only: `true` keeps the card balance equal to the wallet and enables test payments (ADR 0013). Must be off in production |
| `IMMERSVE_API_URL` · `IMMERSVE_CLIENT_APP_ID` · `IMMERSVE_LOGIN_ORIGIN` · `IMMERSVE_LOGIN_NETWORK` · `IMMERSVE_CARD_PROGRAM_ID` · `IMMERSVE_FUNDING_CHANNEL_ID` | No | Immersve; default to the public sandbox. A private sandbox only changes these |
| `SIM_*`, `SIM_DEPOSIT_ADDRESS`, `MURAL_BLOCKCHAIN` | No | Mural simulator settings (see [mural.md](docs/providers/mural.md)) |

## API

Every route requires `Authorization: Bearer <Privy access token>`. Purchase, transfer and
admin-limit endpoints are specified in [openapi.yaml](openapi.yaml); the rest are listed here
until they move there.

| Method | Route | Who | What it does |
|---|---|---|---|
| `GET` / `POST` | `/api/faucet` | User / non-admin | Faucet status / request a drip |
| `GET` / `PATCH` | `/api/admin` | Admin | Treasury, settings, stats, transfer limits / pause or resume the faucet |
| `GET` | `/api/activity?limit=3` | User | Latest movements from the viewer's point of view |
| `POST` | `/api/withdrawals/validate-key` | Non-admin | Validate a Bre-B key, return the holder |
| `POST` | `/api/withdrawals/quote` | Non-admin | Bre-B quote |
| `GET` / `POST` | `/api/withdrawals` | Non-admin | List cash-outs / start one (returns the authorization to sign) |
| `GET` | `/api/withdrawals/[id]` | Owner | Cash-out status (advanced against chain and provider) |
| `POST` | `/api/withdrawals/[id]/deposit` | Owner | Submit the signature; the treasury broadcasts the deposit |
| `GET` | `/api/withdrawals/[id]/receipt` | Owner | PDF receipt (completed only) |
| — | `/api/purchases/*`, `/api/webhooks/coinflow` | — | Add funds — see `openapi.yaml` |
| — | `/api/transfers/*`, `/api/send/recents` | — | Send → USDC — see `openapi.yaml` |
| — | `/api/card/*` | Non-admin | Virtual card — see `openapi.yaml` |

## Tests

```bash
npm test
```

Tests run against a separate database (`offramp_test`), migrated and emptied before each run,
with fake providers and a fake chain (EIP-3009 signatures are real). Highlights:
`purchases.*` (Add funds), `transfers.*` (Send → USDC), `withdrawals.*` (cash-out),
`offramp.contract` / `simulated.scenarios` / `mural.mapping` (Mural adapter), `receipt` (PDF).
`tests/live/` talks to Amoy for real and spends treasury gas: only with
`LIVE=1 npx vitest run tests/live`.

## Deploy

- **Railway**, project with two services: `usdc_wallet` (this app) and `Postgres`
  (`DATABASE_URL=${{Postgres.DATABASE_URL}}`). The other variables are the ones in `.env.example`.
- **Every push to `main` is published automatically** (2–4 minutes). Migrations in
  `db/migrations/` are applied on startup.
- With Claude Code, `/deploy` runs the checks (types, lint, tests, build, secret scan), merges
  the current branch into `main` and waits until the site responds.
- A new public URL must be added to Privy's *Allowed origins* and, for webhooks, to Coinflow.

## Documentation map

| File | For |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the system works: money flows, treasury and gas, auth, consistency |
| [docs/adr/](docs/adr/) | Product and architecture decisions, one per file |
| [docs/business.md](docs/business.md) | Product, actors, business rules, glossary |
| [docs/status.md](docs/status.md) | What's done, accounts and configuration, pending work |
| [docs/providers/](docs/providers/) | One file per external provider |
| [docs/runbooks/](docs/runbooks/) | What to do when something breaks |
| [specs/](specs/) | One folder per feature: spec, build plan, build decisions, prototype |
| [AGENTS.md](AGENTS.md) · [CLAUDE.md](CLAUDE.md) | Instructions for AI coding agents |
| [openapi.yaml](openapi.yaml) | API contract |

## Limitations

- *Last transactions* only shows movements made by the app (public Amoy RPCs reject `eth_getLogs`).
- The treasury key lives in an environment variable: acceptable only on testnet.
- Cash-out works only with the Mural simulator; only Bre-B is in the UI (ACH is in the adapter).
- If a cash-out fails after the deposit, the refund is manual.
- `/admin` doesn't list purchases, cash-outs or USDC transfers; transfer limits are read-only there.
- USDC can only be sent to registered users by email: no external addresses, no invitations.
