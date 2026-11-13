# 0003. Coinflow settles into the treasury and the app forwards to the user

- **Status:** accepted (forced by a provider limitation)
- **Date:** 2026-11
- **Decided by:** build, accepted by PM

## Context
For Add funds, the natural setup is for Coinflow to deliver the USDC straight to the buyer's wallet
(`destinationAuthKey` / `destination`). On our sandbox account Coinflow answers
*"destinationAuthKey is disabled for this merchant"*. Only Coinflow can enable it; there is no
dashboard setting.

## Options considered
1. **Wait for Coinflow to enable direct settlement** — blocks the feature.
2. **Settle into the treasury and forward** — works now, with extra safety checks.

## Decision
Coinflow settles every purchase into the treasury (`settlementAddresses.polygon`). The app forwards
the exact subtotal to the user's Privy wallet **only after** Coinflow and the chain agree that this
purchase's USDC arrived (same hash, exact amount, 2 confirmations). A conditional `UPDATE`
guarantees a single forward per purchase. The treasury pays the forward's gas.

## Consequences
- Money is never advanced: if the settlement doesn't arrive, the user gets nothing (`delayed`).
- The treasury briefly holds customer funds: a custody / money-transmission concern for production.
- If Coinflow enables `destinationAuthKey`, only the forwarding step changes and this ADR is
  superseded.
