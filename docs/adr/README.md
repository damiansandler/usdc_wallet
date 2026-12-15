# Architecture Decision Records

Durable product and architecture decisions, one per file, in the
[MADR](https://adr.github.io/madr/) style ([template](template.md)). An ADR is never deleted:
when a decision changes, a new ADR supersedes it. Minor decisions taken during a build live in
`specs/NNN-name/decisions.md`.

| # | Decision | Status |
|---|---|---|
| [0001](0001-admin-wallet-is-the-treasury.md) | The admin's Privy wallet is the treasury | accepted |
| [0002](0002-treasury-sponsors-gas-with-eip-3009.md) | The treasury sponsors all gas; users sign EIP-3009 authorizations | accepted |
| [0003](0003-coinflow-settles-into-the-treasury.md) | Coinflow settles into the treasury and the app forwards to the user | accepted |
| [0004](0004-usdc-transfers-only-to-registered-users-by-email.md) | USDC transfers go only to registered users, by email | accepted |
| [0005](0005-postgres-advisory-locks-instead-of-memory.md) | Postgres for all state, with advisory locks instead of memory | accepted |
| [0006](0006-mural-simulated-until-sandbox-access.md) | Mural Pay is simulated until sandbox access | accepted |
| [0007](0007-privy-email-login-verified-on-the-server.md) | Privy email login, identity and roles decided on the server | accepted |
| [0008](0008-limits-and-no-own-fees.md) | Per-user limits, and no fees of our own | accepted |
| [0009](0009-never-fail-a-send-because-of-a-delay.md) | Never mark a send failed because of a delay | accepted |
| [0010](0010-transak-for-withdrawals-to-mexico.md) | Withdrawals to Mexico go through Transak, to the user's own card | accepted |
| [0011](0011-testnet-bridge-to-transak-test-token.md) | On testnet, the treasury bridges USDC to Transak's test token | accepted |
| [0012](0012-immersve-card-via-wallet-login-public-sandbox.md) | Virtual cards through Immersve, logging in with each user's wallet | accepted |
| [0013](0013-testnet-card-mirrors-wallet-balance.md) | On testnet, the card balance mirrors the wallet's USDC | accepted |
| [0014](0014-visual-language-direction-b.md) | The app uses visual language “B · Blue hour” | accepted |
| [0015](0015-product-analytics-amplitude.md) | Product analytics with Amplitude, following one tracking plan | accepted |
| [0016](0016-demo-account-credentials-are-public.md) | The demo account's credentials are public | accepted |
