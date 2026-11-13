# Runbooks

Step-by-step guides for when something goes wrong. Everything here is testnet: no real money
is at stake, but the steps are the ones a production version would need.

| Runbook | Symptom |
|---|---|
| [treasury-low-on-gas.md](treasury-low-on-gas.md) | *Low gas* in `/admin`; faucet says *out of funds*; transfers say *temporarily unavailable* |
| [send-stuck-in-pending.md](send-stuck-in-pending.md) | A faucet drip, transfer or deposit stays *Processing* / `pending` for a long time |
| [cash-out-failed-after-deposit.md](cash-out-failed-after-deposit.md) | A cash-out failed with "the deposit was received and needs a manual refund" |
| [purchase-delayed.md](purchase-delayed.md) | An Add funds purchase shows *Delayed* |

## Where to look
- **Database (Railway):** project → `Postgres` service → *Data* tab (or `railway connect Postgres`).
  Tables: `drips`, `purchases`, `coinflow_webhook_events`, `withdrawals` (detail in the `data`
  JSONB column), `transfers`, `settings`, `sim_mural_kv`.
- **App logs (Railway):** `usdc_wallet` service → *Deployments* → *View logs*.
- **Provider calls:** `logs/coinflow.jsonl` (local) — every Coinflow request and webhook.
- **Chain:** https://amoy.polygonscan.com — search the transaction hash or the wallet.
