# Build decisions: Withdraw to Mexico (Transak)

One line per ruling: what — why — cost if wrong.

- Ruling: domain named `mx-withdrawals` (table `mx_withdrawals`, API `/api/mx-withdrawals`) — `withdrawals` is already the Colombia cash-out — renaming later touches routes and one migration.
- Ruling: no CSP change for the iframe — the app sets no Content-Security-Policy today, so `frame-src` is unrestricted — if a CSP is added later, `*.transak.com` must be allowed in `frame-src`.
- Ruling: `.env.example` not updated by the build — the permission settings block reading or writing `.env*` files — the new variables are documented in `docs/providers/transak.md` and the final summary; the PM adds them to `.env.example` / `.env.local` by hand.
- Ruling: a single `refunded` state (no `refunding`) — Transak has only `REFUNDED` and no in-progress refund status; the UI shows it as "Transak is returning your USDC" — if Transak adds an in-progress status, add the state then.
- Ruling: `TRANSAK_ENV` and `TRANSAK_TESTNET_BRIDGE` reject unknown values (refuter T1) — a typo must not silently mean staging or bridge-off — none.
- Ruling: `on_hold` may go back to `processing` — it mirrors Transak's own status (the hold is lifted); "forward-only" applies to final states (completed, refunded, failed, cancelled), which never move back except failed→refunded when Transak later returns the crypto — none.
- Ruling: a TRNSK bridge transfer the RPC can't find is never re-sent automatically (only a reverted one is) — it could still be mined and Transak would get double — the withdrawal stays "sending" with a notice and a `bridge_stuck` log line for the admin (runbook).
- Ruling: the Transak order is re-read before broadcasting the user's deposit and before the TRNSK leg (refuter T5) — an order that expired while the user was signing must not receive money — one extra Transak call per withdrawal.
- Ruling: activity ("Last transactions") lists only withdrawals whose USDC left the wallet; cancelled ones (no money moved) don't appear — same rule as the Colombia cash-out; the prototype's "Cancelled" row is not built — low.
- Ruling: the browser component `withdraw-mx.tsx` handles Transak's iframe event names (`TRANSAK_WALLET_REDIRECTION`, `TRANSAK_ORDER_CREATED`, `TRANSAK_WIDGET_CLOSE`) — they only exist client-side, in the iframe's messages; it forwards only the order id and the server re-reads the order through the adapter — none.
- Ruling: the sign screen says "to your card" without the last 4 digits — Transak only reports the card (if at all) once the order completes, so it isn't known at signing — the receipt shows them when available.
- Ruling (PM, 2026-11-14): minimum withdrawal 50 USDC instead of 10 — Transak's staging fee has a fixed ~111 MXN floor (30% of 20 USDC) — configurable with `WITHDRAW_MIN_USDC`.
- Staging run 2026-11-14: Transak staging never detected the TRNSK deposit of order 9d1f4963 (stays AWAITING_PAYMENT_FROM_USER). To check the end of the flow, the PM asked to mark withdrawal 137acb8a as completed by hand in the local dev database (final amounts = quote, card 5119). Everything before that (widget, KYC, MXN card, order check, USDC → treasury, TRNSK → Transak) ran for real. No simulator was built.
