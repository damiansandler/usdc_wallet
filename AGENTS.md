<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md — USDC Wallet (Polygon Amoy)

Instructions for any coding agent working in this repository. Humans: start with
[README.md](README.md).

## Project in one paragraph
A **disposable testnet prototype** of a USDC wallet: email sign-in with Privy, card
top-ups through Coinflow, cash-out to Colombian pesos via Bre-B (simulated Mural Pay),
USDC transfers between users by email, a test faucet and an admin treasury view. It
runs on Polygon Amoy with fake money only. How it works: [ARCHITECTURE.md](ARCHITECTURE.md).
Why it works that way: [docs/adr/](docs/adr/).

## Where things are
| What | Where |
|---|---|
| How the system works (money flows, treasury and gas, auth, database) | `ARCHITECTURE.md` |
| Durable product and architecture decisions | `docs/adr/` |
| Problem, customer segments, assumptions, roadmap | `docs/product.md` |
| Product, actors, business rules, glossary | `docs/business.md` |
| What's done, configuration, pending work | `docs/status.md` |
| One file per external provider | `docs/providers/` |
| What to do when something breaks | `docs/runbooks/` |
| How the agents work here, with a real case | `docs/ai-workflow.md` |
| Product analytics: events, screens, user properties, conventions | `docs/analytics/tracking-plan.html` ([ADR 0015](docs/adr/0015-product-analytics-amplitude.md)) |
| Feature specs, build plans and build decisions | `specs/NNN-name/` (`spec.md`, `tasks.md`, `decisions.md`) |
| API contract | `openapi.yaml` |

## Stack
- A single Next.js 16 project at the root (frontend and API together): React 19,
  TypeScript, Tailwind v4. The API lives in `src/app/api/`, server logic in
  `src/server/`. There are **no** separate `backend/` and `frontend/` folders.
- Privy (`@privy-io/react-auth` client, `@privy-io/node` server), viem, Postgres via `pg`
  (no ORM, own SQL migrations), Vitest.

## Commands
- `npm run dev` (applies migrations, then starts; locally use `npm run dev -- -p 3010`)
- `npm test` · `npm run lint` · `npm run build` · `npm run db:migrate` · `npx tsc --noEmit`
- Local Postgres (Homebrew `postgresql@17`): `offramp_dev` for the app, `offramp_test` for tests.
- Before calling something done: `npx tsc --noEmit && npx eslint src tests && npm test` with no errors.

## Hard rules
- **Sandbox/testnet only.** Never use real credentials. Never read `.env` or `.env.local`
  (the permission settings block it). Variables go in `.env.local` (ignored by git); the
  documented ones are in `.env.example`.
- **Contract first:** document an endpoint in `openapi.yaml` before implementing it; the
  frontend is built against that contract.
