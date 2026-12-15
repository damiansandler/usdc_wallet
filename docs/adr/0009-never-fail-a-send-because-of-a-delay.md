# 0009. Never mark a send failed because of a delay

- **Status:** accepted
- **Date:** 2026-11 (faucet), extended to purchases, cash-outs and transfers
- **Decided by:** build

## Context
Public Amoy RPCs are slow and sometimes don't answer. A transaction the RPC didn't confirm may still
have gone out, so calling it failed at that point could tell the user something that isn't true.

## Decision
- Every send is signed first; its **hash is stored in the database before broadcasting** (`onSigned`,
  awaited). If the hash can't be stored, the transaction isn't broadcast.
- Broadcast results are `broadcast`, `unknown` or `rejected`. Only `rejected` with certainty (a node
  validation error, or a failure before signing) marks the operation failed right away.
- Everything else stays `pending` and is reconciled against the chain when queried.
- "Not found on chain" becomes failed only when the transaction can no longer happen: for faucet
  sends after 10 minutes; for EIP-3009 sends only once the authorization expired (plus a margin)
  **and** the USDC contract's `authorizationState` confirms the nonce wasn't used.
- The UI shows "taking longer than usual, it will arrive" after 2 minutes, never "failed".

## Consequences
- A slow network never turns into a false "failed" on screen, and a retry continues the same send.
- A really dropped transfer can take ~17 minutes to show as failed.
- Runbook for stuck sends: [send-stuck-in-pending](../runbooks/send-stuck-in-pending.md).
