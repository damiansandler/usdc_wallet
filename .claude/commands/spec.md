---
description: Understand what to build and write SPEC.md (with a visual prototype if there are screens)
---
Talk to me in Spanish, in plain language.

Read CLAUDE.md and, if they exist, docs/business.md and docs/providers/.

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
`prototype/index.html`: a single file, with fake data and no backend, that
shows every screen and every state (success, error, loading) and lets me click
between them. Tell me how to open it in the browser and adjust it with my
comments until I like it.

Write SPEC.md with: goal, flow, confirmed screens (if any), acceptance
criteria (a list of verifiable things, written in product language) and out of
scope. Write SPEC.md in English.

Show it to me and wait for my "aprobado" (approved). Only then add the line
"Status: approved" at the top of SPEC.md. Don't build anything in this command.
