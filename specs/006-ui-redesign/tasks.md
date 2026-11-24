# 006 · UI redesign — tasks

Spec: [spec.md](spec.md) · Prototype: the design canvas (see [prototype/index.html](prototype/index.html)) ·
ADR: [0014](../../docs/adr/0014-visual-language-direction-b.md).

Contract order: there is no new API. The only server-side touch is display wording in
`src/server/activity.ts` (T3). Everything else is `src/app/` pages, `src/components/` and `src/app/globals.css`.
Money logic (`src/server/**` flows, `src/app/api/**`) is not modified.

Legend: ⬜ todo · ✅ done · ⚠️ done with a caveat (see notes).

Shared verification for every task: `npx tsc --noEmit && npx eslint src tests && npm test`, then a
visual pass in the browser (390 px and 1440 px) against the canvas.

---

## T1 · Foundations: tokens, font, rule tests ⬜
Covers criteria 3, 4, 5, 10 (static parts).
1. `tests/ui.redesign.test.ts` (new, written first, must fail):
   - no sandbox/testnet notice strings in `src/components/**` and `src/app/**` except `admin-app.tsx`
     (`Testnet`, `testnet`, `Sandbox`, `sandbox only`, `no real pesos`, `Test mode`, `fake money`,
     `Polygon Amoy` in user-facing strings);
   - no custom keypad component (`pin-pad.tsx` gone; no `PinPad` usage);
   - no bottom-sheet look (`rounded-t-3xl`, drag-handle bars) in user components;
   - the root layout loads Hanken Grotesk and no longer loads Geist / JetBrains Mono;
   - the redesign tokens exist in `globals.css` (`--color-hero`, `--color-ink`, `--color-muted`, …).
2. Extend `tests/ui.contrast.test.ts`: muted text never uses `#8A92A1`/`text-faint` for text
   (only icons/decoration), keep the slate-400 rule.
3. `src/app/globals.css`: Tailwind v4 `@theme` tokens (hero `#1B4E9B`, hero-deep `#0E2A57`,
   ink `#0C1220`, muted `#5E6676`, faint `#8A92A1`, surface `#F3F6FB`, tint `#EAF0FA`,
   line `#EDF0F5`, line-strong `#DCE3EE`, positive `#12784A`, positive-tint `#EAF6EF`,
   danger `#B42318`, danger-tint `#FDECEA`, amber `#8A5A00`, amber-tint `#FFF5E0`), keyframes
   (pop, draw, ring, rise, spin, pulse, shimmer, float), reduced-motion rule.
4. `src/app/layout.tsx`: Hanken Grotesk via `next/font/google`; metadata without "Amoy Testnet".
5. `src/components/ui/` primitives: `icons.tsx`, `button.tsx` (Button, IconButton),
   `progress.tsx` (ProgressBar, StatusSteps), `amount-input.tsx`, `code-input.tsx`,
   `receipt-ticket.tsx`, `outcome.tsx` (waiting / delayed / failed / cancelled / done shells),
   `card-art.tsx` (B card face), `mark.tsx` (logo mark).

## T2 · Flow frame and dialogs ⬜
Covers criteria 2, 5.
1. `src/components/sheet.tsx` `SheetFrame`: B header (back / title + subtitle / close, 40 px
   round buttons), progress bar in hero blue, straight edges, desktop = full page in a 600 px
   column with the sidebar visible (production structure). Same props.
2. `src/components/modal.tsx`: centered dialog, B radius/shadow.

## T3 · Home, shell, account menu, Receive, activity wording ⚠️ (done; side-by-side visual check pending a signed-in session)
Covers criteria 2, 3, 8.
1. `src/server/activity.ts`: display text only — status `sent_sandbox` shown as "Sent", drop the
   " · testnet" suffix (test first in a new `tests/activity.wording.test.ts`).
2. `src/components/wallet-app.tsx`: AppShell (mobile: blue hero band with mark + account pill,
   bottom tab bar Home/Card/Activity; desktop: white sidebar + account pill top-right, centered
   880 px column), BalanceCard → blue block (refresh, big balance with muted cents, Add/Send/
   Withdraw/Receive), AccountMenu (Personal badge, Manage wallet, Log out), TransactionList
   (icon tiles, status dot, grouped by day + All/Money in/Money out filters on the Activity view),
   Toast. Remove NetworkBadge from the UI.
3. Receive = ManageWalletDialog restyled as a page-like dialog: real QR (`qrcode`), grouped
   address, Copy / Share, Polygon note (kept: it prevents loss of funds), faucet row.
4. `src/components/card/card-widget.tsx`, `borrow-widget.tsx`: full-width card art / Borrow card
   (icon, APR pill, inner box); no-card state = compact “Get your virtual card” banner.

