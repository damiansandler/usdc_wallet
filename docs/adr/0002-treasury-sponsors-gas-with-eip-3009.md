# 0002. The treasury sponsors all gas; users sign EIP-3009 authorizations

- **Status:** accepted
- **Date:** 2026-11 (cash-out), confirmed for USDC transfers 2026-11-13
- **Decided by:** PM (option A in the Send → USDC spec)

## Context
Every on-chain transaction needs POL for gas. Users only hold USDC and don't have POL. Some flows
move the treasury's USDC (faucet, purchase forward); others move the user's own USDC (cash-out
deposit, transfer to another user).

## Options considered
1. **Users send directly from their wallet** — simplest on chain, but every user would need POL:
   the app would have to give it to them or ask them to get it. Worse experience, more failure points.
2. **Internal ledger in the database, no chain** — instant and free, but breaks the model (balances
   are read from the chain) and turns the app into a custodian.
3. **Gasless authorization (EIP-3009) relayed by the treasury** — Circle's USDC supports
   `transferWithAuthorization`: the user signs an off-chain message and anyone can submit it.

## Decision
Option 3. The server builds the authorization (from the user's Privy wallet, to a destination the
server decides, exact amount, 15-minute validity, random nonce). The user signs it in Privy. The
server verifies the signature and the **treasury broadcasts it, paying the gas**. For the treasury's
own USDC (faucet, forwards) it sends a normal `transfer` and also pays the gas.

## Consequences
- Users never need POL; signing costs nothing.
- The treasury never holds the user's USDC in these flows; the contract re-verifies the signature,
  so nobody can change destination or amount, and a nonce can't be reused.
- The treasury's POL is a single point of failure: if it runs out, transfers and cash-outs can't be
  broadcast (nothing moves; the user sees a "temporarily unavailable" error). `/admin` warns below
  0.05 POL. Runbook: [treasury-low-on-gas](../runbooks/treasury-low-on-gas.md).
- The app pays gas for users: per-user limits (ADR [0008](0008-limits-and-no-own-fees.md)) cap
  how much gas one user can make the treasury spend.
- The authorization reveals the destination wallet to the signer (it must, to be signed).
