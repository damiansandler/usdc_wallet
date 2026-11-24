# 0014. The app uses visual language “B · Blue hour”

- **Status:** accepted
- **Date:** 2026-11-23
- **Decided by:** PM (product)

## Context
The app worked but looked generic and “template-made”: bordered boxes everywhere, long
explanations, technical jargon (Polygon, Amoy, sandbox) and developer fonts (Geist + JetBrains Mono),
following the `design/stitch/` conventions in AGENTS.md. The PM wants it to impress — first of all to
the person using it — without changing what it does. Three directions were prototyped (A · Quiet,
B · Blue hour, C · Soft material) and then every flow in B ([spec 006](../../specs/006-ui-redesign/spec.md)).

## Options considered
1. **A · Quiet** — white, monochrome, very calm. Elegant, but forgettable and it hid Withdraw.
2. **B · Blue hour** — deep blue blocks for money moments, white calm flows. Memorable in a demo;
   needs discipline so the blue doesn't make flows heavy.
3. **C · Soft material** — tinted background, serif display, tactile card. Distinctive, but the PM
   liked it least.

## Decision
Use **B · Blue hour** as the app's visual language, with these lasting rules:
- Deep blue `#1B4E9B` for the Home balance, success screens and the card; flows are white and calm;
  Hanken Grotesk; light theme.
- No sandbox/testnet notices in the UI; no custom on-screen keypads; no bottom-sheet look.
- Success screens end on a standard fintech success screen (white, green check, amount, destination, a details card, Done; changed from the blue receipt ticket on 2026-11-23 after the PM's review); users see three plain-language progress steps.
- Desktop keeps the production structure (sidebar, account top-right, centered column, flows as pages).

## Consequences
- One visual system for every future screen; new features are designed with these tokens and patterns.
- AGENTS.md's UI convention (`design/stitch/`, Geist, slate, `#2775ca`) is replaced by this ADR.
- Hiding testnet notices relies on users knowing the app is a testnet prototype; revisit before any
  public or real-money release.
- Revisit if the brand/name changes or a dark theme is wanted.
