# A send is stuck in `pending`

Applies to faucet drips, USDC transfers, cash-out deposits and purchase forwards.

## Symptoms
- The UI shows *Processing* or *"This is taking longer than usual…"* for minutes.
- In the database the row stays `pending` (`drips.status`, `transfers.status`,
  `withdrawals.status = 'awaiting_deposit'`, `purchases.forward_status`).

## Why it can happen
The hash is stored before broadcasting and the state is decided only against the chain
([ADR 0009](../adr/0009-never-fail-a-send-because-of-a-delay.md)). A slow or failing public RPC,
a dropped transaction or a treasury nonce gap can keep it `pending`. It is **never** marked failed
just because of a delay, so a retry can't pay twice.

## Check
1. Find the hash: in the UI (transaction link) or in the row (`tx_hash`, `depositTxHash` in
   `withdrawals.data`, `forward_tx_hash`).
2. Open it on https://amoy.polygonscan.com:
   - **Success** → the app will mark it confirmed on the next query. Open the transaction list or
     `/admin` to trigger reconciliation.
   - **Fail/reverted** → it will be marked failed on the next query; no funds moved.
   - **Not found** → see below.
3. Check the treasury has POL ([treasury-low-on-gas](treasury-low-on-gas.md)) and look at the app
   logs for RPC errors.

## If the transaction isn't found
- **Faucet drip:** marked failed after 10 minutes; the user can request again.
- **USDC transfer:** marked failed only after its authorization expired (15 min + 2 min margin)
  **and** the USDC contract confirms the nonce wasn't used. If the nonce was used, it is marked
  confirmed. Wait ~17 minutes and query it again; then the user can *Try again*.
- **Cash-out deposit:** marked failed after 10 minutes not found; no funds moved.
- **Purchase forward:** stays `delayed` for review (it is never resent automatically). Check the
  user's wallet on Polygonscan before doing anything by hand.

## Don't
- Don't resend by hand while a transaction might still be mined.
- Don't edit a row to `failed` without checking the chain (and, for transfers, the nonce).
