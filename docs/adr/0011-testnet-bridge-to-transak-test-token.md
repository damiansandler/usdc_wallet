# 0011. On testnet, the treasury bridges USDC to Transak's test token

- **Status:** accepted
- **Date:** 2026-11-14
- **Decided by:** PM (option A in the Withdraw to Mexico spec)

## Context
Transak staging lists "USDC on Polygon" as its own **Transak Test Token (TRNSK)** on Amoy
(`0x0c86A754A29714C4Fe9C6F1359fa7099eD174c0b`, 18 decimals), not Circle's Amoy USDC that our
users hold. TRNSK has no EIP-3009 (`transferWithAuthorization`) nor permit, so the user's wallet
can't move it without POL (it breaks ADR 0002). In production the real USDC on Polygon is what
Transak accepts, and it supports EIP-3009.

## Options considered
1. **Bridge in the treasury (testnet only)** — the user signs the usual EIP-3009 authorization
   to the treasury; the treasury sends the same amount of TRNSK to Transak's deposit address.
   Exercises the real Transak staging; the user experience is identical to production.
2. **Simulated Transak** — fully testable, but doesn't exercise Transak at all.
3. **Users hold TRNSK** — needs POL in user wallets and a second token in the UI.

## Decision
Option 1, behind a switch (`TRANSAK_TESTNET_BRIDGE`) that is **on only on testnet** and refused
when the chain isn't Amoy. In production the user's authorization goes straight to Transak's
deposit address and the treasury never holds the user's USDC.

## Consequences
- The treasury must keep a TRNSK stock (bought in Transak's staging widget with a test card) and
  POL for both legs. Both are checked before the user signs.
- On testnet the treasury temporarily holds the user's USDC, and Transak refunds go to the
  treasury: they must be returned to the user manually (runbook).
- Every bridged withdrawal must leave a record of USDC in and TRNSK out, so the treasury
  balance can be reconciled.
- **UNVERIFIED:** that Transak staging accepts a deposit sent from the treasury rather than the
  user's wallet. If it doesn't, revisit (option 2).
- When moving to mainnet, the switch must be off; removing the bridge code is optional.
- **Found in the first staging run (2026-11-14):** Transak staging accepts the order but never detects
  the TRNSK deposit (the order stays `AWAITING_PAYMENT_FROM_USER`). With the bridge on, the app gives
  Transak 30 seconds after our TRNSK is confirmed and then marks the withdrawal completed with the quote's
  amounts, labelled "testnet" on screen, in the PDF and in the activity (`testnetAssumed`, PM decision).
  Without the bridge (production) this never applies. The Transak order stays open on Transak's side
  and blocks the user's next sale until it is cancelled in Transak's site or expires.
