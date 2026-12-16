# 0008. Per-user limits, and no fees of our own

- **Status:** accepted
- **Date:** 2026-11
- **Decided by:** PM

## Context
The app pays gas for users (ADR [0002](0002-treasury-sponsors-gas-with-eip-3009.md)), forwards card
purchases and hands out test USDC. Without limits, one user could drain the treasury's POL or abuse
card payments. The business doesn't aim to make money yet.

## Decision
| Rule | Value | Configurable |
|---|---|---|
| Card purchase | min 5 USDC, max 100 USDC per purchase (added 2026-11-14: Coinflow sandbox limit), max 200 USDC per user in 24 h | code; per-purchase max `PURCHASE_MAX_USDC` |
| USDC transfer | min 1 USDC, max 500 USDC per user in 24 h | `TRANSFER_MIN_USDC`, `TRANSFER_MAX_USDC_PER_DAY` |
| Faucet | 0.01 USDC per request, max 1 USDC per user in 24 h, 10 s between requests | `FAUCET_*` |
| Card test payment | 0.01 to 100 USDC, max 50 per user in 24 h (added 2026-12-15): the USDC comes back with a refund, so only a count protects the treasury's gas; declined ones don't count | code |
| Fees | the app charges none; the user pays only provider costs (e.g. Coinflow's card fees), shown before paying | — |

All windows are rolling 24 h. In-progress operations count toward the limit; failed ones don't.
Unsigned/unpaid operations count only while they can still be completed. The check and the
reservation happen in one transaction with a per-user lock.

## Consequences
- Simultaneous requests can't exceed a limit.
- Abandoned operations hold allowance for a short time (15 min for transfers, up to 45 min for
  purchases).
- Transfer limits are visible in `/admin` but can only be changed with environment variables.
- If the app later charges its own fee, this ADR is superseded.
