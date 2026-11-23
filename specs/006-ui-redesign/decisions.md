# 006 · UI redesign — build decisions

One line per minor ruling: "Ruling: what — why — cost if wrong".

- Ruling: the design canvas is the prototype (no separate prototype/index.html app) — it already holds every screen and state, reviewed with the PM — low: the index links each screen.
- Ruling: activity wording ("Sent (sandbox)", " · testnet") is changed in `src/server/activity.ts` display strings, not in the client — it is presentation, not money logic, and keeps one source of truth — low: two strings.
- Ruling: the Receive screen keeps the one-line "Only send USDC on Polygon" note — removing it could make users lose funds sent on another network; it is not a sandbox notice — low.
