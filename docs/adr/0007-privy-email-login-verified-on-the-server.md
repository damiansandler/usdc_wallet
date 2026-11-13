# 0007. Privy email login, with identity and roles decided on the server

- **Status:** accepted
- **Date:** 2026-11
- **Decided by:** PM (login method, own sign-in screen) and build (server verification)

## Context
Users need an account and a wallet without knowing anything about crypto. The server must know who
is calling and which wallet is theirs, without trusting the browser.

## Decision
- **Privy** for authentication and embedded wallets. Email + one-time code is the only method.
- An **own sign-in screen** using Privy's headless email flow (`useLoginWithEmail`) instead of
  Privy's modal. Because that flow doesn't always create the wallet, the app creates it with
  `useCreateWallet` if a signed-in user has none.
- **Every API call is verified on the server:** the Privy access token is checked with the App
  Secret, and the user's email and wallet are read from Privy, never from the request body.
- **Admin role** = email listed in `ADMIN_EMAILS`, decided on the server. Hiding buttons in the UI
  is not the protection.

## Consequences
- The browser can't impersonate another user or choose a destination wallet.
- Each authenticated request also fetches the user from Privy, so Privy being slow or down slows
  or breaks the API.
- Privy is in development mode; production needs production mode, MFA and an own domain.
- Details: [docs/providers/privy.md](../providers/privy.md).
