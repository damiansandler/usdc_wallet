---
description: Understand what to build and write the feature spec (with a visual prototype if there are screens)
---
Talk to me in Spanish, in plain language.

Read AGENTS.md, ARCHITECTURE.md, docs/business.md, docs/providers/ and the ADRs in docs/adr/.

Create the feature folder `specs/NNN-short-name/`, where NNN is the next number after the
highest one in `specs/` (for example `003-send-pays-with-card`). Everything for this feature
lives there.

Interview me ONE question at a time, in plain language, in this order:
1. The problem and who it is for (with concrete examples).
2. The flow, step by step.
3. The edge cases (a provider fails, a repeated webhook arrives, the user
   abandons halfway, the amount changes between the quote and the payment).
4. Two or three solution directions with their trade-offs; I choose.
5. How we'll know it works.

If something depends on how a provider behaves and it's not in docs/providers/,
tell me instead of assuming it.

If the feature has screens, before asking for my approval generate
`specs/NNN-short-name/prototype/index.html`: a single file, with fake data and no
backend, that shows every screen and every state (success, error, loading) and lets
me click between them. Tell me how to open it in the browser and adjust it with my
comments until I like it.

Write `specs/NNN-short-name/spec.md`, in English, with: goal, flow, confirmed
screens (if any), business rules, edge cases, acceptance criteria (a list of
verifiable things, written in product language), out of scope and technical notes.

If a product or architecture decision I make here is durable (it will outlive this
feature: who pays, which provider, a limit, a security rule), propose an ADR for
docs/adr/ using docs/adr/template.md and link it from the spec.

Show me the spec and wait for my "aprobado" (approved). Only then add the line
"Status: approved" at the top of the spec. Don't build anything in this command.
