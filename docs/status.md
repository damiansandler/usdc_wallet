# Project status and pending work

Last updated: 2026-11-13. Read this when starting a new session.

## What exists today (online)
- **URL:** https://usdcwallet-testnet.up.railway.app (Railway, `main` branch; every push to `main` is published automatically and applies the migrations in `db/migrations/` on startup).
- **Repo:** https://github.com/damiansandler/usdc_wallet (private).
- **Network:** Polygon Amoy (testnet), Circle's USDC `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582`.
- **App in English only** (UI, errors, receipts). Documentation in English; code comments in Spanish.

| Feature | Status |
|---|---|
| Sign-in with email + code (Privy, without its modal), split screen | ✅ |
| Desktop home: side menu (Home, Transactions), balance with Deposit / Send / Receive, Last transactions + View all | ✅ |
| Manage wallet (address, Copy, Polygonscan, test faucet) from the account menu or Receive | ✅ |
| Transactions (`/transactions`, up to 50 movements) | ✅ |
| **Add funds / Deposit**: buying USDC with a card via Coinflow (see `docs/specs/add-funds.md`) | ✅ tested end to end in sandbox |
| **Send**: screen to choose **Cash** or **USDC** (see `SPEC.md`) | ✅ published |
| **Send → Cash → Colombia**: cash-out to COP via Bre-B with a **simulated** Mural | ✅ (real Mural never tested) |
| **Send → USDC**: transfer to another registered user by email (treasury pays the gas, min. 1 / max. 500 USDC in 24 h) | ✅ published and tested with two real accounts on Amoy |
| New users get their wallet created even if the code sign-in doesn't create it | ✅ |
| Test faucet (0.01 USDC, max. 1/day) and treasury `/admin` | ✅ |
| Send and Add funds flows wide on desktop (600px column, side menu visible) | ✅ |

## How we work
- Open Claude Code **from this folder** (`offramp-usdc`), not from `Applications`: that way `CLAUDE.md` and the commands load.
- Cycle: `/spec` → "aprobado" → `/build` → test → `/debug` if it fails → `/deploy`.
- `SPEC.md` today is the spec for **Send with options and USDC transfers by email**. Earlier specs (and their tasks and decisions) are in `docs/specs/`. When starting a new spec, move the current one to `docs/specs/send-usdc.md` (with `TASKS.md` and `DECISIONS.md`).
- The PM (Damian) is not a programmer: explain in plain language and in Spanish.

## Accounts and configuration (secret values do NOT go here)
- **Privy:** `usdcwallet` app in development mode. *Allowed origins*: the Railway URL and `http://localhost:3010` (if one is missing, login fails with "Origin not allowed").
- **Railway:** project with two services, `usdc_wallet` and `Postgres`. `DATABASE_URL=${{Postgres.DATABASE_URL}}`. The other variables are the ones in `.env.example`.
- **Coinflow sandbox:** API key, merchant ID and webhook key set in `.env.local` and in Railway. Details and learnings in `docs/providers/coinflow.md`.
- **Treasury / admin:** the Privy wallet of the admin account (`0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`). Needs POL for gas (it pays the gas of faucet sends, purchase forwards, cash-out deposits and USDC transfers).
- Local dev: `npm run dev -- -p 3010` (local Postgres, `offramp_dev` and `offramp_test` databases).

## Pending

### Next (defined by the PM)
- **"Send pays with card":** if the balance isn't enough when sending, pay the difference with a card. It was out of scope for Add funds; start with `/spec`.
- **Send to Mexico**: doesn't exist yet (shows as *Soon* in Send → Cash); provider and method still to define.
- **Send → USDC, pending:** edit the limits from `/admin` (today they are only shown), email notifications to the recipient, inviting people without an account, sending to external addresses (decided: not for now).

Product vision, actors, rules and open questions: `docs/business.md`.

### Product / UX
- Purchase minimum: 5 USDC today. At $10 the fees are ~8–13%; consider raising the minimum or the first shortcut to 25.
- `/admin` doesn't show purchases, cash-outs or USDC transfers between users.
- The webhook doesn't recognize *Card Payment Voided* (the app finds out anyway by querying Coinflow).
- `/api/transfers/lookup` lets a user check whether an email is registered; before production, rate-limit lookups per user.

### Before production (real money)
- **Treasury:** today it's a key exported into an environment variable. Move to a server wallet with policies or custody.
- **Coinflow:** ask for direct settlement into the user's wallet (`destinationAuthKey`) so the treasury doesn't intermediate (regulatory risk of custody / money transmission); install the anti-fraud component (`CoinflowPurchaseProtection`, see `docs/specs/add-funds-decisions.md`); user KYC and AFT data; 3DS.
- **Company and regulation:** KYB at Coinflow (do they accept a Uruguayan company or is a US LLC needed?), MSB registration / MTL licenses depending on the model, terms and privacy policy. Consult a fintech lawyer.
- **Coinflow pricing:** negotiate our own contract (IC++ with markup, chargeback protection, no or low monthly minimum at the start).
- **Privy:** move to production, MFA on the account, own domain.
- **Network:** migrate from Amoy to Polygon mainnet (USDC `0x3c499c542cef5e3811e1192ce70d8cc03d5c3359`).
- **Real Mural:** test the sandbox; answer the open questions in the README.

### Debt against the template rules
- `openapi.yaml` documents Add funds and Send → USDC; faucet, admin (except the transfer limits), activity and cash-outs are missing.
- Logging to `logs/` only exists for Coinflow; Mural is missing once it's real.
- App name: provisional ("USDC Wallet"), changed in `src/lib/brand.ts`.
