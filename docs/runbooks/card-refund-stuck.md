# A card test refund is stuck in "Refunding…"

Spec 004 (virtual card, testnet only). A refund has two halves: Immersve credits the card, then the
treasury sends the USDC back to the user's wallet. The second half is retried automatically on every
read, except in one case: the treasury's transaction was broadcast but never appears on chain.

**Symptom:** the user sees *Refunding…* for more than 30 minutes; `logs/cards.jsonl` has
`refund_tx_missing` with the payment id and `txHash`.

**Why it isn't retried automatically:** re-sending blindly could pay twice if the first transaction
is mined late.

**What to do**
1. Look up the `txHash` on https://amoy.polygonscan.com. If it's there and successful, the next read
   marks the refund `refunded`: nothing to do.
2. If it's not there, check the treasury's nonce: once a later treasury transaction is confirmed with
   the same or a higher nonce, the missing one can never be mined.
3. Only then clear the hash so the app sends again (one send):
   `UPDATE card_payments SET refund_tx_hash = NULL WHERE id = '<payment id>' AND refund_status = 'refunding';`
   The next time the user opens Home or Card, the treasury sends the refund.
