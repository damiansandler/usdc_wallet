# A cash-out failed after the deposit

## Symptom
A cash-out to COP is `failed` with a reason ending in *"Your deposit was received; it needs a
manual refund."* (or the fiat payment ended `failed` / `refunded` / `canceled` after executing).

## Why it happens
The user's USDC already reached the provider's deposit address, but the payout couldn't be
executed or the fiat payment failed. The app doesn't refund automatically.

A timeout or a provider outage doesn't end here: the cash-out stays open with the notice *"Waiting for the
provider to confirm the payout"* and the next read asks the provider again.

## Today (simulated Mural)
The deposit address is the **treasury**, so the user's USDC is in the treasury.
1. Find the cash-out: `withdrawals` table, `status = 'failed'`; in `data`: `amountUsdc`,
   `walletAddress` (the user's wallet), `depositTxHash`, `failureReason`.
2. Confirm the deposit on https://amoy.polygonscan.com (`depositTxHash` → success, to the treasury).
3. Check at the provider that the payout (`providerPayoutId`) didn't go out. If it did, don't refund: the
   recipient would be paid and the user refunded.
4. Refund the exact `amountUsdc` from the treasury to `walletAddress` (for example from the admin
   account's wallet in a wallet app that can import the treasury, or with a one-off script that uses
   the treasury's `sendUsdc`). Keep the refund hash.
5. Record it: who, when, amount, deposit hash and refund hash.

## With real Mural (later)
Check the payout's status in Mural. If Mural returned the USDC to the account (refund), withdraw it
back to the user; if the funds are stuck at Mural, open a ticket with the payout id and the deposit
hash. Same record as above.

## Prevent it
The payout is created **before** the deposit precisely so most rejections happen before the user
moves funds. The remaining cases (execution or fiat failures) need an automated refund flow
before production.
