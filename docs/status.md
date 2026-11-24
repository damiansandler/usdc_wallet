# Project status and pending work

Last updated: 2026-11-24. Read this when starting a new session.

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
| **Add funds / Deposit**: buying USDC with a card via Coinflow (see `specs/001-add-funds/spec.md`) | ✅ tested end to end in sandbox |
| **Send**: screen to choose **Bank account** or **USDC** (see `specs/002-send-usdc/spec.md`) | ✅ published |
| **Send → Bank account → Colombia**: cash-out to COP via Bre-B with a **simulated** Mural | ✅ (real Mural never tested) |
| **Send → USDC**: transfer to another registered user by email (treasury pays the gas, min. 1 / max. 500 USDC in 24 h) | ✅ published and tested with two real accounts on Amoy |
| New users get their wallet created even if the code sign-in doesn't create it | ✅ |
| Test faucet (0.01 USDC, max. 1/day) and treasury `/admin` | ✅ |
| **Withdraw → Mexico** (spec 003): sell USDC for MXN to the user's own debit card via Transak's iframe; min 20 / max 200 USDC in 24 h; testnet bridge to TRNSK (ADR 0011) | ⚠️ built on `build/withdraw-mexico`; adapter tested against Transak staging (quote, widget URL), end-to-end not run yet |
| Send and Add funds flows wide on desktop (600px column, side menu visible) | ✅ |
| **UI redesign, direction B** (spec 006, ADR 0014): every user screen (Sign in, Home, Receive, Activity with filters and detail, Send, Cash to Colombia, Add money, Withdraw to Mexico, Card as one screen, Get your card); standard success-screen endings, four state patterns, no sandbox notices, no custom keypads; read-only USDC receipt route; rollback: tag `pre-redesign` + `docs/runbooks/ui-redesign-rollback.md` | ⚠️ built on `build/ui-redesign`; tests green; side-by-side screenshots against the canvas and the end-to-end run on a separate Railway environment still to do (criteria 2, 11, 13) |
| **Virtual card** (spec 004): Immersve public sandbox, wallet login, Immersve ID check, one Mastercard per user, PIN, freeze, card details with Copy, card balance = USDC balance (testnet mirror), test payments and refunds | ⚠️ built on `build/virtual-card`; server tested against fakes and verified live in the sandbox spike (2026-11-14); the UI not yet clicked through by a person |
| **Demo link** (spec 007, ADR 0016): `/?demo` signs in automatically with a shared Privy test account (`NEXT_PUBLIC_DEMO_EMAIL`, `NEXT_PUBLIC_DEMO_CODE`, public by decision); off when unset or if the demo email is an admin | ⚠️ built on `build/demo-login`; tests green; checked by the PM locally 2026-11-24 (criteria 1, 2, 5, 6, 9); still to do: Railway run (criterion 7, where the demo's card and activity live) and the code working on a later day (criterion 8). `.env.example` not updated (agents can't read it): add the two variables there by hand |

## How we work
- Open Claude Code **from this folder** (`offramp-usdc`), not from `Applications`: that way `CLAUDE.md` and the commands load.
- Cycle: `/spec` → "aprobado" → `/build` → test → `/debug` if it fails → `/deploy`.
- Each feature has its own folder in `specs/` (`001-add-funds`, `002-send-usdc`) with `spec.md`, `tasks.md`, `decisions.md` and, if it has screens, `prototype/`. `/spec` creates the next one (`003-…`). Durable decisions go in `docs/adr/`.
- The PM (Damian) is not a programmer: explain in plain language and in Spanish.

