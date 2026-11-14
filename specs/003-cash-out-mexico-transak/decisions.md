# Build decisions: Withdraw to Mexico (Transak)

One line per ruling: what — why — cost if wrong.

- Ruling: domain named `mx-withdrawals` (table `mx_withdrawals`, API `/api/mx-withdrawals`) — `withdrawals` is already the Colombia cash-out — renaming later touches routes and one migration.
- Ruling: no CSP change for the iframe — the app sets no Content-Security-Policy today, so `frame-src` is unrestricted — if a CSP is added later, `*.transak.com` must be allowed in `frame-src`.
- Ruling: `.env.example` not updated by the build — the permission settings block reading or writing `.env*` files — the new variables are documented in `docs/providers/transak.md` and the final summary; the PM adds them to `.env.example` / `.env.local` by hand.
