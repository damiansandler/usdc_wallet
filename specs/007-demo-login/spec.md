Status: approved

# 007 — Demo login ("Launch demo")

ADR: [0016 — The demo account's credentials are public](../../docs/adr/0016-demo-account-credentials-are-public.md)

## Goal
Let people who visit the PM's personal website (recruiters, people looking at the portfolio) try the
app without creating an account: a **Launch demo** link opens the app already signed in to a shared
demo account, so they can walk through Home, Deposit, Send, Card and Activity in seconds.

## Flow
1. The visitor clicks **Launch demo** on the PM's website, a plain link to
   `https://usdcwallet-testnet.up.railway.app/?demo`.
2. The app sees `?demo`, the demo variables are set and nobody is signed in: instead of the email
   form it shows the existing loading screen (logo + spinner) and signs in by itself with the demo
   email and code (the same two steps as the sign-in screen: send code, then log in with the code).
3. The visitor lands on **Home** of the demo account, with its wallet, balance and activity.
4. `?demo` is removed from the address bar; reloading keeps the session and does not sign in again.
5. The visitor uses the app normally. **Sign out** goes back to the normal sign-in screen.

## Screens
No new screens. It reuses the current loading screen and the current sign-in screen; the only new
element is one error message on the sign-in screen (see edge case 1).

## Business rules
- The demo is **on** only when both `NEXT_PUBLIC_DEMO_EMAIL` and `NEXT_PUBLIC_DEMO_CODE` are set.
- These two values are public by decision (ADR 0016); they are Privy test-account credentials and
  only ever give access to testnet USDC.
- The demo account is **never an admin**: if its email is in `ADMIN_EMAILS`, the automatic sign-in
  does not run.
- All visitors share the same account, balance, activity and card. No extra limits or blocks: the
  usual per-user limits apply to the demo account as to any user. The PM tops up the balance by hand.
- A session that is already open wins: `?demo` is ignored if someone is already signed in.
- Before publishing the link, the PM creates the demo account's virtual card once (Immersve ID check),
  so visitors don't upload their own ID to a shared account.

## Edge cases
1. **Automatic sign-in fails** (Privy down, code rotated in the dashboard, rate limit of 10 attempts
   per 10 s exceeded): the normal sign-in screen is shown with the message *"The demo is not
   available right now. Try again in a moment."*
2. **Variables not set** (demo off): the normal sign-in screen, no message.
3. **Balance drained by a visitor:** stays at zero until the PM tops it up. Accepted.
4. **Demo email listed as admin by mistake:** no automatic sign-in (normal sign-in screen).
5. **Data typed by visitors** (recipient emails, Bre-B keys) is never shown to the next visitor:
   activity and receipts say "a USDC Wallet user" or "a bank account", and there are no recent
   recipients. (Changed 2026-12-15; it was first accepted for testnet.)
6. **Already signed in with another account:** `?demo` is ignored and that account stays.
7. **The visitor abandons while signing in:** nothing to clean up; the next visit starts again.

## Acceptance criteria
1. With `?demo` and both variables set, opening the app with no session signs in to the demo
   account without anyone typing anything, and shows Home.
2. Without `?demo`, or with either variable missing, the normal sign-in screen is shown and no
   automatic sign-in is attempted.
3. If the demo email is in the admin list, no automatic sign-in is attempted.
4. If Privy rejects the sign-in, the normal sign-in screen shows *"The demo is not available right
   now. Try again in a moment."*
5. With a session already open, `?demo` is ignored.
6. After the automatic sign-in, the address bar no longer has `?demo`, and reloading stays on Home.
7. (Manual, Railway, incognito) The link signs in within a few seconds and the demo account has its
   wallet.
8. (Manual) After Sign out, the link still signs in the next day (the test code doesn't expire).
9. (Manual) With the demo account, `/admin` gives no access.
10. `docs/providers/privy.md` documents test accounts: how to enable and rotate them, the rate
    limit, and what criteria 7–8 confirmed (code doesn't expire, works with our own sign-in screen,
    the account gets its embedded wallet).

## Out of scope
- Resetting or topping up the demo balance automatically.
- Blocking or limiting sends in demo mode, or a "demo" banner.
- One separate demo account per visitor.
- Hiding the demo credentials (see ADR 0016, options 2 and 3).
- The button on the PM's personal website (it's a plain link the PM adds there).

## Technical notes
- Client only: a small hook in the sign-in gate (`wallet-app.tsx` / `sign-in.tsx`) using
  `useLoginWithEmail` (`sendCode`, `loginWithCode`). Read `?demo` with `useSearchParams` (Suspense
  boundary) and clean it with `router.replace`. Guard against running twice (React strict mode, a
  ref).
- The variables are read through `src/server/config.ts`'s client counterpart or a small
  `src/lib/demo.ts`; the decision logic ("should auto-login run?") lives in `src/lib/ui/` without
  React, with unit tests (criteria 2, 3, 5).
- The admin check (criterion 3): `ADMIN_EMAILS` is server-only, so the browser can't read it. Expose
  only a boolean computed at build time in `next.config.ts` (is the demo email in `ADMIN_EMAILS`?),
  never the list itself. `requireAdmin` on the server stays the real protection; this check only
  stops the demo from ever opening the treasury view to visitors.
- Add both variables to `.env.example` with a comment pointing to ADR 0016. The PM copies the values
  from Privy's dashboard (*User management → Authentication → Advanced → Enable test accounts*) into
  `.env.local` and Railway.
- Privy docs: https://docs.privy.io/recipes/using-test-accounts. Undocumented by Privy (to be
  confirmed by hand): whether the code is reusable forever, headless-flow support, embedded wallets.
