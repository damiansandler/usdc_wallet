# Mexico withdrawal stuck, failed or refunded after the deposit

Applies to Withdraw → Mexico (Transak). Spec: `specs/003-cash-out-mexico-transak/spec.md`.

## Symptoms
- The user sees "taking longer than usual" for a long time (status `sending`).
- Status `failed` with "contact support with the order number".
- Status `refunded`.

## Find the withdrawal
```sql
SELECT id, user_id, status, amount, transak_order_id, deposit_tx_hash, bridge_tx_hash,
       provider_status, notice, failure_reason, created_at, updated_at
FROM mx_withdrawals WHERE id = '<id>';  -- or WHERE transak_order_id = '<order>'
```
`logs/mx-withdrawals.jsonl` has `treasury_short`, `bridge_retry`, `bridge_stuck` and
`order_closed_before_bridge` lines; `logs/transak.jsonl` has every Transak call.

## Cases
**Stuck in `sending` with `bridge_tx_hash` null and `treasury_short` in the log (testnet).**
The treasury lacks TRNSK or POL (`/admin` shows the TRNSK balance and how many withdrawals it covers). Top up (TRNSK: buy "USDC on Polygon" in the Transak staging widget
to the treasury address; POL: see [treasury-low-on-gas](treasury-low-on-gas.md)). The next read of
the withdrawal sends the TRNSK.

**Stuck in `sending` with `bridge_stuck` (testnet).** The TRNSK transfer isn't visible on chain
after 10 minutes. It is never re-sent automatically (it could still be mined). Check the hash on
Polygonscan (Amoy). If it was mined, the next read moves on. If it was truly dropped (the treasury
nonce moved past it), clear it so it is sent again:
```sql
UPDATE mx_withdrawals SET bridge_tx_hash = NULL, bridge_sent_at = NULL WHERE id = '<id>' AND status = 'sending';
```

**`failed` after the deposit (Transak failed, cancelled or expired the order).**
- Production: Transak should return the USDC to the sender; check the order in the Transak
  dashboard and with support. When Transak reports `REFUNDED` the app shows `refunded`.
- Testnet (bridge): the user's USDC is in the **treasury**. Send it back to the user's wallet
  (`user_wallet`) by hand (admin), and note it.

**`refunded`.** Production: confirm the USDC arrived back in the user's wallet. Testnet: Transak
refunds TRNSK to the treasury; return the user's USDC from the treasury by hand.

Never change a row to `cancelled` once `deposit_tx_hash` is set: money moved.
