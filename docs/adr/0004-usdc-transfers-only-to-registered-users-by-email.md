# 0004. USDC transfers go only to registered users, identified by email

- **Status:** accepted
- **Date:** 2026-11-13
- **Decided by:** PM

## Context
Users want to send USDC to other people. Wallet addresses are long, error-prone and unfamiliar to
non-crypto users; a mistyped address loses the money.

## Options considered
1. **Any wallet address** — standard in crypto wallets, but easy to lose funds and opens the app to
   sending outside its users.
2. **Registered users by email** — familiar, no addresses, but only works inside the app.
3. **Email with invitations for non-users** — best reach, but needs holding funds for people who
   don't exist yet and email delivery.

## Decision
Option 2. The sender types an email; the server looks it up in Privy and uses that user's embedded
wallet as the destination. Wallet addresses are rejected. The sender can't send to themselves or to
the admin/treasury account. The recipient is notified only inside the app (*Received from …*),
not by email.

## Consequences
- The client never sends or sees a destination address in the lookup.
- The lookup reveals whether an email is registered; before production, rate-limit it per user.
- Sending to external wallets, invitations and email notifications stay out of scope.