## Accounts and configuration (secret values do NOT go here)
- **Privy:** `usdcwallet` app in development mode. *Allowed origins*: the Railway URL and `http://localhost:3010` (if one is missing, login fails with "Origin not allowed").
- **Railway:** project with two services, `usdc_wallet` and `Postgres`. `DATABASE_URL=${{Postgres.DATABASE_URL}}`. The other variables are the ones in `.env.example`.
- **Immersve (card):** public sandbox by default (no account needed). Needs `CARD_TOKEN_ENCRYPTION_KEY` (32 bytes) and, on testnet, `CARD_MIRROR_ENABLED=true`. Optional `IMMERSVE_*` for a private sandbox. Add these to `.env.example` (it couldn't be edited from the build session). Details: `docs/providers/immersve.md`.
- **Coinflow sandbox:** API key, merchant ID and webhook key set in `.env.local` and in Railway. Details and learnings in `docs/providers/coinflow.md`.
- **Treasury / admin:** the Privy wallet of the admin account (`0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`). Needs POL for gas (it pays the gas of faucet sends, purchase forwards, cash-out deposits and USDC transfers).
- Local dev: `npm run dev -- -p 3010` (local Postgres, `offramp_dev` and `offramp_test` databases).

## Pending

### Next (defined by the PM)
- **UI redesign (spec 006, branch `build/ui-redesign`):** the PM walks through every screen signed in (mobile 390 px and desktop) against the canvas; then a separate Railway environment for the end-to-end testnet run (add funds, send USDC, cash to Colombia, withdraw to Mexico if Transak responds, create the card and a test purchase); then the PM approves and it merges into `main` as one merge commit. Testers need Coinflow's test card number from `docs/providers/coinflow.md` (the in-app tip was removed with the sandbox notices).
- **Data model improvement (spec 005, branch `build/data-model`):** audit, proposal and plan in `specs/005-database-audit/`. Phase 0 built: pre-flight check (`preflight.sql`), backup and restore-check scripts (`scripts/db-backup.sh`, `scripts/db-restore-check.sh`), runbook `docs/runbooks/database-backup-and-restore.md`. Phase 0 run on Railway 2026-11-23 (pre-flight all 0, JSON backup verified). Phase 1 built on the branch: migration `008_integrity_guards.sql` (unique hashes, Colombia cash-out status/amount checks, lifecycle rules), tested locally and rehearsed on a copy of the Railway data. **Next:** the PM approves applying `008` to Railway (re-run the pre-flight first, then merge/deploy); then phase 2. Phases 2–6 and the renaming (spec 006) each need their own approval.
- **Virtual card:** first run-through by the PM (see "How to test it" in the build summary); ask Immersve for a **private sandbox** and for **approval-based (non-custodial) funding on Polygon** (or Base) — today the card balance is a testnet mirror that can't go to production (ADR 0013).
- **Product analytics (Amplitude):** the tracking plan is written and approved (`docs/analytics/tracking-plan.html`, [ADR 0015](adr/0015-product-analytics-amplitude.md)): 50 events, 3 screens as Amplitude custom events, 7 user properties. Nothing is instrumented yet; start with `/spec`. Before turning on Session Replay, mask the elements that show emails, Bre-B keys, the wallet address and card data.
- **"Send pays with card":** if the balance isn't enough when sending, pay the difference with a card. It was out of scope for Add funds; start with `/spec`.
- **Withdraw → Mexico, first staging run:** see the open questions in `docs/providers/transak.md` (TRNSK from the treasury, MXN card payouts in staging, KYC for a Mexican user). Before: Transak partner fee to 0%, TRNSK in the treasury, the `TRANSAK_*` / `WITHDRAW_*` variables in `.env.local` (and `.env.example`).
- **Withdraw → Mexico on Railway:** Transak wants whitelisted static egress IPs and the referrer domain; Railway needs a static IP. Ask Transak support.
- **Send to Mexico (pay someone else):** still *Soon* in Send → Bank account. Neither Transak nor MoonPay pays third parties in MXN; MoonPay Enterprise plans SPEI for Q4 2026.
- **Send → USDC, pending:** edit the limits from `/admin` (today they are only shown), email notifications to the recipient, inviting people without an account, sending to external addresses (decided: not for now).

Product vision, actors, rules and open questions: `docs/business.md`.

### Product / UX
- Purchase minimum: 5 USDC today. At $10 the fees are ~8–13%; consider raising the minimum or the first shortcut to 25.
- `/admin` doesn't show purchases, cash-outs or USDC transfers between users.
- The webhook doesn't recognize *Card Payment Voided* (the app finds out anyway by querying Coinflow).
- `/api/transfers/lookup` lets a user check whether an email is registered; before production, rate-limit lookups per user.

### Before production (real money)
- **Treasury:** today it's a key exported into an environment variable. Move to a server wallet with policies or custody.
- **Coinflow:** ask for direct settlement into the user's wallet (`destinationAuthKey`) so the treasury doesn't intermediate (regulatory risk of custody / money transmission); install the anti-fraud component (`CoinflowPurchaseProtection`, see `specs/001-add-funds/decisions.md`); user KYC and AFT data; 3DS.
- **Company and regulation:** KYB at Coinflow (do they accept a Uruguayan company or is a US LLC needed?), MSB registration / MTL licenses depending on the model, terms and privacy policy. Consult a fintech lawyer.
- **Coinflow pricing:** negotiate our own contract (IC++ with markup, chargeback protection, no or low monthly minimum at the start).
- **Privy:** move to production, MFA on the account, own domain.
- **Network:** migrate from Amoy to Polygon mainnet (USDC `0x3c499c542cef5e3811e1192ce70d8cc03d5c3359`).
- **Real Mural:** test the sandbox; answer the open questions in the README.

### Debt against the template rules
- `openapi.yaml` documents Add funds and Send → USDC; faucet, admin (except the transfer limits), activity and cash-outs are missing.
- Logging to `logs/` only exists for Coinflow; Mural is missing once it's real.
- App name: provisional ("USDC Wallet"), changed in `src/lib/brand.ts`.
