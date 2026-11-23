# 006 · UI redesign — build decisions

One line per minor ruling: "Ruling: what — why — cost if wrong".

- Ruling: the design canvas is the prototype (no separate prototype/index.html app) — it already holds every screen and state, reviewed with the PM — low: the index links each screen.
- Ruling: activity wording ("Sent (sandbox)", " · testnet") is changed in `src/server/activity.ts` display strings, not in the client — it is presentation, not money logic, and keeps one source of truth — low: two strings.
- Ruling: the Receive screen keeps the one-line "Only send USDC on Polygon" note — removing it could make users lose funds sent on another network; it is not a sandbox notice — low.
- Ruling: shared pieces live in fewer files than tasks.md listed (`ui/inputs.tsx` holds AmountInput + CodeInput + TextField, `ui/outcome.tsx` holds the ticket and result screens, the mark lives in `ui/icons.tsx`); the B card face moves to T9 with the card screens — fewer files to import, same components — low.
- Ruling: minimum touch target is 44 px (IconButton default 44, `Button size="sm"` h-11, the ticket's Copy pill has a 46 px hit area); this supersedes the "40 px round buttons" in T2 — acceptance criterion 10 wins over the plan — low: 4 px larger buttons.
- Ruling: AmountInput accepts a comma as the decimal separator and keeps only the first separator (`src/lib/ui/amount.ts`, tested) — Spanish phone keyboards type "12,50", which must not become 1250 — low.
- Ruling: the faint gray is allowed as text only at ≥ 24 px (WCAG large text, 3:1), e.g. the "0" placeholder of the amount; small placeholders use the muted gray — keeps the light amount placeholder of the design while meeting contrast — low.
- Ruling: ⚠️ downloadable PDF receipts drop their sandbox notes too ("Sandbox: … no real pesos", "(testnet)", "(staging)", "(simulated)"); the footer keeps "Not a financial document" and the Mexico receipt keeps the "Transak didn't confirm this payment" note because it describes the status, not the environment — the PM asked to remove every sandbox notice and receipts are what the user downloads; display strings only, no money logic — low: four server files, text only.
- Ruling: amounts keep the text the user typed and interpret it whole: "1,000" and "$1,234.56" read as thousands, "12,50" as a decimal comma, "1.2.3" keeps the first separator — reading key by key would turn "1," into "1." before "000" arrives — low: odd mixes like "1,2.3" fall back to the first separator.
- Ruling: the on-blue contrast test fails on the old `sign-in.tsx` (white/60 labels) until T4 rewrites that screen — T4 replaces the whole file, patching it first would be thrown away — low.
