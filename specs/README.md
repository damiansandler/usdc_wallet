# Specs

One folder per feature, in the order they were built. Nothing was built until its spec was approved.

| # | Feature | What it covers | Prototype |
|---|---|---|---|
| [001](001-add-funds/spec.md) | Add money | Buy USDC with a card through Coinflow | — |
| [002](002-send-usdc/spec.md) | Send | Choose between pesos and USDC, and send USDC to another user by email | [source](002-send-usdc/prototype/index.html) |
| [003](003-cash-out-mexico-transak/spec.md) | Withdraw to Mexico | Pesos to the user's own debit card through Transak | [source](003-cash-out-mexico-transak/prototype/index.html) |
| [004](004-virtual-card-immersve/spec.md) | Virtual card | A Mastercard that spends the USDC balance, through Immersve | [source](004-virtual-card-immersve/prototype/index.html) |
| [005](005-database-audit/spec.md) | Database audit | Rules in the database that stop duplicated or corrupt operations. Only its first phases are built | — |
| [006](006-ui-redesign/spec.md) | Redesign | Every screen in the current visual style, with no change to how money moves | [screen index](006-ui-redesign/prototype/index.html) |
| [007](007-demo-login/spec.md) | Demo link | A link that opens the app signed in to a shared test account | — |

Each folder has these files, and some have extra material:

- **`spec.md`**: the problem, the flow, the rules and the acceptance criteria.
- **`tasks.md`**: the build plan, in small tasks.
- **`decisions.md`**: doubts settled during the build, each with its cost if wrong, and what the reviewer found.
- **`prototype/`**: a clickable version of the screens, when the feature has new ones. GitHub shows its source; download the file
  and open it in a browser to use it.

Specs describe what was agreed at the time, so names and details may have changed since. What exists today is in
[docs/status.md](../docs/status.md), and decisions that outlive a feature are in [docs/adr/](../docs/adr/README.md). Cash-out
to Colombia came before this process, so it has no spec of its own: see [ADR 0006](../docs/adr/0006-mural-simulated-until-sandbox-access.md).
