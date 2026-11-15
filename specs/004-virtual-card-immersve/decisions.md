# Decisions — 004 Virtual card (Immersve)

Rulings made during the build. Format: Ruling: what — why — cost if wrong.

- Ruling: Immersve access and refresh tokens are stored AES-256-GCM-sealed in `card_accounts` (key
  `CARD_TOKEN_ENCRYPTION_KEY`) — refresh tokens are single-use and must survive restarts and be shared
  across instances; no in-process cache allowed — if wrong, a leaked database still needs the key.
- Ruling: the refresh token is rotated under a per-user advisory lock — the sandbox accepted reusing an
  old refresh token once (2026-11-14), but the docs say single-use — cost if wrong: an extra lock wait.
- Ruling: `config.immersve()` defaults to the public sandbox ids (published by Immersve, not secrets) — the app works locally with zero setup and a private sandbox only changes env vars — cost if wrong: none; set the vars.
- Ruling: `.env.example` could not be updated from this session (file access is blocked by the permission settings); the variables are documented in `docs/providers/immersve.md` and `docs/status.md` — cost if wrong: someone has to copy them into `.env.example` by hand.
- Ruling (refuter T1): payment states follow the spec (`created → signed → approved/declined → collecting → collected/not_collected`; refunds `refund_requested → refunding → refunded`) plus `expired` (unsigned before expiry, or Immersve never answered and the authorization expired unbroadcast) — the spec had no name for that end state — cost if wrong: a label change.
- Ruling (refuter T1): no "phone-sent" flag in `card_accounts` — Immersve's prerequisites already say whether a phone is still needed, so a local flag could only drift — cost if wrong: one extra field later.
- Ruling (refuter T1): migration 007 was edited before this branch was pushed or deployed (only the local test database had it, and it was reset) — "never edit an applied migration" is about shared environments — cost if wrong: none outside this branch.
- ⚠️ Ruling (refuter T1): Immersve's simulator endpoints (deposit, withdraw, authorize, clear) accept no idempotency key, so the AGENTS.md rule can't be met literally for them. Mitigation: every money step runs under the per-user lock `card:<user>`, states are written before each call (`signed`, `refund_requested`), calls that move balance are never retried automatically, and a timeout is treated as "unknown result" (the payment's USDC is never broadcast; it ends `expired` and the mirror corrects the card balance) — cost if wrong: in the sandbox, at worst a card balance that the next mirror sync fixes.
- Ruling (refuter T1): if the simulator's clearing call fails after an approved authorization, the payment stays approved (the balance already moved at authorization, verified 2026-11-14) and the failure is only logged — clearing is the simulator's bookkeeping step — cost if wrong: an unsettled test authorization at Immersve.
- Ruling: login network is configurable (`IMMERSVE_LOGIN_NETWORK`, default `polygon-amoy`) so a private sandbox on another chain is still env-only (criterion 16).
- Ruling: the SIWE login is accepted only if the signature recovers to the user's Privy wallet (from the server) and the message names that wallet — so nobody can bind another wallet's Immersve session to their account — cost if wrong: none.
- Ruling: before creating a card the server lists the cardholder's cards at Immersve and adopts an existing one — a crash between "create" and "save" would otherwise create a second card — cost if wrong: one extra call.
- Ruling: "Available to spend" = on-chain USDC minus test payments approved but not yet collected — so a payment on its way can't be spent twice — cost if wrong: the number lags the wallet by one payment for a few seconds.
- Ruling: the mirror runs on every card read under a *try*-lock: if another request is working on the same user, the read shows `mirror: pending` instead of waiting — reads never block behind a payment — cost if wrong: the UI shows "Syncing…" a moment longer.
- Ruling: if a refund call to Immersve fails with a certain "not sent" the refund can be retried; if the result is unknown it stays `refund_requested` and is not retried automatically (Immersve has no idempotency key; see the ⚠️ ruling) — cost if wrong: a test refund needs a manual look.
- Ruling (refuter T2): new stage `login_required` (started or has a card, but the Immersve session expired) so Home keeps showing the card and asks to sign the login again, instead of "Get your card" — cost if wrong: one more UI state.
- Ruling (refuter T2): email and expected spend are sent by `getCardState` whenever Immersve says they're missing, so a login cut halfway heals on the next read — cost if wrong: one extra call while they're missing.