- **Secrets** only through environment variables, via `src/server/config.ts`. Never in code,
  tests or logs. **No secret with the `NEXT_PUBLIC_` prefix.**
  (The demo account's email and code are public by decision, not secrets: [ADR 0016](docs/adr/0016-demo-account-credentials-are-public.md).)
- Everything that uses secrets goes in `src/server/` (with `import 'server-only'`) or `src/app/api/`.
- **Every API route validates the session** with `requireUser` or `requireAdmin`
  (`src/server/auth.ts`). The admin role is decided on the server, never in the UI.
- **A route that reveals something about another person** (an email's account, a key's holder) calls
  `limitRequests(user.id, 'lookup')` before looking it up (`src/server/rate-limit.ts`).
- **Destinations come from the server:** a send always goes to the wallet Privy returns for
  the user (or the recipient looked up by email). Never accept an address from the client.
  An amount the user types is validated on the server and fixed in the authorization they sign.
- **Providers:** every HTTP call to a provider goes through a single wrapper with timeout,
  retries and logging to `logs/` (request, response and operation state, without secrets or
  real personal data).
- **Idempotency:** every call that moves money carries an idempotency key (send screens get it from
  `useAttempts`: the same recipient and amount keep the same key until the result is shown,
  in the same tab and for 15 minutes after signing); repeated webhooks
  and messages are discarded by event id. Double-send guards are non-negotiable.
- **Webhooks:** verify who sent it before processing anything (the provider's signature or, as Coinflow does, its
  secret key, compared in constant time). If it doesn't check out, discard it.
- **Amounts:** USDC as `bigint` with 6 decimals (`parseUnits` / `formatUnits`); cents as
  integers. Never floating-point numbers on the server.
- **States:** every operation has an explicit state and valid transitions; a failed step can
  be retried without repeating the previous ones.
- **Never mark a send `failed` because of a timeout:** compute and store the hash before
  broadcasting (`onSigned`, awaited), then decide the final state against the chain.
- **Treasury sends are serialized** (`serialized` in `treasury.ts`) with the `pending` nonce
  read from the chain. The admin wallet is the treasury: don't create another one.

## Tests
- Test first: every testable acceptance criterion has a test that fails before the code exists.
- Tests don't depend on external services: providers are simulated with fixtures.
  Exception: `tests/live/` (only with `LIVE=1`).
- Async tests poll until the condition holds; never a single read or fixed waits.
- Tests run against `offramp_test` (global-setup migrates and empties it). Never point them at
  the development database.
- Never weaken, skip or delete a test to make it pass.

## Database
- Access only from `src/server/` (`db.ts` and the `store.ts` of each domain).
- Schema change = a new file in `db/migrations/` (`00N_name.sql`). Never edit an applied migration.
- No shared in-process state: mutual exclusion with `withAdvisoryLock` /
  `pg_advisory_xact_lock` (there may be several instances).

## Domain rules
**Faucet** — Limits are checked and reserved inside `reserveDrip` (one transaction with a
per-user advisory lock). Hidden for admins and rejected by the API (`403`).

**Offramp (Mural)**
- Mural names, statuses and formats only inside `src/server/providers/mural/`; the rest of the
  app uses `src/server/offramp/types.ts` (checked by `tests/mural.mapping.test.ts`).
- The simulator is faithful to the sandbox: no "better" behavior; product decisions go in the
  application layer. Invented values carry `// UNVERIFIED` and are configurable with `SIM_*`.
- Amounts with the helpers in `amounts.ts`: cents and on-chain units are never mixed.
- New shared-behavior tests go in `offramp.contract.test.ts`; simulator ones in
  `simulated.scenarios.test.ts`.

**Cash-outs (`src/server/co-withdrawals/`)**
- The client sends an idempotency key per attempt; repeating it returns the same cash-out, never a second payout.
- A payout with an unclear result (timeout, 5xx) stays open and is asked again; only a clear rejection fails it.
- The payout is created BEFORE the deposit. The deposit is an EIP-3009 authorization built by
  the server (from the user's Privy wallet, to the provider's deposit address, exact amount).
- Every transition goes through `withLock`; the payout runs only inside `advanceLocked`.
- The deposit is confirmed by the change in the provider balance against
  `providerBalanceBefore`, never by "balance ≥ amount". `PENDING_IS_SUCCESS` lives in `status.ts`.
- A deposit "not found on chain" fails only after its authorization expired and the contract confirms
  the nonce wasn't used, as in USDC transfers.

**Purchases (`src/server/purchases/`)** — Forward to the user only after Coinflow and the chain
agree on the exact amount and hash; a single forward per purchase (conditional `UPDATE`).
Before opening a checkout, the ones this tab left without a result are checked in Coinflow (`assertNothingPaid`).

**Demo account** — Shared by every visitor ([ADR 0016](docs/adr/0016-demo-account-credentials-are-public.md)):
anything that identifies another person (email, Bre-B key, account holder) is left out of its responses
with `isSharedAccount` (`src/server/shared-account.ts`).

**USDC transfers (`src/server/transfers/`)** — Recipients are looked up by email in Privy from
the server. A transfer is marked `failed` for "not found on chain" only after its authorization
expired and the contract confirms the nonce wasn't used (`authorizationState`).

## Known pitfalls
- Privy exports the private key **without `0x`**; `config.treasuryKey()` normalizes it.
- `@privy-io/react-auth` needs the Solana peers installed (`@solana/kit@5`,
  `@solana-program/{system,token,memo}` compatible with kit 5), even though only EVM is used.
- viem's default Amoy RPC (drpc) sometimes takes >10 s on `eth_sendRawTransaction`. Always use
  `amoyTransport()` (`src/lib/rpc.ts`).
- viem hides the node's message: `already known` arrives as "Missing or invalid parameters". Classify a
  failed send by the node's text, and only `isCertainRejection` (`src/server/tx-rejection.ts`) means it didn't go out.
- The public Amoy RPC rejects `eth_getLogs`: it can't be used for transfer history.
- `next.config.ts` pins `turbopack.root` because `~/Applications` has another `package-lock.json`.
- The offramp provider is a module singleton (not on `globalThis`), so hot reload doesn't keep old code.
- Pages use `export const instant = false` (Cache Components on; the UI depends on the client session).
- The email-code sign-in without Privy's modal (`useLoginWithEmail`) doesn't always trigger
  `createOnLogin`: `wallet-app.tsx` creates the wallet itself if a new user has none.

## Known gaps with these rules
Pending; don't treat them as met and don't flag them as new failures of another task:
- Logging to `logs/` covers Coinflow, Immersve and Transak; Mural has no HTTP client to log yet.
- There is no real Mural HTTP client yet (`MuralOffRampProvider` not implemented; the simulator
  is used). When written, it goes with timeout, retries, idempotency and logging.
- The only webhook is Coinflow's (`/api/webhooks/coinflow`).

## Conventions
- UI in English, visual language **direction B** ([ADR 0014](docs/adr/0014-visual-language-direction-b.md),
  spec 006): Hanken Grotesk; tokens in `src/app/globals.css` (`hero` #1B4E9B for money moments,
  `ink`, `muted`, `surface`…); shared pieces in `src/components/ui/` (Button, AmountInput,
  CodeInput, WaitingScreen / DoneScreen / NoticeScreen); screen logic without
  React in `src/lib/ui/` (tested). Rules checked by `tests/ui.redesign.test.ts` and
  `tests/ui.contrast.test.ts`: no sandbox/testnet notices on screen, no custom keypads, no
  bottom-sheet look, the faint gray never as small text, 44 px touch targets. Flows open in
  `SheetFrame` and end on the standard success screen (`DoneScreen`); every state uses one of four patterns (waiting,
  delayed, failed, cancelled) and a failure says whether money moved only when it is certain.
- Documentation and code comments in English; comments explain the why, not the what. (Migrations 001–008 keep
  their original Spanish comments: an applied migration is never edited.)
- If a document and the code disagree, the code wins: fix the document.
- Git: work on a `build/<name>` branch; don't merge into `main` unless asked. Conventional
  Commits (`feat:`, `fix:`, `docs:`…), one per logical step, with the test and its code together.
