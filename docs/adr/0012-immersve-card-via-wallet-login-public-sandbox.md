# 0012. Virtual cards through Immersve, logging in with each user's wallet

- **Status:** accepted
- **Date:** 2026-11-14
- **Decided by:** PM (provider, prototype on the public sandbox) / build (login method)

## Context
The PM wants a USDC-funded virtual card. A comparison of providers (Immersve, Wirex, Rain, Reap,
Lithic, Kulipa…) found Immersve the only one with a public sandbox on Polygon Amoy. A spike on
2026-11-14 ([docs/providers/immersve.md](../providers/immersve.md)) showed the published sandbox
API keys are disabled, but wallet (SIWE) login, Immersve-conducted KYC, card issuing, card details,
PIN, freeze and the payment simulator all work.

## Options considered
1. **Immersve public sandbox, wallet login per user** — works today, no sales contact. Each user
   signs a login message once; KYC needs a real face scan; shared sandbox that can be revoked.
2. **Wait for a private Immersve sandbox** — API keys, auto-approved KYC by API, Amoy funding.
   Unknown lead time.
3. **Wirex / Rain / others** — credentials only after onboarding; Wirex sandbox is on Base Sepolia.

## Decision
Build the card on **Immersve's public sandbox**, authenticating as each cardholder with their Privy
wallet (SIWE) and using **Immersve-conducted KYC**. All Immersve specifics live behind a card-provider
module so that a private sandbox (or another provider) is a configuration change.

## Consequences
- Every user does Immersve's ID + face-scan check once before getting a card.
- The server stores each user's Immersve refresh token (encrypted); it is a credential.
- If Immersve revokes the public client application, the card stops working until we get our own.
- Only virtual cards; one per user. No Apple/Google Pay in test mode.
- Revisit when Immersve gives us a private sandbox, or if we move the product to Base.
