# 0016. The demo account's credentials are public, not a secret

- **Status:** accepted
- **Date:** 2026-11-24
- **Decided by:** PM (product) / build (technical)

## Context
The PM wants a "Launch demo" link on their personal website that drops visitors straight into the
app, signed in, without creating an account ([spec 007](../../specs/007-demo-login/spec.md)). Privy
offers dashboard **test accounts**: a fixed `test-XXXX@privy.io` email and a 6-digit code, no email
sent. Privy's sign-in runs in the visitor's browser, so the email and code must reach that browser
whatever we do. The project rules forbid credentials in `NEXT_PUBLIC_` variables.

## Options considered
1. **Public variables** (`NEXT_PUBLIC_DEMO_EMAIL`, `NEXT_PUBLIC_DEMO_CODE`); the browser signs in
   with them when the URL has `?demo` — ~20 lines, no server change, turned off by removing the
   variables. The values are visible in the page's code.
2. **Server-only variables served by an endpoint** — not in the downloaded bundle, but still visible
   in the browser's network tools, so no real protection; it needs an API route without a session,
   which breaks the "every route validates the session" rule.
3. **The server obtains the session** (Privy's `getTestAccessToken`) — the credentials never reach the
   browser, but Privy documents that it fails when the app has allowed origins, and ours needs them.

## Decision
Option 1. The demo account's email and code are **not a secret**: anyone may read them, and that is
accepted because the account only ever holds testnet USDC. This is a narrow exception to the
`NEXT_PUBLIC_` rule: it covers only these two values. The demo account must never be an admin; the
app refuses the automatic sign-in if its email is in `ADMIN_EMAILS`.

## Consequences
- Every visitor shares one account: the balance, activity and card left by others, and anyone can
  send the balance away. Accepted; the PM tops it up by hand.
- What one visitor types must not reach the next one, so the API never tells the demo account who the
  other party of a transfer is: emails, Bre-B keys and account holders are left out
  (`src/server/shared-account.ts`). It is done on the server because anyone can sign in and read the
  responses. (Changed 2026-12-15; until then it was accepted.)
- Limits are per account, so visitors share them: one can use up the day's 50 card test payments, the daily
  transfer limit or the request limits for everyone.
- Exception, accepted by the PM on 2026-12-15: the card nickname and the store name of a test payment stay
  visible to the next visitor. They are free text about the visitor's own test, not data that identifies
  someone else.
- To turn the demo off: remove the variables in Railway, or rotate the test account in Privy's
  dashboard (a new code revokes the old one).
- Revisit before any mainnet or production use: a shared account with public credentials is not
  acceptable with real money.
