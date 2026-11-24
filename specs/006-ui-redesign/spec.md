Status: approved

# 006 · UI redesign (direction B)

- **Prototype:** the design canvas, page “B · Screens” — <https://claude.ai/artifact/9LDQQ44GcJksjttZP2nD48> ([screen index](prototype/index.html))
- **Durable decisions:** [ADR 0014 — Visual language: direction B](../../docs/adr/0014-visual-language-direction-b.md) (accepted with this spec)
- **Rollback anchor:** git tag `pre-redesign` (commit `c5cf4a3`, live on Railway on 2026-11-23)

## Goal
Make the app look and feel like a polished, modern consumer fintech — clear for the person using it,
and therefore impressive for anyone who sees it (demos, recruiters). Today it works but looks generic:
bordered boxes everywhere, long explanations, technical jargon (Polygon, Amoy, sandbox), developer
fonts. The redesign changes **only how the app looks and reads**. What it does — every money flow,
limit, fee, state and provider call — stays exactly as it is.

Primary audience: **the user of the app** (people in the US today). If it is clear and pleasant for
them, it works for anyone watching a demo.

## Flow (screens in scope)
All screens behave as today; only their design changes. Each one has a confirmed design on the canvas.

1. **Sign in** — email step and 6-digit code step (mobile and desktop).
2. **Home** — with card; without a card (new user with $0, and with balance but no card); account
   menu (email, Personal, Manage wallet, Log out); refresh balance; Borrow; recent activity.
3. **Receive** — QR, address with Copy and Share, Polygon network note, test faucet.
4. **Send → USDC** — choose (search with “Send USDC to …” suggestion, recents) → recipient by email →
   amount → review → sending → sent (receipt ticket).
5. **Send → Cash (Colombia)** — country → amount + Bre-B key (verify, holder) → review → sending →
   sent (receipt ticket); delayed and failed states.
6. **Add money** — amount (presets, fees, limits) → Coinflow checkout (first time and saved card) →
   processing → added (receipt ticket).
7. **Withdraw → Mexico** — where to (Mexico, more countries soon) → amount (live quote) → your details
   (first time) → Transak (first time and returning) → confirm (order check, sign) → in progress →
   done (receipt ticket); cancelled / not completed / expired.
8. **Card** — one screen: card with Details (reveal + copy, auto-hide after 60 s), Freeze, Change PIN;
   name (inline edit), cardholder, billing address, Apple/Google Wallet (not available), card
   transactions with simulate refund; test purchase.
9. **Get your card (first time)** — intro (virtual / physical soon) → verify identity (Immersve,
   continue on phone with QR, I’ve finished, checking, rejected) → details (phone, nickname, skip) →
   PIN (or do this later) → card ready.
10. **Activity** — list with filters, grouped by day; receipt with timeline, technical details and
    Download receipt.
11. **Desktop** — production layout kept: left sidebar (Home, Card, Activity), account top-right,
    centered content column; flows open as full pages (back + title + balance, close), content in a
    centered column. Sign in is a split screen.

**Out of scope:** the admin panel (it only inherits colors and fonts).

## Confirmed screens
Every screen above is confirmed on the canvas, mobile first (390 px) plus desktop (Sign in, Home,
Send as the pattern for all flows). Some artboards switch states with *Tweaks* (processing/done,
delayed/failed, first time/returning, new/funded).

## Business rules (design rules)
1. **Visual language B**: deep blue (`#1B4E9B`) blocks for “money moments” (Home balance, success
   screens, card); white, calm flows; Hanken Grotesk; light theme. See ADR 0014.
2. **No sandbox or testnet notices** anywhere in the UI (“Testnet”, “Sandbox”, “no real pesos”,
   “Test mode”, “Test card”, “test money”). Provider iframes (Coinflow, Transak) may still show their
   own notices: we don't control them.
3. **No custom on-screen keypads**: amounts, codes and PINs use real inputs so the device keyboard opens.
4. **No bottom-sheet look**: blue blocks end in a straight edge; no rounded top corners or drag handles
   on content areas (dialogs and menus may be rounded).
5. **Success screens use the receipt ticket**: blue screen, white ticket with dashed line and side
   notches, amount on top, details below, **Done** and **Download receipt** — same template for Add
   money, Cash, USDC and Withdraw. While processing: spinner, 3 steps and **Close** (“It keeps going
   and shows in Activity”).
6. **Three user-facing progress steps**, mapped from the existing technical states (no jargon such as
   “Confirming on Polygon”); the full detail stays in the receipt's technical details.
7. **Plain language, short copy**: one line where the app used a paragraph; technical words (hash,
   network, Polygon) only inside “Technical details”.
8. **Every state that exists today keeps a design**, using one of four patterns:
   - *Waiting* (spinner + steps + Close),
   - *Delayed* (amber clock, “Taking longer than usual”),
   - *Failed* (red icon, what happened in one line, and always whether money moved: “No money was moved”),
   - *Cancelled* (grey icon, Try again / Back to home).
9. **Same numbers and limits as the app**: min/max, fees, rates and copy about them come from the
   existing API responses, never hard-coded from the prototype.
10. **Desktop keeps the production structure** and only changes the style.
11. **Language:** English only (unchanged).

