Status: approved

# SPEC: Withdraw to Mexico (USDC → MXN to the user's own debit card, via Transak)

> Previous specs: `specs/001-add-funds/spec.md` (Add funds) and `specs/002-send-usdc/spec.md` (Send).
> Clickable prototype: [`prototype/index.html`](prototype/index.html).
> Proposed ADRs: [0010](../../docs/adr/0010-transak-for-withdrawals-to-mexico.md) (Transak, own card,
> no personal data stored) and [0011](../../docs/adr/0011-testnet-bridge-to-transak-test-token.md)
> (testnet-only bridge to Transak's test token).

## Goal
Let a user **withdraw their own USDC as Mexican pesos to a debit card in their own name**.
A new **Withdraw** action sits next to Deposit / Send / Receive. It is not "Send": with
Transak the person who sells the USDC is the same person who gets paid. Paying a third
party in Mexico (the original "Send → Cash → Mexico" idea) stays out of scope, because
Transak doesn't allow it.

Example: Juan lives in Guadalajara. María (another user) sent him 100 USDC. Juan taps
**Withdraw → Mexico**, types 50, sees ≈ 815 MXN after Transak's fee, fills in his details
once, adds his BBVA debit card in Transak's screen, confirms, signs in the app (no gas)
and gets the pesos on his card.

Everything on **testnet** (Polygon Amoy, Transak staging): no real money.

## How the money moves
**Production (target):** the user signs an EIP-3009 authorization for their own USDC, **to the
deposit address Transak gives for that order, for the exact amount of the order**. The treasury
broadcasts it and pays the gas (ADR 0002). Transak sells the USDC and pays the user's card. The
treasury never holds the user's USDC.

**Testnet (PM decision: option A, real Transak staging + bridge):** Transak staging does not
recognize Circle's USDC on Amoy; for "USDC on Polygon" it only reconciles its own
**Transak Test Token (TRNSK)** (`0x0c86A754A29714C4Fe9C6F1359fa7099eD174c0b`, 18 decimals, no
EIP-3009). So, only on testnet:
1. The user signs the same EIP-3009 authorization, but **to the treasury** (same amount, in USDC).
2. Once that transfer is confirmed, the treasury sends the **same amount in TRNSK** to Transak's
   deposit address (a normal ERC-20 `transfer`, treasury pays gas).

For the user it looks identical. The bridge is behind a configuration switch that is **on
only on testnet** and must be off in production (ADR 0011). The treasury needs a TRNSK stock
(obtained by buying TRNSK in the Transak staging widget with a test card).

## Flow
1. **Home:** a fourth button, **Withdraw**, next to Deposit / Send / Receive.
2. **Choose where:** Mexico 🇲🇽 *"Mexican pesos to a debit card in your name · via Transak"*.
   "More countries — Soon" below. If the user already has a withdrawal in progress, a notice
   links to it and Mexico is disabled until it finishes.
3. **Amount (in our app):** the user types USDC (with *Max*). The app checks balance, minimum and
   the 24 h maximum, and shows Transak's quote: rate, Transak fee, "network fee: free", and
   **"You receive (approx.)"** in MXN, plus a note that the final peso amount is set by Transak
   when it receives the USDC. A notice explains that Transak pays **your own** Mexican debit
   card and asks to verify identity the first time.
4. **Your details (in our app, only when needed):** first name(s), last name(s), mobile
   (+52, 10 digits), date of birth (18+), street and number, neighborhood (optional), city,
   state (list of the 32), postal code (5 digits); email comes from the account and country is
   fixed to Mexico. Invalid fields are highlighted and block continuing. The app sends these to
   Transak so the user doesn't type them again there; they are **not stored** by the app
   (see Business rules).
5. **Transak's screen (embedded, Transak's own UI)** opens with the amount, currency, network,
   payout method (card) and the user's email and details pre-filled, and the amount **locked**.
   First time: the user enters the email code Transak sends, confirms the details, adds their
   debit card, and confirms the sale. Returning users usually go straight to confirm.
   Closing it → *Withdrawal cancelled — no money was moved.*
