# 0013. On testnet, the card balance mirrors the wallet's USDC

- **Status:** accepted
- **Date:** 2026-11-14
- **Decided by:** PM

## Context
Products like ether.fi show one balance: the card spends the account's USDC. Immersve supports
that ("approval-based" funding) only on Base, Arbitrum, Sei, Monad and BNB, **not on Polygon**,
where cards must be pre-funded by deposit. The public sandbox only offers simulated deposits.

## Options considered
1. **Separate card balance with Top up** — honest about how Immersve works on Polygon; a different
   experience from ether.fi.
2. **Mirror** — keep the simulated card balance equal to the wallet's on-chain USDC; a card payment
   moves the user's USDC to the treasury. Same experience as ether.fi; only possible because every
   sandbox payment starts from our own "Pay with card" button.
3. **Move to Base** for real approval-based funding — needs a private sandbox and moving the app's network.

## Decision
Option 2, **testnet only**, behind a switch (`CARD_MIRROR_ENABLED`) that must be off in production.

## Consequences
- The user sees one balance, like ether.fi.
- A test payment asks the user to sign (EIP-3009, no gas). Real card payments can't do that, so this
  **cannot go to production**: production needs approval-based funding (Base) or custodial funding.
- The treasury acts as the "merchant": it receives the USDC of test payments and sends refunds back.
- The mirror can lag behind the wallet by seconds (synced on read).
- Revisit when Immersve offers approval-based funding on Polygon or we move to Base.
