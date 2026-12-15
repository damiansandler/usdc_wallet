# Product

Why this wallet exists, who it's for and what is still a guess. The rules and limits of each flow
are in [business.md](business.md). The [project page](https://damiansandler.com/projects/stablecoin-platform)
has the longer version and the roadmap.

## The question
Can stablecoins make sending money from the United States to Latin America faster, simpler and
cheaper, in an app that feels like any other payments app?

## The problem
- Moving dollars across borders is still slow, expensive and complicated.
- Stablecoins can help, but most crypto wallets are built for people who already use crypto: long
  addresses, networks to choose, and often a second currency just to pay the network fee.

## Who it's for
Three possible groups. They are exploratory and still need customer research.

| Who | What they need | What they use today | What hurts |
|---|---|---|---|
| People sending money home from the US | Send it quickly and cheaply | Remittance apps, bank wires | Fees and exchange rates, days to arrive |
| People earning in dollars abroad | Receive and keep dollars, cash out when needed | Bank transfers, freelancer platforms | Expensive withdrawals, few ways to hold dollars |
| People who want to hold dollars | Protect savings from their local currency | Foreign bank accounts, exchange apps | Hard to open, paperwork, minimums |

## What the product bets on
- **Hide the blockchain.** You sign in with an email, send to an email and never see a network fee
  ([ADR 0004](adr/0004-usdc-transfers-only-to-registered-users-by-email.md),
  [ADR 0002](adr/0002-treasury-sponsors-gas-with-eip-3009.md)).
- **One balance for everything.** The same dollars can be sent, withdrawn or spent with a card.
- **Show the cost before charging.** The app adds no fee of its own; users see what the providers
  charge and then decide ([ADR 0008](adr/0008-limits-and-no-own-fees.md)).

## What is still an assumption
- People would use a product built on stablecoins if they never had to deal with addresses, seed
  phrases or network fees.
- The link to crypto makes people distrust a product that could be useful to them.
- People sending money care about how much arrives, how fast and how reliably, not about the
  technology behind it.
- People in Latin America want to hold and spend dollars, not only receive them.

## Where stablecoins don't help
Getting money in and out. Cards, bank accounts and local payments still depend on local providers,
with their fees and their coverage. Adding 10 USDC with a card costs 11.27 USD in Coinflow's
sandbox ([coinflow.md](providers/coinflow.md)), and that is before the conversion to pesos. Those
aren't negotiated prices, but "cheaper" is not proven.

## How to tell if it works
**Main metric: first transfer completed.** Of the people who sign up, how many add money and get
the pesos to arrive.

It isn't measured yet. The events it needs, `Deposit Completed` and `Cash Out Completed`, are
defined in the [tracking plan](analytics/tracking-plan.html), but they aren't in the code
([ADR 0015](adr/0015-product-analytics-amplitude.md)). Today it couldn't say much anyway: payouts to
Colombia are simulated, and every demo visitor shares one account.