6. **Sign (in our app):** *"Confirm withdrawal: 50.00 USDC ≈ 815.97 MXN to Visa •••• 1519"* with
   the Transak order number, rate and fees. **Sign and withdraw** (free) or **Cancel**.
7. **Progress:** *Sending your USDC → Transak is processing → Pesos sent to your card*. After
   2 minutes without progress: "taking longer than usual… no need to do anything". On hold at
   Transak: "Transak is reviewing the payout to your card…".
8. **Done:** *Pesos sent to your card* with the receipt: USDC withdrawn, MXN received (Transak's
   final amount), rate, Transak fee, network fee (free), card (last 4), Transak order, on-chain
   transaction, date. Download receipt.
9. **Transactions:** each withdrawal appears as *Withdrawal · Mexico · to Visa •••• 1519* with
   its state (In progress / Sent / Failed / Refund in progress / Cancelled — no money moved).

## Confirmed screens
The prototype ([`prototype/index.html`](prototype/index.html)) shows every screen and state,
with a panel to jump between them and switch scenarios:
1. Home with **Withdraw** · 2. Choose country · 3. Amount + quote (loading, OK, Transak
unavailable, over balance, under minimum, over the 24 h limit) · 4a. Your details (empty,
invalid, filled) · 4b. Transak's screen (mock of Transak's UI; first time vs returning) ·
5. Sign (signing, balance changed) · 6. Progress (normal, slow, on hold) · 7. Done + receipt ·
8. Failed / refund in progress · 9. Cancelled (closed Transak / didn't sign / expired) ·
10. Transactions.

The real step 4b is Transak's own screen; we only control what we pre-fill and lock.

## Business rules
- **Who:** any signed-in user who isn't the admin (admins can't withdraw, like they can't send).
- **Destination of the pesos:** a debit card **in the user's own name**, entered in Transak's
  screen.
- **Card data never touches the app (no PCI scope):** the card form is Transak's own page, loaded
  from Transak's domain inside an iframe. Card number, expiry and CVV go from the user's browser
  straight to Transak, which is the PCI-certified party. The app never renders card fields,
  never receives card data through events or APIs, and never logs it. At most it shows the
  **last 4 digits** if Transak's order response includes them (**UNVERIFIED**; if not, the
  receipt says "your card" without digits). Same model as Coinflow's checkout in Add funds.
  The widget is loaded with the single-use `widgetUrl` from `POST /api/v2/auth/session` in an
  `<iframe>` (or Transak's JS SDK, which also uses an iframe), and its domain is
  allow-listed in our Content-Security-Policy `frame-src`. Transak's **Headless Cards** ("smart
  fields" embedded in our own UI) are not an option: they are for **paying** with a card in the
  on-ramp, require the paid Whitelabel API, and don't exist for off-ramp payouts.
- **Destination of the USDC:** decided by the server from the **Transak order read on the
  server** (deposit address, amount, currency, network), never from the browser.
- **Amounts:** minimum **50 USDC** (raised from 10 by the PM on 2026-11-14 after the staging run: Transak
  charges a fixed ~111 MXN per sale, 30% of 20 USDC; Transak's own payout minimum is 185 MXN; re-checked against the
  quote). Maximum **200 USDC per user in a rolling 24 h** (PM decision, aims at Transak's light
  KYC, which covers USD 10–200 and doesn't require an ID or selfie in Mexico). Configurable.
  In-progress withdrawals count toward the limit; cancelled, expired and failed ones don't.
- **One at a time:** a user can't start a new withdrawal while another is in progress.
- **Fees:** the user pays only Transak's fee, shown before confirming. **The app adds no fee of
  its own** (ADR 0008): the Transak partner fee must be set to **0%** in the Transak dashboard
  (today it is 5%, shown as "Sandler fee"). The treasury pays the gas.
- **Personal data:** the app asks for the user's details and passes them to Transak, but **does
  not store them** (PM decision). Transak keeps them after the first order. The app may store
  only a flag that the user already completed a Transak order (no personal data), to skip the
  details screen the next time. If Transak asks again later, the user types them in Transak.
- **Identity verification (KYC):** done by Transak. In Mexico, light KYC (details only) is
  allowed for small amounts; Transak may still ask for an ID and a selfie.
- **Language:** English UI, like the rest of the app.

## Withdrawal states
| State | Meaning | Shown as |
|---|---|---|
| `created` | Amount accepted and reserved; Transak not confirmed yet | — (amount/Transak screens) |
| `awaiting_signature` | Transak order confirmed and verified on the server; waiting for the user's signature | Sign screen |
| `sending` | Authorization signed and broadcast (hash stored first); waiting for the chain (and, on testnet, the TRNSK leg) | Progress: step 1 |
| `processing` | USDC delivered to Transak; Transak is converting/paying (`PAYMENT_DONE_MARKED_BY_USER`, `PENDING_DELIVERY_FROM_TRANSAK`) | Progress: step 2 |
| `on_hold` | Transak `ON_HOLD_PENDING_DELIVERY_FROM_TRANSAK` | Progress with on-hold notice |
| `completed` | Transak `COMPLETED` | Done |
| `refunding` / `refunded` | Transak `REFUNDED` (Transak returns the crypto) | Refund in progress |
| `failed` | Transak `FAILED`, or the deposit failed with certainty (ADR 0009) | Failed |
| `cancelled` | Closed Transak, didn't sign, or the order expired **before** any money moved | Cancelled — no money moved |

Transitions go through a per-withdrawal lock; states advance when the withdrawal is read
(reconciliation on read, like the other flows). A state reached after the deposit never goes
back to `cancelled`.

## Edge cases
| # | Situation | Behavior |
|---|---|---|
| 1 | Closes Transak before confirming | Nothing moved. *Withdrawal cancelled — no money was moved*; can try again. |
| 2 | Confirms in Transak but never signs | USDC doesn't move. Transak's order expires on its own; the withdrawal becomes `cancelled`. |
| 3 | Transak doesn't answer (quote, widget link, order lookup) | *Withdrawals are temporarily unavailable. Try again in a few minutes.* Nothing moves. |
| 4 | Rate changes between quote and payment | The USDC amount is exact and fixed. The pesos may vary slightly; the UI says "approx." and the receipt shows Transak's final amount. |
| 5 | Transak fails after receiving the USDC | Show Transak's state: *refund in progress* or *failed* with the order number. Transak says it returns the crypto to the sender. On testnet the sender is the treasury (bridge), so the USDC must be returned to the user manually (runbook). |
| 6 | Transak puts the payout on hold | Progress shows the on-hold notice; never marked failed because of a delay (ADR 0009). |
| 7 | Two withdrawals at once / double tap | One withdrawal in progress per user; the signature uses a unique nonce and the hash is stored before broadcasting, so the money can't leave twice. |
| 8 | Balance changed before signing | Re-check at signing: *Insufficient balance… Nothing was moved.* |
| 9 | Under the minimum / over balance / over the 24 h limit | The amount screen blocks with the specific message. |
| 10 | The order the browser reports doesn't match (different amount, currency, network, partner order id, or not `AWAITING_PAYMENT_FROM_USER`) | Rejected; nothing is signed. The server only trusts the order it reads from Transak. |
| 11 | Treasury out of POL or (testnet) out of TRNSK | Checked **before** the user signs: *Withdrawals are temporarily unavailable.* If TRNSK runs out after the USDC arrived, the withdrawal stays `sending` with an admin alert (never failed by delay). |
| 12 | Transak expires the order while our deposit is in flight | The deposit is not repeated. Show Transak's state; the USDC/TRNSK is handled as in case 5 (refund) — **UNVERIFIED** how Transak treats late deposits. |
| 13 | Repeated or out-of-order status updates from Transak | Idempotent: each Transak status is applied once per withdrawal; states only move forward. |

## Acceptance criteria
End-to-end test on testnet (Transak staging, local app):
1. A user with **100 USDC** (received from another user) taps **Withdraw → Mexico**.
2. Types 20 USDC and sees the approximate pesos, the rate and Transak's fee, and "network fee: free".
3. The app doesn't let them continue with more than their balance, less than 50 USDC, or more
   than 200 USDC in 24 h, each with its own message.
4. The first time, the app asks for their details; invalid or missing fields are highlighted and
   block continuing. Those details are not saved in the app's database.
5. Transak's screen opens with 20 USDC locked and the email and details pre-filled; the user
   completes the email code, adds the test card and confirms.
6. Back in the app, the sign screen shows the Transak order; after signing (no POL needed) the
   balance drops **exactly 20 USDC**.
7. On Polygonscan (Amoy): 20 USDC from the user to the treasury, and 20 TRNSK from the treasury
   to Transak's deposit address for that order.
8. The order appears in the Transak dashboard and the app shows progress until **Pesos sent to
   your card** (or the USD equivalent if MXN card payouts can't be tested in staging).
9. The receipt shows USDC withdrawn, final pesos, rate, fees, card last 4, Transak order and transaction.
10. With a `+failed` email the app shows the failed state; with a `+refund` email, the refund state.
11. Closing Transak or not signing shows *no money was moved* and the balance stays the same.
12. Every withdrawal leaves a record of the USDC that entered the treasury and the TRNSK that left it.
13. A second withdrawal can't be started while one is in progress; double-tapping sign doesn't send twice.
14. Admins don't see Withdraw and the API rejects them (`403`).
15. All automated tests pass with Transak simulated (fixtures); no test calls the real Transak.

## Out of scope
- Paying **someone else** in Mexico (Send → Cash → Mexico stays *Soon*).
- SPEI / bank-account payouts (Transak only offers card payouts for MXN).
- Other countries or currencies in Withdraw (shown as *Soon*).
- Storing users' personal data, doing KYC ourselves, or collecting card data (Transak does both).
- Transak webhooks (need a support request; polling first — see Technical notes).
- A simulated Transak mode for the running app (only test fixtures). Can be added later if
  staging blocks us.
- Automatic return of refunded funds on testnet (manual, with a runbook).
- Charging our own fee.

## Technical notes (for the build)
**Transak endpoints** (staging bases: `https://api-stg.transak.com`, widget session
`https://api-gateway-stg.transak.com`). All from the backend, with `x-api-key`; tested from a
local machine on 2026-11-14:
| Use | Endpoint | Tested |
|---|---|---|
| Partner access token (7 days; rate limit 10 per 10 min — cache it) | `POST /partners/api/v2/refresh-token` (headers `x-api-key`, `api-secret`; body `{apiKey}`) | ✅ |
| Quote | `GET /api/v1/pricing/public/quotes?partnerApiKey&fiatCurrency=MXN&cryptoCurrency=USDC&isBuyOrSell=SELL&network=polygon&paymentMethod=credit_debit_card&cryptoAmount` | ✅ (returns `fiatAmount`, `totalFee`, `feeBreakdown`, `conversionPrice`) |
| Widget link (single use, expires in 5 min) | `POST /api/v2/auth/session` (headers `x-api-key`, `access-token`, `x-user-ip` = end user's IP) with `widgetParams` | ✅ |
| Order by id | `GET /partners/api/v2/order/{orderId}` (headers `x-api-key`, `access-token`) | ✅ (no orders yet) |
| Orders list (reconciliation) | `GET /partners/api/v2/orders` | ✅ |
| Currencies / countries (min/max, light KYC) | `GET /api/v2/currencies/fiat-currencies`, `/api/v2/countries` | ✅ |

**Widget parameters:** `productsAvailed=SELL`, `fiatCurrency=MXN`, `cryptoCurrencyCode=USDC`,
`network=polygon`, `cryptoAmount=<amount>` (locks it), `paymentMethod=credit_debit_card`,
`walletRedirection=true`, `partnerOrderId=<our withdrawal id>`, `partnerCustomerId=<our user
id>`, `email`, `userData` (firstName, lastName, email, mobileNumber, dob `YYYY-MM-DD`, address
{addressLine1, addressLine2, city, state, postCode, countryCode `MX`}), `referrerDomain`,
`hideMenu`. Off-ramp is **widget-only** (the Whitelabel API doesn't support off-ramp).

**Getting the order to the server:** with `walletRedirection=true` the widget emits
`TRANSAK_WALLET_REDIRECTION` (orderId, walletAddress, cryptoAmount, network, partnerOrderId…)
when the user clicks *Transfer crypto*. The browser forwards only the **orderId**; the server
reads the order with `GET /order/{id}` and checks: `isBuyOrSell=SELL`, `status=AWAITING_PAYMENT_FROM_USER`,
`partnerOrderId` = this withdrawal, `cryptoAmount` = reserved amount, `cryptoCurrency=USDC`,
`network=polygon`, `fiatCurrency=MXN`. The deposit address is the order's `walletAddress`.

**Status mapping:** Transak off-ramp statuses `AWAITING_PAYMENT_FROM_USER`,
`PAYMENT_DONE_MARKED_BY_USER`, `PENDING_DELIVERY_FROM_TRANSAK`,
`ON_HOLD_PENDING_DELIVERY_FROM_TRANSAK`, `COMPLETED`, `CANCELLED`, `FAILED`, `REFUNDED`,
`EXPIRED` → app states above. Transak names stay inside the adapter (same rule as Mural).

**Webhooks:** Transak only registers webhook URLs through a support request (and requires IP
whitelisting). Start with reconciliation on read (`GET /order/{id}`), like Mural. If added later:
`/api/webhooks/transak`, verify the `data` JWT with the partner access token before processing,
dedupe by order id + status.

**Testnet bridge:** amounts convert 6 decimals (USDC) → 18 decimals (TRNSK) exactly
(`× 10^12`); never floats. The TRNSK send goes through `sendTreasuryTx` (serialized, hash
stored first). Switch name suggestion: `TRANSAK_TESTNET_BRIDGE=true`, refused at startup if the
chain is not Amoy. Check the treasury's TRNSK and POL **before** creating the authorization.

**Code placement:** a new domain folder (e.g. `src/server/withdraw-mx/` or similar) with its
own `store.ts`, plus `src/server/offramp/transak/` as the only place that knows Transak names
and formats. Note: the existing `src/server/withdrawals/` and `/api/withdrawals` are the
**Colombia cash-out**; pick names that don't collide (decide in the build, record in
`decisions.md`). New migration for the table; no personal-data columns. All Transak HTTP
calls through one wrapper with timeout, retries and logging to `logs/` (no secrets, no personal
data). Contract first: document the new endpoints in `openapi.yaml`.

**Configuration (secrets via `config.ts`, never `NEXT_PUBLIC_`):** `TRANSAK_API_KEY`,
`TRANSAK_API_SECRET`, `TRANSAK_ENV` (staging/production), `TRANSAK_TESTNET_BRIDGE`,
`WITHDRAW_MIN_USDC=10`, `WITHDRAW_MAX_USDC_PER_DAY=200`. Add them to `.env.example`.

**Things to do outside the code:**
- Set the Transak partner fee to **0%** (Products → Sell).
- Fund the treasury with TRNSK on Amoy (buy TRNSK in the staging widget with test card
  `4024 7644 4997 1519`, 10/33, CVV 123, USD).
- Ask Transak support to whitelist the server egress IP(s) and the `referrerDomain`(s), and
  (optional) register a staging webhook URL. Railway has no static egress IP by default:
  the end-to-end test runs locally first.
- New `docs/providers/transak.md` and a runbook for "withdrawal refunded/failed after deposit".

**UNVERIFIED (confirm in the first staging test):**
- That Transak staging reconciles a TRNSK deposit coming from the **treasury**, not the user's
  wallet (the order has a `fromWalletAddress` field).
- That MXN card payouts work in staging (Transak publishes payout test cards only for USD, SGD,
  GBP); fallback: run the staging test in USD.
- That a staging user with a Mexican address passes KYC, and that light KYC applies to
  sell-to-card in MXN.
- That `userData` fully skips Transak's details form, and how often Transak asks for the email
  code again.
- How Transak handles late deposits and to which address it refunds.
- That the widget loads with `referrerDomain=localhost` and on the Railway domain without
  extra whitelisting.
- Rate variation between quote and execution.
