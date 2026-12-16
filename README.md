# USDC Wallet

Hold digital dollars, spend them with a card, send them to someone by email, or turn them into
pesos in Colombia or Mexico.

It's for people who send, earn or save in dollars between the US and Latin America. The goal was to
see whether stablecoins could make remittances faster, simpler and cheaper, and be the base for
other financial services, in an app that feels like any other. [More about the product](docs/product.md).

### [Open the live demo →](https://usdcwallet-testnet.up.railway.app/?demo)

The link signs you in to a shared test account: nothing to install, no sign-up.

![Home: balance, virtual card and recent activity](docs/images/home.png)

> **Test networks only.** The app runs on Polygon Amoy and on the providers' test environments, so
> no real money moves. It's a working prototype, not a production system. What is missing for real
> money is written down in [Before production](docs/status.md#before-production-real-money).

## Try it

1. **Add money.** Pick an amount, see the fees and pay. The test card is already saved and asks only
   for the CVV: `123`. (For a new card, use `4242 4242 4242 4242` and any future date.)
2. **Send pesos to Colombia.** Go to Send → Bank account → Colombia and use any Bre-B key, for
   example `@maria.gomez`. You see the rate and the fees before you confirm.
3. **Send USDC to another user.** Go to Send → USDC and type the email of someone with an account. To
   try it on your own, first sign in with your email in a private window. It's free and instant.
4. **Open Activity.** Tap a movement to see its steps, its transaction on the network and its receipt.
5. **Open Card.** Show its details, freeze it or make a test purchase.

Everyone who opens the link shares the same account, so its balance and activity change. Withdraw →
Mexico is off in the demo, because the provider confirms it with a code sent by email.

| Add money | Send to Colombia | Card | Activity |
|:---:|:---:|:---:|:---:|
| <img src="docs/images/add-money.png" width="210" alt="Add money: 25 USDC with a card, with the fees and the total"> | <img src="docs/images/send-to-colombia.png" width="210" alt="Review of a transfer to Colombia: pesos, fees and rate"> | <img src="docs/images/card.png" width="210" alt="The virtual card and its settings"> | <img src="docs/images/activity.png" width="210" alt="Activity grouped by day"> |

## How it was built

I built it with my [Agentic Software Factory](https://github.com/damiansandler/agentic-software-factory),
an open-source way of taking software from idea to production with Claude Code agents.

## Decisions worth reading

| Decision | Why |
|---|---|
| [Send to an email, not to a wallet address](docs/adr/0004-usdc-transfers-only-to-registered-users-by-email.md) | Users send money to a person, not to a 42-character address. It works for people who have never used crypto. |
| [The app pays the network fees](docs/adr/0002-treasury-sponsors-gas-with-eip-3009.md) | Users only deal with dollars. They approve each transfer and never need a second currency to move their money. |
| [A slow payment shows as delayed, not as failed](docs/adr/0009-never-fail-a-send-because-of-a-delay.md) | Networks and banks sometimes take longer than usual. The app says so, keeps checking and shows the final result once it's confirmed. |
| [Build a simulator while access is pending](docs/adr/0006-mural-simulated-until-sandbox-access.md) | The provider for Colombia hadn't given sandbox access yet. A simulator based on its public API made it possible to design and test the whole flow. |
| [The card spends the wallet's balance](docs/adr/0013-testnet-card-mirrors-wallet-balance.md) | One balance to send, withdraw and pay with a card. On the test network the card mirrors the wallet, and the record explains what real payments need. |

## Features

| Feature | What it does | Runs on | Spec |
|---|---|---|---|
| **Sign-in** | Email and one-time code. The wallet is created on the first sign-in. | Privy, development app | — |
| **Add money** | Buy USDC with a card. It lands in your wallet. | Coinflow, sandbox | [001](specs/001-add-funds/spec.md) |
| **Send → USDC** | To another user by email, with no fee. | Polygon Amoy | [002](specs/002-send-usdc/spec.md) |
| **Send → Colombia** | Pesos to a Bre-B key (Colombia's instant payments). | **Simulated** Mural Pay | [002](specs/002-send-usdc/spec.md) |
| **Withdraw → Mexico** | Pesos to your own debit card. | Transak, staging | [003](specs/003-cash-out-mexico-transak/spec.md) |
| **Virtual card** | A Mastercard that spends your balance: PIN, freeze, details, test purchases and refunds. | Immersve, public sandbox | [004](specs/004-virtual-card-immersve/spec.md) |
| **Activity** | Every movement with its state, its steps and a PDF receipt. | — | [006](specs/006-ui-redesign/spec.md) |
| **Admin** | Treasury balances, test faucet and limits. | — | — |

*Borrow* on Home is only a mock-up.

## Where everything is

| File | For |
|---|---|
| [docs/ai-workflow.md](docs/ai-workflow.md) | How AI agents built it: the cycle, a real case and what it missed |
| [docs/product.md](docs/product.md) | The problem, the customer segments, the key decisions and the roadmap |
| [docs/business.md](docs/business.md) | Flows, business rules, limits and glossary |
| [docs/analytics/tracking-plan.md](docs/analytics/tracking-plan.md) | What will be measured: funnels, events and conventions (not built yet) |
| [specs/](specs/README.md) | One folder per feature: spec, plan, build decisions and prototype |
| [docs/adr/](docs/adr/) | Product and architecture decisions, one per file |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the system works: money flows, treasury, sign-in, consistency |
| [docs/providers/](docs/providers/) | One file per external provider |
| [docs/runbooks/](docs/runbooks/) | What to do when something breaks |
| [docs/status.md](docs/status.md) | What's done and what's pending |
| [openapi.yaml](openapi.yaml) | API contract |
| [AGENTS.md](AGENTS.md) · [CLAUDE.md](CLAUDE.md) | The rules the AI agent works under |

And the code:

| Folder | What's in it |
|---|---|
| [src/app/](src/app/) | The pages, and the API in [src/app/api/](src/app/api/) |
| [src/components/](src/components/) | The screens: [home](src/components/home/), [money flows](src/components/flows/), [card](src/components/card/) and shared [ui](src/components/ui/) pieces |
| [src/server/](src/server/) | The money logic, one folder per flow: [purchases](src/server/purchases/) (Add money), [transfers](src/server/transfers/) (USDC), [co-withdrawals](src/server/co-withdrawals/) (Colombia), [mx-withdrawals](src/server/mx-withdrawals/) (Mexico) and [cards](src/server/cards/). Each provider's code is in [providers](src/server/providers/) |
| [tests/](tests/) | Named after what they test: `transfers.*`, `cards.*`, `screens.*` |

## How it works

One Next.js app serves the screens and the API. Balances are read from the blockchain, and Postgres
keeps every operation with its state.

- **The server decides every destination.** The user chooses the amount; the server checks it and fixes
  it in the authorization they sign.
- **The treasury pays the network fees.** Users sign an authorization (EIP-3009) and the app's wallet
  broadcasts it. The USDC goes straight from the user to the destination.
- **Each payment runs once.** Every transaction's hash is stored before it's sent, and its final state
  is decided against the blockchain. If the connection drops, confirming again picks up the same
  payment.
- **Identity is checked on the server.** Each call carries a Privy token; the email, the wallet and
  the admin role never come from the browser.

Each flow, step by step: **[ARCHITECTURE.md](ARCHITECTURE.md)**. One page per provider:
**[docs/providers/](docs/providers/)**.

## Run it locally

You need **Node 22** (22.12 or later) or 24, **Postgres 17** and your own test accounts at the
providers.

```bash
brew install postgresql@17 && brew services start postgresql@17   # local Postgres (once)
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_dev            # development database
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_test           # test database
npm install
cp .env.example .env.local   # fill in; DATABASE_URL=postgres://localhost:5432/offramp_dev
npm run dev -- -p 3010       # applies migrations and starts http://localhost:3010
```

Port 3010 is the one allowed in Privy for local development. The tests need only the test database:

```bash
npm test             # fake providers and a fake chain; the signatures are real
npm run lint
npx tsc --noEmit
npm run build
```

`LIVE=1 npx vitest run tests/live` talks to Polygon Amoy for real and spends treasury gas.

<details>
<summary><b>Configuration</b> (<code>.env.local</code>)</summary>

<br>

Variables with the `NEXT_PUBLIC_` prefix reach the browser, so no secret has that prefix.

| Variable | Secret | Description |
|---|---|---|
| `DATABASE_URL` | — | Postgres connection string |
| `NEXT_PUBLIC_PRIVY_APP_ID` | No | Privy App ID |
| `PRIVY_APP_SECRET` | **Yes** | Privy App Secret: verifies tokens and looks up users |
| `NEXT_PUBLIC_DEMO_EMAIL` · `NEXT_PUBLIC_DEMO_CODE` | No | The demo account, public by decision ([ADR 0016](docs/adr/0016-demo-account-credentials-are-public.md)). Unset = `/?demo` is off |
| `ADMIN_EMAILS` | No | Admin emails, comma-separated |
| `TREASURY_PRIVATE_KEY` | **Yes** | Key of the admin's wallet, which is the treasury (with or without `0x`) |
| `NEXT_PUBLIC_AMOY_RPC_URL` | No | Optional RPC tried before the public ones |
| `FAUCET_DRIP_USDC` · `FAUCET_MAX_USDC_PER_DAY` · `FAUCET_MIN_SECONDS_BETWEEN` | No | Faucet: amount per request (0.01), maximum per user in 24 h (1), seconds between requests (10) |
| `TRANSFER_MIN_USDC` · `TRANSFER_MAX_USDC_PER_DAY` | No | USDC transfers: minimum (1) and maximum per user in 24 h (500) |
| `PURCHASE_MAX_USDC` | No | Maximum per card purchase (100) |
| `WITHDRAW_MIN_USDC` · `WITHDRAW_MAX_USDC_PER_DAY` | No | Withdraw → Mexico: minimum (20) and maximum per user in 24 h (200) |
| `COINFLOW_ENV` · `COINFLOW_MERCHANT_ID` | No | `sandbox` (default) or `production`; merchant ID |
| `COINFLOW_API_KEY` · `COINFLOW_WEBHOOK_KEY` | **Yes** | Coinflow API key and webhook validation key |
| `OFFRAMP_PROVIDER` | No | `simulated` (default); `mural` isn't implemented yet |
| `PENDING_IS_SUCCESS` | No | Testnet only: shows a Colombia payout that stays `pending` as *Sent* (default `true`) |
| `SIM_*` · `SIM_DEPOSIT_ADDRESS` · `MURAL_BLOCKCHAIN` | No | Mural simulator settings ([mural.md](docs/providers/mural.md)) |
| `TRANSAK_API_KEY` · `TRANSAK_API_SECRET` | **Yes** | Transak partner keys |
| `TRANSAK_ENV` · `TRANSAK_REFERRER_DOMAIN` | No | `staging` (default) or `production`; domain that opens Transak's screen (default `localhost`) |
| `TRANSAK_TESTNET_BRIDGE` | No | Testnet only: `true` swaps the user's USDC for Transak's test token ([ADR 0011](docs/adr/0011-testnet-bridge-to-transak-test-token.md)) |
| `CARD_TOKEN_ENCRYPTION_KEY` | **Yes** | 32 bytes (64 hex characters or base64) to encrypt the users' Immersve sessions. Required for the card |
| `CARD_MIRROR_ENABLED` | No | Testnet only: `true` keeps the card's balance equal to the wallet's and allows test purchases ([ADR 0013](docs/adr/0013-testnet-card-mirrors-wallet-balance.md)) |
| `IMMERSVE_API_URL` · `IMMERSVE_CLIENT_APP_ID` · `IMMERSVE_LOGIN_ORIGIN` · `IMMERSVE_LOGIN_NETWORK` · `IMMERSVE_CARD_PROGRAM_ID` · `IMMERSVE_FUNDING_CHANNEL_ID` | No | Immersve; by default, its public sandbox |

</details>

<details>
<summary><b>API</b></summary>

<br>

Every route requires `Authorization: Bearer <Privy access token>`, except the webhook, which
checks the secret key Coinflow sends with each event. [openapi.yaml](openapi.yaml) specifies every
endpoint, with its bodies and its error codes.

| Route | Who | What it does |
|---|---|---|
| `/api/activity` | Any user | Latest movements, from the viewer's point of view |
| `/api/purchases/*` | Non-admin | Add money: quote, checkout, state and receipt |
| `/api/transfers/*` · `/api/send/recents` | Non-admin | USDC to another user: lookup, limits, signature, state and receipt |
| `/api/withdrawals/*` | Non-admin | Colombia: key check, quote, deposit, state and receipt |
| `/api/mx-withdrawals/*` | Non-admin | Mexico: limits, quote, Transak order, signature, state and receipt |
| `/api/card/*` | Non-admin | Virtual card: login, creation, PIN, freeze, details and test purchases |
| `/api/faucet` | Non-admin to request | Test faucet |
| `/api/admin` | Admin | Treasury, settings, stats and faucet pause |
| `/api/webhooks/coinflow` | Coinflow | Purchase events |

</details>

<details>
<summary><b>Deploy</b></summary>

<br>

- **Railway**, with two services: the app and Postgres (`DATABASE_URL=${{Postgres.DATABASE_URL}}`).
- **Every push to `main` is published automatically** (2–4 minutes). Migrations in `db/migrations/`
  are applied on startup.
- A new public URL must be added to Privy's *Allowed origins* and, for webhooks, to Coinflow.

</details>

## Known limits

- Activity shows only the movements made by the app, not transfers from other wallets.
- USDC can only be sent to registered users: no external addresses, no invitations.
- If a transfer to Colombia fails after the deposit, the refund is manual.
- The treasury key lives in an environment variable, which is acceptable only on a test network.
- `/admin` doesn't list purchases, transfers or cash-outs.
