# 0006. Mural Pay is simulated until we get sandbox access

- **Status:** accepted
- **Date:** 2026-11
- **Decided by:** PM

## Context
The goal of the prototype is to learn the Colombian payout flow (USDC → COP via Bre-B). Mural Pay is
the chosen offramp, but there is no access to its sandbox yet.

## Decision
Build the cash-out against a **simulator that mimics Mural's sandbox** (from its public OpenAPI),
behind an adapter that is the only code that knows Mural's names and formats. The simulator doesn't
"improve" the sandbox; product decisions live in the application layer. Every invented value is
marked `// UNVERIFIED` and configurable with `SIM_*`.

## Consequences
- The whole flow (screens, states, failures) can be built and tested now.
- Behavior may differ from real Mural; the open questions are listed in
  [docs/providers/mural.md](../providers/mural.md).
- Switching to real Mural means implementing `MuralOffRampProvider` over HTTP (timeout, retries,
  idempotency, logging) and running `offramp.contract.test.ts` against it.
