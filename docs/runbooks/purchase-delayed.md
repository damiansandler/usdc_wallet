# An Add funds purchase is `delayed`

## Symptom
The purchase shows *Delayed* with the Coinflow payment number. In the database:
`purchases.status = 'delayed'`, with a `notice`.

## Why it happens
Either Coinflow's USDC didn't reach the treasury within 10 minutes of `paid`, or the forward to the
user couldn't be confirmed. The app never advances money
([ADR 0003](../adr/0003-coinflow-settles-into-the-treasury.md)).

## Check
1. Find the purchase: `purchases` row (`id`, `coinflow_payment_id`, `amount`, `settle_tx_hash`,
   `forward_status`, `forward_tx_hash`, `notice`).
2. In Coinflow's dashboard (https://sandbox-merchant.coinflow.cash) open the payment: is it settled,
   and with which transaction?
3. On https://amoy.polygonscan.com check the settlement transaction to the treasury
   (`0x64Aa…eDD5`) and its amount.

## Cases
- **Settlement not sent yet** (Coinflow still processing, or its sandbox reserve has no test USDC):
  nothing to do in the app. When it arrives, the next query forwards it and the purchase becomes
  `deposited`.
- **Settlement arrived with a different amount or hash:** the app won't forward (by design); the API
  returns `held: true` and the `notice` in the database starts with `Mismatch`. Check
  with Coinflow; if the amount is right and only the hash differs, record the decision before
  forwarding by hand.
- **Forward sent but not confirmed:** follow [send-stuck-in-pending](send-stuck-in-pending.md). It is
  never resent automatically.
- **Treasury out of POL:** follow [treasury-low-on-gas](treasury-low-on-gas.md); the forward is retried
  on the next query.

## Don't
Don't forward by hand without checking the user's wallet first: the original forward may still
confirm.
