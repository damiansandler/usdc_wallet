# How AI agents built this

A product manager directed Claude Code agents through every feature. The process is in the repo, so
each step below links to the file it left behind.

## The cycle

| Step | What happens | Where it stays |
|---|---|---|
| [`/spec`](../.claude/commands/spec.md) | The agent interviews the PM one question at a time, then writes the spec and, if there are screens, a clickable prototype. Nothing is built until the PM approves it. | `specs/NNN-name/spec.md` |
| [`/build`](../.claude/commands/build.md) | The agent plans small tasks and builds them without interruptions, test first. Small doubts are decided and written down with their cost if wrong. | `tasks.md`, `decisions.md` |
| [Refuter](../.claude/agents/refuter.md) | A second agent tries to prove that the task does **not** meet its criteria. It can't edit the code. | Findings in `decisions.md` |
| [Stop hook](../.claude/hooks/stop-tests.sh) | The agent can't end a build while the tests fail. | — |
| [`/deploy`](../.claude/commands/deploy.md) | Every check runs again before anything is published. | Git history |

The rules every agent works under are in [AGENTS.md](../AGENTS.md). Decisions that outlive a feature
go to [docs/adr/](adr/).

## One case: the payment that could go out twice

**The approved spec** for sending USDC ([002](../specs/002-send-usdc/spec.md)) used the same rule as the test
faucet: if the network doesn't show a transfer after 10 minutes, mark it as failed. The first version did
exactly that.

**The refuter's finding:** the user's signature was valid for 15 minutes. A transfer marked as failed at
minute 10 could still go through, and by then the user could have sent the money again.

**The fix:** the spec and the code changed. A missing transfer fails only when its signature has expired
*and* the USDC contract confirms it was never used. The trade-off is written next to the ruling: a transfer
that was really lost takes up to 17 minutes to show as failed.

**What stayed:** the ruling in [decisions.md](../specs/002-send-usdc/decisions.md), tests for each outcome in
[transfers.flow.test.ts](../tests/transfers.flow.test.ts), and a rule for every later flow in
[ADR 0009](adr/0009-never-fail-a-send-because-of-a-delay.md).

## What the process missed

In December 2026, a review of the whole repo found problems that the task-by-task reviews had let through:

| Problem | Fix |
|---|---|
| After a lost connection, confirming again could send a second cash-out to Colombia. | `8f654b8` |
| After an unclear error, a card purchase could be delivered twice. | `b9776a2` |
| A paid purchase stopped being followed after 24 hours. | `e873131` |
| In the shared demo, a visitor could see who another visitor had sent money to. | `472c348` |

The first two went against rules the project had already written down. **A written rule isn't enough, and a
reviewer that sees only one task's changes misses what falls between features.** Each fix came with its own
tests.

## What people decided

The agents wrote the code, the tests and the first draft of every document. The PM chose what to build, the
providers, the limits, the visual direction and what not to do, and approved each spec before its build.
Those choices are in the [decision records](adr/README.md), each with the options that were considered.
