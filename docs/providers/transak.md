# Transak (offramp to Mexico)

## What we use it for
**Withdraw → Mexico** ([spec](../../specs/003-cash-out-mexico-transak/spec.md),
[ADR 0010](../adr/0010-transak-for-withdrawals-to-mexico.md)): the user sells their own USDC on
Polygon and Transak pays Mexican pesos to **a debit card in the user's own name**. Transak does the
login (email code), KYC and the card form inside its own iframe; the app never sees card data.
Adapter in `src/server/providers/transak/`, flow in `src/server/mx-withdrawals/`.

Off-ramp exists **only through Transak's widget**: the Whitelabel API supports on-ramp only (and
costs USD 10,000 or a volume commitment).

## Authentication and environments
| | Staging | Production |
|---|---|---|
| API | `https://api-stg.transak.com` | `https://api.transak.com` |
| Widget session | `https://api-gateway-stg.transak.com` | `https://api-gateway.transak.com` |
| Widget | `https://global-stg.transak.com` | `https://global.transak.com` |
| Dashboard | https://dashboard.transak.com (switch environment) | same |

- Every call sends `x-api-key`. Partner APIs also send `access-token`, a JWT from
  `POST /partners/api/v2/refresh-token` (headers `x-api-key`, `api-secret`), valid 7 days, rate
  limited to 10 per 10 minutes: cached in memory and refreshed once on 401.
- Transak asks partners to call from **whitelisted static egress IPs** and to send the end user's
  IP in `x-user-ip` on the session call. Calls from a local machine worked without whitelisting
  (2026-11-14). Railway has no static egress IP by default: ask Transak support before using it
  from the deployed app.
- Sell must be enabled in the dashboard (Products → Sell). The **partner fee must be 0%** there
  (ADR 0008); the account had 5% ("Sandler fee").

### Variables (`src/server/config.ts`)
| Variable | Meaning |
|---|---|
| `TRANSAK_API_KEY`, `TRANSAK_API_SECRET` | Staging keys from Developers in the dashboard (secret: server only) |
| `TRANSAK_ENV` | `staging` (default) or `production`; anything else is an error |
| `TRANSAK_REFERRER_DOMAIN` | Domain the iframe is opened from (default `localhost`; the Railway domain when deployed) |
| `TRANSAK_TESTNET_BRIDGE` | `true` on testnet (ADR 0011); refused with `TRANSAK_ENV=production` |
| `WITHDRAW_MIN_USDC`, `WITHDRAW_MAX_USDC_PER_DAY` | Default 20 and 200 |

