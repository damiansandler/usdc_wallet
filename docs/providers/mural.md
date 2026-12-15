# Mural Pay (offramp, simulated)

## What we use it for
**Cash-out to COP (Send → Bank account → Colombia):** Mural sells the user's USDC and pays Colombian
pesos via **Bre-B** (a key) or **ACH** (a bank account). Only Bre-B is in the UI.
Flow in `src/server/withdrawals/`, adapter in `src/server/offramp/`.

**Status: simulated.** There is no access to Mural's sandbox yet, so the app runs against
`SimulatedMuralApi`, which mimics the sandbox ([ADR 0006](../adr/0006-mural-simulated-until-sandbox-access.md)).
`OFFRAMP_PROVIDER=mural` (real HTTP client) is not implemented. No real pesos are delivered.

## Authentication and sandbox
- API reference (public OpenAPI): https://developers.muralpay.com/openapi/open-api-spec.json
- Credentials: not obtained yet. When they are, they go in `.env.local` / Railway through
  `src/server/config.ts`, and every call goes through a wrapper with timeout, retries,
  idempotency and logging to `logs/`.

## How the adapter is built
```
src/server/offramp/
├── types.ts           App types (OffRampProvider, Quote, PayoutRequest, own states)
├── errors.ts          App errors (QuoteExpiredError, AgreementRequiredError, …)
├── amounts.ts         Amounts without floats: cents (2 dec.) and on-chain units (6 dec.)
├── factory.ts         Picks the provider according to OFFRAMP_PROVIDER
├── index.ts           getOffRampProvider() for the app
└── mural/             The ONLY place that knows Mural names and formats
    ├── wire.ts        Mural API formats (per its public OpenAPI)
    ├── api.ts         Interface of the endpoints used + error names
    ├── mapping.ts     Mural ↔ app types translation
    ├── provider.ts    MuralOffRampProvider (same for the simulator and real HTTP)
    └── simulated/     SimulatedMuralApi: mimics the Mural sandbox
```

`OffRampProvider` offers `validateRecipientKey` (Bre-B, returns the holder), `listBanks` (ACH),
`getQuote`, `getAccount`, `createPayout`, `executePayout` and `getPayout`. The simulator adds
`simulateDeposit`.

## How the cash-out uses it
1. Validate the Bre-B key → the **registered holder** becomes the recipient (first word = first
   name, rest = last name; `recipientFromHolder`). The app never asks the user for recipient data.
2. Mural requires a `physicalAddress`: the adapter sends a generic one in Colombia
   (`DEFAULT_RECIPIENT_ADDRESS` in `mural/mapping.ts`). **UNVERIFIED** whether Mural accepts it.
3. Quote, then **create the payout before the deposit**, so provider rejections happen before
   the user moves funds.
4. The user's EIP-3009 deposit goes to the account's deposit address (in the simulator, the
   treasury). The deposit counts once the provider balance **went up** by the amount compared to
   `providerBalanceBefore` (the sandbox gives away 100 USDC, so "balance ≥ amount" would lie).
5. Execute the payout in flexible mode (it runs even if the rate changed).
6. `PENDING_IS_SUCCESS=true` (default, testnet only) shows a `pending` fiat payment as
   *Sent (sandbox)*.

## Simulator behavior
It replicates the sandbox and doesn't "improve" it:
- The account starts with **100 USDC**.
- `createPayout` leaves the request *awaiting execution* and the fiat payment *created*.
- `executePayout` deducts the amount and moves the request to *pending*. After
  `SIM_PENDING_DELAY_MS`, the request is *executed* and the fiat payment stays **pending
  forever**, because the real sandbox doesn't deliver funds.
- States are computed from timestamps when queried, without timers.
- **Idempotency:** same key + same request → same payout; same key + different request → error.
- The app's transfer id is stored in the `memo`.
- State is stored in Postgres (`sim_mural_kv`); in tests, in memory.

**Bre-B keys to force outcomes**

| Key | Outcome |
|---|---|
| `@sim-invalid` | The key is not valid |
| `@sim-fail` | The fiat payment ends `failed` |
| `@sim-refund` | Refund in progress, then refunded; the USDC returns to the account |
| `@sim-hold` | The fiat payment is held (`on_hold`) |
| `@sim-complete` | The fiat payment completes. **Not real**: only for testing screens |

**Scenarios with `SIM_SCENARIO`**

| Value | Outcome |
|---|---|
| `quote_error` | The quote returns an error (*temporarily unavailable*) |
| `quote_expired` | Strict execution throws `QuoteExpiredError`; flexible executes at the new rate |
| `tos_required` | Creating the payout throws `AgreementRequiredError` |
| `supporting_details` | Creating the payout requires a purpose and a document; resent with them, it works |

Invented values (rate, fees, minimum, quote expiry, some error names) are marked `// UNVERIFIED`
in the code and configured with `SIM_*` variables (see `.env.example`).

## Status mapping
`on_hold` and *refund in progress* stay in `executed_pending` with a notice. `refunded`,
`failed` and `canceled` move the cash-out to `failed` with the reason. If something fails
**after** the deposit, the reason says the deposit was received and needs a manual refund
(see [docs/runbooks/cash-out-failed-after-deposit.md](../runbooks/cash-out-failed-after-deposit.md)).

## Webhooks
None yet. State is advanced by querying the provider when the cash-out is read.

## How it's tested
- `tests/offramp.contract.test.ts`: the contract any provider must meet (meant to run against
  real Mural with `OFFRAMP_PROVIDER=mural`).
- `tests/simulated.scenarios.test.ts`: simulator scenarios and keys.
- `tests/mural.mapping.test.ts`: request shape, and no Mural names outside `offramp/mural/`.
- `tests/withdrawals.flow.test.ts`: the full cash-out with the simulator, a fake chain and real
  EIP-3009 signatures.

## Open questions for Mural
To answer once there is sandbox access:
- Does it require first name, last name and address on Bre-B payouts? Does it accept the name
  split from the holder and the generic address?
- Does it detect real USDC deposits sent on Amoy to the account's address, or only simulated funds?
- The `blockchain` value for Amoy (the enum only has `POLYGON`).
- Minimum amount, real fees and whether the quote expires.
- Names and shape of the errors for insufficient funds, minimum amount, supporting documentation
  and idempotency.
- When the request moves from `PENDING` to `EXECUTED`.
