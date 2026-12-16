# Project status and pending work

Last updated: 2026-12-15. Read this when starting a new session.

## What exists today (online)
- **URL:** https://usdcwallet-testnet.up.railway.app (Railway, `main` branch; every push to `main` is published automatically and applies the migrations in `db/migrations/` on startup).
- **Repo:** https://github.com/damiansandler/usdc_wallet.
- **Network:** Polygon Amoy (testnet), Circle's USDC `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582`.
- **Everything in English:** app, errors, receipts, documentation and code comments.

| Feature | Status |
|---|---|
| Sign-in with email + code (Privy, without its modal), split screen | ✅ |
| Home: balance with Add / Send / Withdraw / Receive, virtual card, *Borrow* (mock-up, marked "Soon"), recent activity | ✅ |
| Manage wallet (address, Copy, Polygonscan, test faucet) from the account menu or Receive | ✅ |
| Activity (`/transactions`, up to 50 movements, with filters and detail) | ✅ |
| **Add money**: buying USDC with a card via Coinflow (see `specs/001-add-funds/spec.md`) | ✅ tested end to end in sandbox |
| **Send**: screen to choose **Bank account** or **USDC** (see `specs/002-send-usdc/spec.md`) | ✅ published |
| **Send → Bank account → Colombia**: cash-out to COP via Bre-B with a **simulated** Mural | ✅ (real Mural never tested) |
| **Send → USDC**: transfer to another registered user by email (treasury pays the gas, min. 1 / max. 500 USDC in 24 h) | ✅ published and tested with two real accounts on Amoy |
| New users get their wallet created even if the code sign-in doesn't create it | ✅ |
| Test faucet (0.01 USDC, max. 1/day) and treasury `/admin` | ✅ |
| **Withdraw → Mexico** (spec 003): sell USDC for MXN to the user's own debit card via Transak's iframe; min 20 / max 200 USDC in 24 h; testnet bridge to TRNSK (ADR 0011); off in the demo | ✅ published, against Transak staging (what staging doesn't confirm: `docs/providers/transak.md`) |
| **UI redesign, direction B** (spec 006, ADR 0014): every user screen; rollback: tag `pre-redesign` + `docs/runbooks/ui-redesign-rollback.md` | ✅ published |
| **Virtual card** (spec 004): Immersve public sandbox, one Mastercard per user, PIN, freeze, details, card balance = USDC balance (testnet mirror), test payments and refunds | ✅ published |
| **Demo link** (spec 007, ADR 0016): `/?demo` signs in with a shared Privy test account, whose credentials are public by decision; off when unset or if the demo email is an admin | ✅ published |

## How we work
- Open Claude Code **from this folder** (`offramp-usdc`), not from `Applications`: that way `CLAUDE.md` and the commands load.
- Cycle: `/spec` → approval → `/build` → test → `/debug` if it fails → `/deploy`.
- Each feature has its own folder in `specs/` with `spec.md`, `tasks.md`, `decisions.md` and, if it has screens, `prototype/`. `/spec` creates the next one. Durable decisions go in `docs/adr/`.

## Accounts and configuration (secret values do NOT go here)
- **Privy:** `usdcwallet` app in development mode. *Allowed origins*: the Railway URL and `http://localhost:3010` (if one is missing, login fails with "Origin not allowed").
- **Railway:** project with two services, `usdc_wallet` and `Postgres`. `DATABASE_URL=${{Postgres.DATABASE_URL}}`. The other variables are the ones in `.env.example`.
- **Immersve (card):** public sandbox by default (no account needed). Needs `CARD_TOKEN_ENCRYPTION_KEY` (32 bytes) and, on testnet, `CARD_MIRROR_ENABLED=true`. Optional `IMMERSVE_*` for a private sandbox. Details: `docs/providers/immersve.md`.
- **Coinflow sandbox:** API key, merchant ID and webhook key set in `.env.local` and in Railway. Details and learnings in `docs/providers/coinflow.md`.
- **Treasury / admin:** the Privy wallet of the admin account (`0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`). Needs POL for gas (it pays the gas of faucet sends, purchase forwards, cash-out deposits and USDC transfers).
- Local dev: `npm run dev -- -p 3010` (local Postgres, `offramp_dev` and `offramp_test` databases).

## Pending

### Next (defined by the PM)
- **Data model improvement (spec 005):** phase 1 is live (migration `008_integrity_guards.sql`). Phases 2–7 are paused; each needs its own approval. Audit, proposal and plan in `specs/005-database-audit/`.
- **Virtual card:** ask Immersve for a **private sandbox** and for **approval-based (non-custodial) funding on Polygon** (or Base) — today the card balance is a testnet mirror that can't go to production (ADR 0013).
- **Product analytics (Amplitude):** the tracking plan is written and approved (`docs/analytics/tracking-plan.html`, [ADR 0015](adr/0015-product-analytics-amplitude.md)): 50 events, 3 screens as Amplitude custom events, 7 user properties. Nothing is instrumented yet; start with `/spec`. Before turning on Session Replay, mask the elements that show emails, Bre-B keys, the wallet address and card data.
- **"Send pays with card":** if the balance isn't enough when sending, pay the difference with a card. It was out of scope for Add funds; start with `/spec`.
- **Withdraw → Mexico, first staging run:** see the open questions in `docs/providers/transak.md` (TRNSK from the treasury, MXN card payouts in staging, KYC for a Mexican user). Before: Transak partner fee to 0%, TRNSK in the treasury, the `TRANSAK_*` / `WITHDRAW_*` variables in `.env.local`.
- **Withdraw → Mexico on Railway:** Transak wants whitelisted static egress IPs and the referrer domain; Railway needs a static IP. Ask Transak support.
- **Send to Mexico (pay someone else):** still *Soon* in Send → Bank account. Neither Transak nor MoonPay pays third parties in MXN; MoonPay Enterprise plans SPEI for Q4 2026.
- **Send → USDC, pending:** edit the limits from `/admin` (today they are only shown), email notifications to the recipient, inviting people without an account, sending to external addresses (decided: not for now).

Product vision, actors, rules and open questions: `docs/business.md`.

### Known limits in the money flows
- **Colombia has no maximum or 24 h limit**; the other flows do ([ADR 0008](adr/0008-limits-and-no-own-fees.md)).
- **Colombia's deposits are detected by the provider's balance**, shared by every user: two equal ones at the same moment can leave one waiting. With real Mural, match them by transaction hash.
- **Coinflow webhooks are marked as received before they're processed.** Open purchases recover by asking Coinflow; a refund or chargeback that arrives during a failure is only in the log.
- **Add money remembers unfinished checkouts in the same tab for 45 minutes** and asks Coinflow about them before opening another. Paying again from another tab, or in the moments before Coinflow lists a new payment, can still charge twice.
- **One payment per purchase:** if Coinflow's page accepts a good card after a declined one (not tested), a purchase already marked failed doesn't deliver that second payment. The app won't open another checkout from that tab, but someone has to review it by hand.
- **Unknown Coinflow states:** a payment in a state the app doesn't know keeps the waiting screen, which says it shows in Activity; it only does once the state is known.
- **A test purchase with the card can be paid twice** in the same situation, if the user types the amount or the store again or reopens the screen. The message tells them to check Card transactions first.
- **Mexico and the card can say that nothing moved too early:** if the connection drops after signing and the user cancels or retries before the first request finishes, the message describes only the last try. A refund whose answer was lost says it "could not be started".
- **Send remembers a signed transfer in the same tab for 15 minutes.** Repeating it after a lost answer from another tab, or later, sends again. Within that time, a real second send of the same amount to the same person first shows the result of the first one. Signing out doesn't clear this memory; the server never mixes users.
- **The card service's "Nothing was charged or moved"** also shows when its answer was unclear: no USDC moved, but the card side isn't certain.
- **No scheduled job:** pending operations advance when the user opens the app (or, for purchases, when a webhook arrives).
- **The same "sign, broadcast, confirm" steps are written once per flow** (transfers, Colombia, Mexico, card). Next refactor: one shared helper.

### Found in the code review of 2026-12-15, not fixed yet
- **Withdraw → Mexico:** if the rate or the limits don't load there is no retry button, and an order Transak reports just as
  the connection drops isn't reported again. Saving the order also hides any database error as "already used".
- **Home's balance** isn't refreshed when a waiting screen is closed before the operation ends.
- **Keyboard:** the app's dialogs keep the Tab key to themselves; check it with Privy's window open on top.
- **Coinflow:** the saved test card is shared between demo visitors, and only the latest 100 payments are read when looking
  for an unfinished one.
- **Missing tests:** the admin check end to end, the faucet, rejected sends in Mexico and the card, Coinflow's HTTP client
  and the order of treasury sends.

### Product / UX
- Purchase minimum: 5 USDC today. At $10 the fees are ~8–13%; consider raising the minimum or the first shortcut to 25.
- `/admin` doesn't show purchases, cash-outs or USDC transfers between users.
- The webhook doesn't recognize *Card Payment Voided* (the app finds out anyway by querying Coinflow).

### Before production (real money)
- **Request limits** are per account (`src/server/rate-limit.ts`): every visitor of the demo shares one, and nothing limits requests without a session. Add a limit per IP at the edge.
- **Content Security Policy:** today it only stops other sites from framing the app (`next.config.ts`). Add a `script-src` list, testing sign-in, Coinflow and Transak with it.
- **Dependencies:** `npm audit` (2026-12-15) lists 33 issues, 21 high, all brought in by Privy's SDK and `viem`. Updating both within their current major versions, with the rest of the packages, leaves 15; it needs a full test of sign-in and signatures.
- **Treasury:** today it's a key exported into an environment variable. Move to a server wallet with policies or custody.
- **Coinflow:** ask for direct settlement into the user's wallet (`destinationAuthKey`) so the treasury doesn't intermediate (regulatory risk of custody / money transmission); install the anti-fraud component (`CoinflowPurchaseProtection`, see `specs/001-add-funds/decisions.md`); user KYC and AFT data; 3DS.
- **Company and regulation:** KYB at Coinflow (do they accept a Uruguayan company or is a US LLC needed?), MSB registration / MTL licenses depending on the model, terms and privacy policy. Consult a fintech lawyer.
- **Coinflow pricing:** negotiate our own contract (IC++ with markup, chargeback protection, no or low monthly minimum at the start).
- **Privy:** move to production, MFA on the account, own domain.
- **Network:** migrate from Amoy to Polygon mainnet (USDC `0x3c499c542cef5e3811e1192ce70d8cc03d5c3359`).
- **Real Mural:** test the sandbox; answer the open questions in `docs/providers/mural.md`.

### Debt against the template rules
- Logging to `logs/` only exists for Coinflow; Mural is missing once it's real.
- App name: provisional ("USDC Wallet"), changed in `src/lib/brand.ts`.
