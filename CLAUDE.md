@AGENTS.md

# Sandler Factory · usdc_wallet

A **disposable** prototype for understanding the Colombian payments flow
(MuralPay, Coinbase, Bre-B). It is not production: sandbox or testnet
credentials and fake data only.

The person directing you is not a programmer. **Talk to them in Spanish**, in
plain language, and explain each important decision in one or two sentences.

The app: a USDC wallet on Polygon Amoy (testnet) with Privy, an internal faucet,
an admin treasury view, card top-ups (Coinflow), cash-out to COP via Bre-B
(simulated Mural) and USDC transfers between users by email. Features,
definitions and architecture: @README.md

## Stack
- A single Next.js 16 project at the root (frontend and API together): React 19,
  TypeScript, Tailwind v4. The API lives in `src/app/api/`, server logic in
  `src/server/`. There are **no** separate `backend/` and `frontend/` folders.
- Database: Postgres (URL in `DATABASE_URL`). Tests with Vitest.
- Root scripts: `npm run dev`, `npm test`, `npm run lint`, `npm run build`.

## How we work
1. `/spec`: understand what to build and write `SPEC.md` (until it says "Status: approved").
2. `/build`: build what `SPEC.md` says without interruptions. Uses `TASKS.md`
   (plan) and `DECISIONS.md` (minor decisions made on its own).
3. `/debug`: investigate an error down to the root cause and fix it there.
4. `/deploy`: verify, merge the current branch into `main` and publish on Railway.
The `refuter` subagent reviews each task trying to refute the criteria.

## Current state
Before starting, read @docs/status.md: what is done, how it is configured and what is pending.

## Business context
- Before touching an integration, read `docs/providers/` (one file per provider).
- To understand the product and the flow, read `docs/business.md`.
- If a document and the code disagree, the code wins: tell me so the document gets fixed.

## Hard rules
- **Sandbox/testnet only.** Never use real credentials or read `.env` or
  `.env.local`. Variables go in `.env.local` (ignored by git); the documented
  ones are in `.env.example`.
- **Contract first:** document the endpoint in `openapi.yaml` (root) before
  implementing it; the frontend is built against that contract.
- **Secrets** only through environment variables, via a single configuration
  module (`src/server/config.ts`). Never in code, tests or logs.
- **Providers:** every HTTP call to a provider goes through a single wrapper with
  timeout and retries.
- **Idempotency:** every call that moves money carries an idempotency key;
  repeated webhooks and messages are discarded by event id. Double-send guards
  are non-negotiable.
- **Webhooks:** verify the signature before processing anything. No valid signature, discard it.
- **Amounts:** integers in the smallest unit or a decimal type. Never floating-point numbers.
- **Logging:** store in `logs/` every provider call and every webhook received
  (request, response and operation status), without secrets or real personal data.
- **States:** every operation has an explicit state and valid transitions; a
  failed step can be retried without repeating the previous ones.

### Known gaps with these rules (code that predates the template)
They are pending; don't treat them as met and don't flag them as new failures of
another task:
- `openapi.yaml` documents Add funds and Send → USDC; faucet, admin (except the
  transfer limits), activity and withdrawals are missing.
- Logging to `logs/` exists only for Coinflow; Mural is missing.
- There is no real Mural HTTP client yet (`MuralOffRampProvider` not
  implemented; the simulator is used). When written, it goes with timeout,
  retries, idempotency and logging.
- The only webhook is Coinflow's (`/api/webhooks/coinflow`); Mural has none.

## Tests
- Test first: every testable criterion in `SPEC.md` has a test that fails
  before the code is written.
- Tests don't depend on external services: providers are simulated with
  sample responses (fixtures). Exception: `tests/live/` (only with `LIVE=1`).
- Async tests: poll until the condition holds; never a single read or fixed waits.
- Never weaken, skip or delete a test to make it pass.

## Git
- Work on a `build/<name>` branch; don't merge into `main` unless asked.
- Commits in Conventional Commits format (`feat:`, `fix:`, `test:`...), one per
  logical step, with the test and its code together.
- Comments explain the why, not the what.

# Rules specific to this app

## Commands
- `npm run dev` · `npm run build` · `npm run lint` · `npm test` · `npm run db:migrate` · `npx tsc --noEmit`
- Local Postgres (Homebrew `postgresql@17`): `offramp_dev` for the app, `offramp_test` for tests.
- Before calling something done: `npx tsc --noEmit && npx eslint src tests && npm test` with no errors.