(The build couldn't edit `.env.example`, which the permission settings protect: add these there by hand.)

## Endpoints we use
| Use | Endpoint |
|---|---|
| Token | `POST /partners/api/v2/refresh-token` body `{ apiKey }` |
| Quote | `GET /api/v1/pricing/public/quotes?partnerApiKey&fiatCurrency=MXN&cryptoCurrency=USDC&isBuyOrSell=SELL&network=polygon&paymentMethod=credit_debit_card&cryptoAmount` → `response.fiatAmount`, `totalFee`, `feeBreakdown` |
| Widget session | `POST {gateway}/api/v2/auth/session` headers `access-token`, `x-user-ip`; body `{ widgetParams }` → `data.widgetUrl` (single use, 5 min). Not retried |
| Order | `GET /partners/api/v2/order/{orderId}` → `data` (`status`, `isBuyOrSell`, `partnerOrderId`, `cryptoAmount`, `cryptoCurrency`, `network`, `fiatCurrency`, `fiatAmount`, `totalFeeInFiat`). **Deposit address: `cryptoPaymentData.paymentAddress`** (a sell order has no `walletAddress`, verified 2026-11-14). Payout card: `cardDetails.last4` (we read nothing else of it) |
| Orders list | `GET /partners/api/v2/orders?limit=&filter[productsAvailed]=["SELL"]` (the filter value is JSON) |
| Catalog | `GET /api/v2/currencies/fiat-currencies`, `/api/v2/currencies/crypto-currencies`, `/api/v2/countries` (public) |

**Widget parameters:** `productsAvailed=SELL`, `fiatCurrency=MXN`, `cryptoCurrencyCode=USDC`,
`network=polygon`, `cryptoAmount` (locks the amount), `paymentMethod=credit_debit_card`,
`walletRedirection=true` (Transak tells the app the order instead of showing an address),
`partnerOrderId` = our withdrawal id, `partnerCustomerId` = Privy user id, `email`, `userData`
(first/last name, `+52` mobile, dob, address with `countryCode: MX`), `hideMenu`.

**Iframe events** (`message.data.event_id`, only accepted from the iframe and a `*.transak.com`
origin): `TRANSAK_WALLET_REDIRECTION` / `TRANSAK_ORDER_CREATED` (the browser forwards only the order
id; the server re-reads the order) and `TRANSAK_WIDGET_CLOSE` (cancel).

**Statuses (off-ramp)** → app: `AWAITING_PAYMENT_FROM_USER`, `PAYMENT_DONE_MARKED_BY_USER`,
`PENDING_DELIVERY_FROM_TRANSAK` → processing; `ON_HOLD_PENDING_DELIVERY_FROM_TRANSAK` → on_hold;
`COMPLETED` → completed; `FAILED` → failed; `REFUNDED` → refunded; `CANCELLED` / `EXPIRED` after the
deposit → failed (with a support note). Mapping in `mapping.ts`.

## Testnet facts (staging, November 2026)
- For "USDC on Polygon" staging reconciles only its **Transak Test Token (TRNSK)** on Amoy
  (`0x0c86A754A29714C4Fe9C6F1359fa7099eD174c0b`, 18 decimals, **no EIP-3009**), not Circle's Amoy
  USDC. Hence the testnet bridge (ADR 0011): the user's USDC goes to the treasury and the treasury
  sends the same amount of TRNSK to the order's address. Get TRNSK by buying "USDC on Polygon" in
  the staging widget with a test card, to the treasury address.
- KYC in staging is always approved. US test identity is published; Mexico allows light KYC
  (`isLightKycAllowed: true`).
- Payout test cards: the published USD one (`4024 7644 4997 1519`) is **rejected for MXN** ("Please
  select/add a valid VISA DEBIT/CREDIT card!"). **`4921 8178 4444 5119`, 10/33, CVV 000 works for MXN
  payouts** (verified 2026-11-14).
- A staging user with a Mexican address passed KYC (document + selfie were asked).
- The direct widget URL with `?apiKey=` is refused (error `T-INF-002`): only session URLs from
  `POST /api/v2/auth/session` work. A session URL created by the app loaded fine inside the iframe on `localhost`.
- Transak asks "Where are you sending funds from?" (wallet type + nickname, Travel Rule) before
  confirming a sell. Answer: *Private Wallet*. Confusing for users; ask Transak whether it can be pre-filled.
- `+failed` / `+refund` in the email force a FAILED / REFUNDED order.
- **Staging never detected our TRNSK deposits** (two runs, 20 and 50 USDC; tx confirmed to the order's
  `paymentAddress`). The app's testnet rule completes the withdrawal 30 seconds after the TRNSK confirms
  (ADR 0011). The first real check of Transak's detection is a small production run.
- Quotes seen: 50 USDC → 769.46 MXN with a 5% partner fee (≈815 MXN without it); 1 USDC ≈ 18.54 MXN.

## Webhooks
Not used. Webhook URLs are registered by Transak support (and need IP whitelisting). The app
reconciles by reading the order on every status read. If added: verify the `data` JWT with the
partner access token, dedupe by order id + status.

## Errors and logging
All calls go through `http.ts` (10 s timeout, retries only for reads on 5xx/429, log line in
`logs/transak.jsonl` with call, status, duration and response **keys**). Transak's error text is
never kept or shown (it can repeat the user's details). Errors become `unavailable`, `not_found`
or `rejected` (`MxProviderError`).

## How it's tested
- `tests/transak.mapping.test.ts`: statuses, orders, quote, widget params, no Transak names outside the adapter.
- `tests/transak.http.test.ts`: wrapper with a fake `fetch` (retries, token, no error text, logs).
- `tests/mx-withdrawals.flow.test.ts` / `.http.test.ts`: the whole flow with a fake Transak and chain.
- `tests/live/transak.live.test.ts` (`LIVE=1`): quote, widget URL and order lookup against staging.

## Open questions (confirm in the first staging run)
- Does staging reconcile a TRNSK deposit sent from the treasury instead of the user's wallet?
- Does light KYC (no document) ever apply to sell-to-card in MXN? (The first run asked for a document and selfie.)
- Can the "source wallet" (Travel Rule) screen be pre-filled for partners? It is asked on **every** sale;
  the app tells the user to choose *Private Wallet* on the amount screen.
- How long until an unpaid sell order expires? Transak allows **one open order per user**: an order the
  user confirmed but never paid blocks new withdrawals in Transak until it expires (only the paid
  Whitelabel API can cancel orders; the user can cancel it in Transak's own site → menu → Orders).
- Does `userData` fully skip Transak's details form? How often is the email code asked again?
- How Transak treats late deposits and to which address it refunds.
- Does the widget load with `referrerDomain=localhost` and on the Railway domain?