## Edge cases
- **Provider iframes** (Coinflow, Transak, Immersve): their inside can't be redesigned; we design the
  frame around them. Coinflow's checkout theme can be set (dashboard *Checkout theme* or the link's
  `theme` field) to match the blue; Transak and Immersve customization is **not documented** in
  `docs/providers/`, so they stay as they are.
- **Privy signature modal** (transfers, withdrawals, card sign-in, test payments) stays; only the
  title/description/button text we already pass (`uiOptions`) may be updated.
- **Transak camera permission** (KYC selfie inside the iframe asks to open a link): out of scope; the
  first-time Transak screen shows a hint (“tap Open Link and finish in your browser”). Tracked separately.
- **Every existing error/waiting state** maps to one of the four patterns (rule 8), e.g. Coinflow
  declined/refunded/charged back/delayed; cash-out failed before or after the deposit; Mexico on
  hold/refunded/failed; USDC failed, daily limit reached, transfers temporarily unavailable; card
  test payment declined or refunded; session expired; no connection; faucet out of funds; quote
  changed before confirming.
- **User abandons halfway**: same behavior as today (operations keep going and show in Activity;
  “Close” never cancels a money movement).
- **Small screens and reduced motion**: layouts work from 360 px; animations are disabled when the
  device asks for reduced motion.

## Acceptance criteria
1. Every existing automated test passes, and the change adds no database migration and no change to
   server-side money logic (`src/server/`, `src/app/api/`), apart from passing a theme to Coinflow if used.
2. Each screen in scope, on mobile and desktop, matches its canvas design; side-by-side screenshots
   are attached to the build notes.
3. No sandbox/testnet notice appears in any screen of the app (outside provider iframes).
4. No screen shows a custom keypad: amount, code and PIN inputs open the device keyboard.
5. No content area looks like a bottom sheet (no rounded top corners or drag handle on it).
6. Add money, Cash, USDC and Withdraw end on the receipt ticket with Done and Download receipt, and
   show the waiting state with Close while processing.
7. Every state the app has today is reachable and shown with one of the four patterns, saying
   whether money moved when something fails.
8. All amounts, limits, fees and rates on screen come from the app's data (no prototype values).
9. The card section is one screen: no “Your cards” table and no separate details drawer.
10. Text contrast meets WCAG AA (4.5:1; the existing contrast test still passes), touch targets are at
    least 44 px, and animations are off with reduced motion.
11. Real testnet flows work end to end on a separate Railway environment: add funds, send USDC, cash
    to Colombia, withdraw to Mexico (if Transak responds), create the card and make a test purchase.
12. A rollback runbook exists in `docs/runbooks/` and the `pre-redesign` tag can be deployed.
13. The PM walks through the app on the test environment and approves before it goes to `main`.

## Out of scope
- The admin panel (only inherits colors and fonts).
- Any change to money flows, limits, fees, providers, states or the database.
- Redesigning inside provider iframes; hiding the Privy signature modal.
- The Transak camera-permission issue (to investigate with `/debug`).
- A new app name or logo (placeholder mark stays until decided).
- Dark mode.

## Technical notes
- **Delivery:** option A — built in stages on `build/ui-redesign` (foundations → Home & navigation →
  Sign in → Send → Add money → Withdraw → Card → Activity & receipts → desktop pass), tested on a
  separate Railway environment, merged to `main` as **one merge commit**.
- **Foundations:** design tokens in `src/app/globals.css` (Tailwind v4 `@theme`): colors (hero
  `#1B4E9B`, ink `#0C1220`, muted `#5E6676`, surface `#F3F6FB`, line `#EDF0F5`, positive `#12784A`,
  error `#B42318`, amber `#8A5A00`/`#FFF5E0`), radii, shadows, motion. Hanken Grotesk via
  `next/font/google`, replacing Geist + JetBrains Mono in `src/app/layout.tsx`.
- **Contrast:** the canvas uses `#8A92A1` for some small text; in the app, text uses `#5E6676` or
  darker (≥ 4.5:1). `#8A92A1` only for icons, disabled states and decoration. Keep
  `tests/ui.contrast.test.ts` green and extend it to the new grey.
- **Shared components** (in `src/components/ui/`): Button, AmountInput (real input, live width),
  CodeInput (boxes over a hidden real input, for sign-in code and PIN), ProgressBar, StatusSteps,
  ReceiptTicket, OutcomeScreen (waiting / delayed / failed / cancelled), Row/List, CardArt, AppShell
  (mobile bottom nav / desktop sidebar).
- **Copy:** keep provider-facing behavior; strings are simplified in the components only.
- **Coinflow theme:** optional; set via the link's `theme` field (server, `src/server/purchases/`) — the
  only server touch allowed, and only if it needs no logic change.
- **Conventions to update at the end:** AGENTS.md “UI in English, based on `design/stitch/`…” → point
  to ADR 0014 and the new tokens; `docs/business.md` card wording (“Test a payment” → “Make a test
  purchase”).
- **Rollback:** tag `pre-redesign`; Railway *Redeploy* of the previous deployment; or revert the
  single merge commit. Runbook: `docs/runbooks/ui-redesign-rollback.md`.
- **Verification:** after each stage, `npx tsc --noEmit && npx eslint src tests && npm test`, then a
  visual pass in the browser (mobile 390 px and desktop 1440 px) against the canvas, plus the
  `refuter` agent on the stage.