## Rules that are never broken
- **The admin account is the treasury**: `TREASURY_PRIVATE_KEY` is the key of the admin's Privy wallet. Don't generate or use another treasury wallet.
- **No secret with the `NEXT_PUBLIC_` prefix** (`PRIVY_APP_SECRET`, `TREASURY_PRIVATE_KEY`). Never read or print their values in the console or the chat.
- Everything that uses secrets goes in `src/server/` (with `import 'server-only'`) or in `src/app/api/`.
- Every API route validates the session with `requireUser` or `requireAdmin` (`src/server/auth.ts`). The admin role is decided on the server, not in the UI.
- The destination of a transfer is always the wallet Privy returns for the user, never an address sent by the client.
- The faucet is not shown to admins and the API rejects it (`403`).
- Faucet limits are checked and reserved inside `reserveDrip` (one transaction with a per-user advisory lock). Don't split the check from the insert.
- A transfer is never marked `failed` because of a timeout: the hash is computed and stored before broadcasting (`sendUsdc` → `onSigned`), and `reconcilePending` decides the final state against the chain.
- Treasury sends are serialized (`serialized` in `treasury.ts`), with the `pending` nonce read from the chain.
- USDC amounts as `bigint` with 6 decimals (`parseUnits` / `formatUnits`). Never use `number` for amounts on the server.

## Offramp (Mural)
- Mural names, statuses and formats only inside `src/server/offramp/mural/`. The rest of the app uses `src/server/offramp/types.ts`. `tests/mural.mapping.test.ts` checks this.
- The simulator is faithful to the sandbox: don't add "better" behavior to it. Product decisions go in the application layer.
- Every invented value or name carries `// UNVERIFIED` and, if it is a value, is configurable with `SIM_*`.
- Amounts with the helpers in `amounts.ts`: cents (Mural payout) and on-chain units (balances) are never mixed.
- A new test of shared behavior goes in `offramp.contract.test.ts` (no magic keys); a simulator test, in `simulated.scenarios.test.ts`.
- API reference: https://developers.muralpay.com/openapi/open-api-spec.json

## Withdrawals (src/server/withdrawals/)
- The payout is created BEFORE the deposit, so provider rejections don't leave the user's funds in limbo.
- The deposit is EIP-3009: the server builds the authorization (from = the user's Privy wallet, to = the provider's deposit address, exact amount). The client only signs; never accept destination or amount from the client.
- Every transition goes through `withLock` (flow.ts). Don't execute the payout outside `advanceLocked`.
- The deposit is confirmed by the change in the provider balance against `providerBalanceBefore`, never by "balance ≥ amount".
- `PENDING_IS_SUCCESS` lives in the application layer (`status.ts`), not in the adapter.
- The flow receives dependencies (`WithdrawalDeps`) so it can be tested without the network or Next.

## USDC transfers (src/server/transfers/)
- Recipients are looked up by email in Privy from the server; the client never sends a wallet address.
- Same EIP-3009 mechanism as withdrawals: the user signs, the treasury broadcasts and pays the gas.
- A transfer is marked `failed` for "not found on chain" only after its authorization expired and the contract confirms the nonce was not used (`authorizationState`).

## Database
- Postgres via `pg` (no ORM). Access only from `src/server/` (`db.ts`, `withdrawals/store.ts`, `transfers/store.ts`, `purchases/store.ts`, `simulated/postgres-store.ts`).
- Schema changes = new file in `db/migrations/` (`00N_name.sql`). Never edit an already-applied migration.
- No shared in-process memory state: mutual exclusion with `withAdvisoryLock` / `pg_advisory_xact_lock` (there may be several instances).
- `onSigned` callbacks are awaited before broadcasting: the hash has to be stored first.
- Tests run against `offramp_test` (global-setup migrates and empties it). Never point tests at the development database.

## Known pitfalls
- Privy exports the private key **without `0x`**; `config.treasuryKey()` normalizes it.
- `@privy-io/react-auth` needs the Solana peers installed (`@solana/kit@5`, `@solana-program/{system,token,memo}` in versions compatible with kit 5), even though we only use EVM.
- viem's default Amoy RPC (drpc) sometimes takes >10 s on `eth_sendRawTransaction`. Always use `amoyTransport()` (`src/lib/rpc.ts`).
- The public Amoy RPC rejects `eth_getLogs`: it can't be used for transfer history.
- `next.config.ts` pins `turbopack.root` because `~/Applications` has another `package-lock.json`.
- The offramp provider is a module singleton (not on `globalThis`), so hot reload doesn't leave old code in use.
- Pages use `export const instant = false` (Cache Components enabled; the UI depends on the client-side session).
- The email-code sign-in without Privy's modal (`useLoginWithEmail`) doesn't always trigger `createOnLogin`: `wallet-app.tsx` creates the wallet itself if a new user has none.

## Style
- UI in English, based on `design/stitch/` (Geist, slate, USDC blue `#2775ca`, `rounded-2xl`/`rounded-3xl` cards).
- Documentation in English. Code comments in Spanish.
- Talk to the PM in Spanish (see the top of this file).
