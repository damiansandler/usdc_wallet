# Product

From the [project page](https://damiansandler.com/projects/stablecoin-platform).

An end-to-end exploration of what it takes to design and build a financial app for cross-border
remittances and cards on stablecoin infrastructure.

The goal was to see whether stablecoin infrastructure could deliver a better value proposition:
faster, simpler and cheaper remittances, plus a foundation for value-added services such as a
multi-currency account, a US virtual account, yield, cashback and credit. All while hiding the
blockchain complexity from the user (no keys, seed phrases, wallet addresses or gas tokens), so it
feels like a normal app, not one built for crypto-savvy users.

## What it does
A dollar wallet on USDC for people who send, earn or save in dollars between the US and Latin
America. Users top up by card, hold a USDC balance, send money to their contacts' bank accounts in
Latin America, withdraw to their own accounts, and spend with a virtual card tied to their balance.

What runs today, and what is simulated, is in the [README](../README.md#features).

## The problem
- Moving dollars across borders is still slow, expensive and complicated.
- Stablecoins offer a faster, cheaper alternative and access to digital dollars, but using them
  remains difficult for everyday users.
- Most crypto wallets require technical knowledge and expose users to unfamiliar concepts like wallet
  addresses and gas fees, which makes simple financial activities unnecessarily complex.
- Even the association with crypto can create uncertainty and distrust.

### What I observed about crypto wallets
- Most are designed for crypto-native users.
- Sending money often requires managing long wallet addresses and blockchain networks, where mistakes
  can lead to irreversible losses.
- Network fees often require holding a separate gas token, which adds friction to simple transactions.

### What I assume
- People would be more willing to use financial products powered by stablecoins if they didn't have
  to deal with wallet addresses, seed phrases or gas fees.
- The association with crypto can create distrust, even when the underlying technology offers clear
  financial benefits.
- People sending money abroad care about how much arrives, how fast and how reliably, not the
  technology behind the transfer.
- Users in Latin America may value not only moving dollars but also holding and using
  dollar-denominated balances.

## Customer segments
These segments are exploratory and need to be validated and studied in more detail through customer
research.

| Segment | Job to be done | Today's alternative | Pain |
|---|---|---|---|
| Remittance senders (US → Latin America) | Send money home quickly and cheaply | Remittance apps, bank wires | Fees and FX spreads, days to settle |
| People earning in dollars abroad | Receive and keep dollars, cash out when needed | Bank transfers, freelancer platforms | High withdrawal costs, limited access to USD accounts |
| People seeking a dollar balance | Protect savings from local currency swings | Foreign bank accounts, exchange apps | Hard access, paperwork, minimums |

## Value proposition
A faster, simpler and cheaper way to send, hold and spend dollars across borders, in an app that
feels like any other payments app, with stablecoins doing the work underneath.

## The opportunity
- Stablecoins provide a global financial infrastructure for building and delivering financial
  services, not only faster, cheaper and simpler cross-border payments.
- They make it easier to launch dollar-denominated wallets across markets without rebuilding local
  banking infrastructure from scratch.
- Non-custodial wallets can reduce custody responsibilities, regulatory complexity and certain
  licensing requirements, which enables faster international expansion.
- Once in place, these wallets become the foundation for cards, yield and credit, enabled through
  regulated partners where needed.

**Where stablecoins help:** settlement between countries, holding a dollar balance, instant transfers
between users at near-zero cost, and one balance usable across payouts, transfers and a card.

**Where traditional rails win:** the first and last mile. Getting money in and out still depends on
local providers, their fees and their coverage. The product's job is to make those edges feel like
one experience.

## Key decisions
- **Self-serve sandboxes only.** I chose providers whose sandboxes I could access with self-serve API
  keys, without a sales process. Where that wasn't possible, I built a simulator faithful to the
  provider's public API ([ADR 0006](adr/0006-mural-simulated-until-sandbox-access.md)).
- **Non-custodial by design.** Each user holds their own embedded wallet, and the platform never holds
  their keys. The one exception, temporary, is card top-ups, which pass through the treasury for a few
  seconds until direct settlement is enabled ([ADR 0003](adr/0003-coinflow-settles-into-the-treasury.md)).
- **Email instead of wallet addresses.** Users send money to a person, not a 42-character address
  ([ADR 0004](adr/0004-usdc-transfers-only-to-registered-users-by-email.md)).
- **Gasless for users.** A treasury wallet pays the network fees for every transaction the app sends
  ([ADR 0002](adr/0002-treasury-sponsors-gas-with-eip-3009.md)).
- **No fees of our own.** Users pay only provider costs, shown before they confirm
  ([ADR 0008](adr/0008-limits-and-no-own-fees.md)).
- **Sensitive data stays with regulated providers.** Card numbers and identity checks are handled in
  the providers' own interfaces. The app never stores them.

## Roadmap

| Area | Go-live | Next | Later |
|---|---|---|---|
| Platform & compliance | Identity verification and risk · Double-entry ledger · Gas sponsorship with account abstraction · Money transmitter licensing | | |
| Pay-ins | Card top-ups | USD virtual accounts | |
| Payouts | Payouts and withdrawals | Regional remittances | Cross-border bill pay & mobile top-ups |
| Cards | Virtual cards | Digital wallet support · Physical cards | |
| Balance & rewards | USDC wallet · Wallet transfers | USDC cashback | Local stablecoin wallet with FX · Earn USDC |
| AI | | AI Financial Companion | AI Financial Companion: financing guidance |
| Credit & lending | | | Send Now, Pay Later · Borrow in local currency |
