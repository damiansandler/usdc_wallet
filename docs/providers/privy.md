# Privy

## What we use it for
- **Authentication:** email + one-time code. It's the only login method.
- **Embedded wallets:** every user gets an Ethereum wallet on Polygon Amoy, held by Privy.
  The user signs with it (EIP-712 authorizations) without managing keys.
- **User directory:** the server looks up users by id (session) and by email (USDC transfers).
- **Admin key export:** the admin exported their wallet key once to configure the treasury
  ([ADR 0001](../adr/0001-admin-wallet-is-the-treasury.md)).

## Setup
- Dashboard: https://dashboard.privy.io — app `usdcwallet`, development mode.
- **Login methods:** Email only.
- **Allowed origins:** `https://usdcwallet-testnet.up.railway.app` and `http://localhost:3010`.
  If one is missing, login fails with "Origin not allowed".
- Variables: `NEXT_PUBLIC_PRIVY_APP_ID` (public), `PRIVY_APP_SECRET` (secret, server only).

## Client (`@privy-io/react-auth`)
- `src/app/providers.tsx`: `PrivyProvider` with `loginMethods: ['email']`, Polygon Amoy as the
  only chain, and `embeddedWallets.ethereum.createOnLogin: 'users-without-wallets'`.
- `src/components/sign-in.tsx`: own sign-in screen with the headless flow `useLoginWithEmail`
  (`sendCode`, then `loginWithCode`); Privy's modal isn't used.
- `src/components/wallet-app.tsx`: waits for the embedded wallet. The headless flow doesn't
  always trigger `createOnLogin`, so if a signed-in user has no wallet the app calls
  `useCreateWallet().createWallet()`; on failure it shows *Try again* / *Sign out*.
- `src/lib/api.ts` (`useApi`): every API call sends `Authorization: Bearer <access token>`
  from `getAccessToken()`.
- Signing: `useSignTypedData` signs the EIP-3009 authorizations, showing Privy's
  *Confirm transfer* window with the amount and recipient.
- `/admin`: `useExportWallet` opens Privy's secure window to export the admin key.

## Server (`@privy-io/node`)
`src/server/auth.ts`:
- `requireUser(request)`: reads the Bearer token, verifies it with
  `utils().auth().verifyAccessToken` (needs `PRIVY_APP_SECRET`), then fetches the user to read
  their **email** and **embedded Ethereum wallet** from `linked_accounts`. Invalid or missing
  token → `401`.
- Admin role: the email is in `ADMIN_EMAILS` (comma-separated). `requireAdmin` → `403` otherwise.
- `findUserByEmail(email)`: `users().getByEmailAddress`; `NotFoundError` → `null`. Used to find a
  transfer recipient; the wallet is used as the destination and never sent to the client.

## Pitfalls
- Exported private keys come **without `0x`**; `config.treasuryKey()` normalizes it.
- `@privy-io/react-auth` needs the Solana peer packages installed even though only EVM is used.
- Development mode: before production, move the app to production mode, enable MFA on the
  account and use an own domain (see `docs/status.md`).

## How it's tested
Tests mock `requireUser` / `requireAdmin` and pass a fake directory to the transfer flow; they
never call Privy. Real logins are only checked by hand.