## T4 · Sign in ⚠️ (done; the code step was not seen in the browser: it needs a real email)
Covers criteria 2, 3, 4.
1. `src/components/sign-in.tsx`: mobile = blue top with floating cards + headline, white form at
   the bottom (straight edge); desktop = split screen. Email step + code step with `CodeInput`
   (real input), resend countdown, use a different email. Same Privy calls.

## T5 · Send: choose and USDC ⚠️ (done; visual check pending a signed-in session)
Covers criteria 2, 4, 6, 7, 8.
1. `src/components/send.tsx`: search with “Send USDC to …” suggestion, Cash tile (bank icon) and
   USDC tile, recents. Country picker as compact rows.
2. `src/components/send-usdc.tsx`: recipient (Find, found/not-found/self/address errors), amount
   (`AmountInput`, balance + Max, limits), review (Fee, Network fee, Arrives), status → outcome
   shells + receipt ticket.

## T6 · Send cash (Colombia) ⚠️ (done; visual check pending a signed-in session)
Covers criteria 2, 4, 6, 7, 8.
1. `src/components/cash-out.tsx`: amount + Bre-B key (verify, holder), review, status: 5 technical
   steps mapped to 3 user steps (`src/lib/ui/steps.ts`, unit-tested in `tests/ui.steps.test.ts`),
   done = receipt ticket with Download receipt; failed / delayed patterns.

## T7 · Add money ⚠️ (done; visual check pending a signed-in session)
Covers criteria 2, 4, 6, 7, 8.
1. `src/components/add-funds.tsx`: amount (presets, fees, limits), checkout frame around the
   Coinflow iframe, status (3 steps) → receipt ticket; declined / refunded / charged back / delayed.

## T8 · Withdraw to Mexico ⚠️ (done; visual check pending a signed-in session)
Covers criteria 2, 4, 6, 7, 8.
1. `src/components/withdraw-mx.tsx`: where to (rows), amount (quote loading), details form,
   Transak frame with first-time guide / returning tip, confirm (order check, Sign and withdraw,
   Cancel), in progress (3 steps) → ticket; cancelled / failed / refunded / on hold.

## T9 · Card and Get your card ⚠️ (done; visual check pending a signed-in session)
Covers criteria 2, 4, 9.
1. `src/components/card/card-section.tsx` + `card-drawer.tsx` → one screen: card with Details
   (reveal, copy, 60 s countdown), Freeze, Change PIN; name inline edit, cardholder, billing
   address, wallet note, card transactions with simulate refund; “Make a test purchase”.
2. Replace `pin-pad.tsx` with `CodeInput` (4 digits, masked).
3. `src/components/card/get-card.tsx`: intro (virtual / physical soon), verify (QR, I’ve finished,
   checking, rejected), details (skip), PIN (do this later), ready.

## T10 · Desktop pass and leftovers ⚠️ (structure checked in code and on Sign in at 1440 px; signed-in screens still need the PM session)
Covers criteria 2, 10.
1. Check every screen at 1440 px (sidebar, account, centered columns); fix spacing.
2. Admin panel only inherits tokens/font (no redesign).

## T11 · Docs, runbook, wrap-up ✅
Covers criteria 12 and conventions.
1. `docs/runbooks/ui-redesign-rollback.md`.
2. AGENTS.md UI convention → ADR 0014; `docs/business.md` card wording; `docs/status.md`.
3. Full `tsc`, `eslint`, `npm test`, `npm run build`; push the branch.

## Review fixes on T1 (refuter round 1)
- Contrast: StatusSteps pending labels and details on blue use white/85 (≥ 4.5:1 on the step box).
- Touch targets 44 px (see decisions.md); AmountInput comma handling (`src/lib/ui/amount.ts`, `tests/ui.amount.test.ts`); CodeInput focus-driven highlight, `aria-invalid`, paste without `maxLength` truncation.
- Rule tests hardened: notices as whole words (incl. "Test card", "test mode", "testnet"), receipts in `src/server/**/receipt*.ts`, more bottom-sheet patterns (top-only radii, drag handles), all 17 tokens, reduced-motion rule incl. `animation-delay`, true line numbers.

## Notes for T5–T8 (from the T1 review)
- AmountInput shows the user's own text and reports the interpreted value. A flow must not "reject" a typed amount by keeping the previous value: show an error instead, or the field and the flow can disagree.
- Criterion 2 evidence: T10 saves side-by-side screenshots (canvas vs app, 390 px and 1440 px) in `specs/006-ui-redesign/screenshots/`. Screens behind sign-in need the PM's session in the browser pane.
