# 0015. Product analytics with Amplitude, following one tracking plan

- **Status:** accepted
- **Date:** 2026-11-24
- **Decided by:** PM (product) / build (technical)

## Context
The app has no product analytics: nobody can see where people drop out of Add money, Send or
Cash out, how long a flow takes, or who comes back. The PM wants funnels per flow and per country.
This is a money app: what happened to the money is decided on the server (webhooks, chain
confirmations, provider states), screens show emails, Bre-B keys, wallet addresses and card data,
and money calls are idempotent by rule. Several flows open as panels (`SheetFrame`) with no address
of their own, so page views alone can't follow them.

## Options considered
1. **A coded event for every screen and button** (the shape of an earlier plan from another product)
   — easy to read, but ~95 events, page views counted twice next to autocapture, a new event for
   every new screen, and personal data sent as properties.
2. **Autocapture only** — no code, but it can't see server outcomes (deposit completed, cash-out
   failed) or the steps inside panels, and it reads on-screen text.
3. **Amplitude with a written tracking plan** — autocapture for page views, sessions and
   attribution; a small set of coded events for decisions and money outcomes.

## Decision
Option 3. The plan is [`docs/analytics/tracking-plan.html`](../analytics/tracking-plan.html) (also
published as a page); events and properties are added there first, then in code. Its conventions
are binding, and these in particular:
- Event names are Object + past action in Title Case (`Deposit Completed`); properties are
  snake_case with the unit in the name (`amount_usdc`, `duration_seconds`).
- Money outcomes (Completed, Failed, Delayed, Cancelled) are sent **only from the server**, after the
  state changes in the database, with `insert_id` = object id + event name so retries and repeated
  webhooks are dropped.
- Every attempt carries a client-generated `flow_id`, sent with the request that creates the
  operation; server events also carry the client's `session_id`.
- `user_id` is the internal user id, never the email. No emails, names, phones, wallet
  addresses, Bre-B keys, card data, PINs or free text in any event: errors are codes from a fixed list.
- Screens are not coded: they are Amplitude custom events built on the autocaptured page view
  (`Home Viewed`, `Card Viewed`, `Activity Viewed`).
- Element-click autocapture stays off. Before Session Replay is turned on, the elements that show
  personal or card data are masked (`amp-mask` / `amp-block`).
- One Amplitude project per environment (testnet and mainnet never share a project).

## Consequences
- Funnels, time-to-complete and drop-off compare across flows, because every money flow has the
  same lifecycle, and Colombia and Mexico share the `Cash Out` events with a `corridor` property.
- Server-side tracking is extra work: calls to Amplitude's HTTP API go through the same kind of
  provider wrapper as other providers (timeout, retries, logging without personal data), and
  amounts are converted from `bigint` with `formatUnits` only inside the analytics call.
- The browser API key is public by design (it only sends events), so it may use the
  `NEXT_PUBLIC_` prefix; it still comes through `config.ts`.
- Not built yet: instrumenting starts with `/spec` using the plan.
- Revisit if event volume makes Amplitude's pricing a problem, or if another analytics tool is chosen.
