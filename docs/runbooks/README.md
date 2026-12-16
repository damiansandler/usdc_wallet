# Runbooks

Step-by-step guides for when something goes wrong. Everything here is testnet: no real money
is at stake, but the steps are the ones a production version would need.

| Runbook | Symptom |
|---|---|
| [treasury-low-on-gas.md](treasury-low-on-gas.md) | *Low gas* in `/admin`; faucet says *out of funds*; transfers say *temporarily unavailable* |
| [send-stuck-in-pending.md](send-stuck-in-pending.md) | A faucet drip, transfer or deposit stays *Processing* / `pending` for a long time |
| [cash-out-failed-after-deposit.md](cash-out-failed-after-deposit.md) | A cash-out failed with "the deposit was received and needs a manual refund" |
| [purchase-delayed.md](purchase-delayed.md) | An Add funds purchase shows *Delayed* |
| [card-refund-stuck.md](card-refund-stuck.md) | A card test refund stays *Refunding…*; `refund_tx_missing` in `logs/cards.jsonl` |
| [immersve-sandbox-unavailable.md](immersve-sandbox-unavailable.md) | Every card screen says *The card service is unavailable* |
| [mx-withdrawal-stuck-or-failed.md](mx-withdrawal-stuck-or-failed.md) | A Mexico withdrawal is slow, failed after the deposit, or was refunded |
| [database-backup-and-restore.md](database-backup-and-restore.md) | Before a migration on Railway: pre-flight check, backup, restore check, emergency restore |
| [ui-redesign-rollback.md](ui-redesign-rollback.md) | The direction B redesign (spec 006) must be undone: revert the merge or redeploy the `pre-redesign` tag |

## Where to look
- **Database (Railway):** project → `Postgres` service → *Data* tab (or `railway connect Postgres`).
  Tables: `drips`, `purchases`, `coinflow_webhook_events`, `withdrawals` (detail in the `data`
  JSONB column), `transfers`, `mx_withdrawals`, `settings`, `sim_mural_kv`, `card_accounts` (tokens encrypted), `card_payments`, `rate_limits` (request counters, safe to empty).
- **App logs (Railway):** `usdc_wallet` service → *Deployments* → *View logs*.
- **Provider calls:** `logs/coinflow.jsonl` and `logs/transak.jsonl` (local) — every Coinflow / Transak request;
  `logs/immersve.jsonl` — every Immersve call (no tokens or card data); `logs/cards.jsonl` — card events;
  `logs/mx-withdrawals.jsonl` for treasury alerts of Mexico withdrawals.
- **Chain:** https://amoy.polygonscan.com — search the transaction hash or the wallet.
