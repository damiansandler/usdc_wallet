# Coinflow

## What we use it for
**Add funds:** the user pays with a card on Coinflow's hosted screen (iframe) and receives
USDC. Code in `src/server/providers/coinflow/` (adapter) and `src/server/purchases/` (flow).

## Authentication and sandbox
- API: `https://api-sandbox.coinflow.cash` (production: `https://api.coinflow.cash`).
- Dashboard: https://sandbox-merchant.coinflow.cash
- `Authorization: <API key>` header on every server call.
- Variables: `COINFLOW_API_KEY`, `COINFLOW_MERCHANT_ID`, `COINFLOW_WEBHOOK_KEY`, `COINFLOW_ENV`.

## Endpoints we use
| Use | Endpoint |
|---|---|
| Totals with fees | `POST /api/checkout/totals/{merchantId}` (headers `x-coinflow-auth-wallet`, `x-coinflow-auth-blockchain: polygon`) |
| Payment link | `POST /api/checkout/link` with `blockchain: polygon`, `settlementType: USDC`, `allowedPaymentMethods: ["card"]`, `webhookInfo.purchaseId`, `idempotencyKey`, `expiresIn`, `chargebackProtectionData` |
| Payment by id | `GET /api/merchant/payments/{paymentId}` (status in `cardInfo.status`, hash in `signature`, amount in `totals.subtotal.cents`) |
| Recent payments | `GET /api/merchant/payments?since=&until=&page=&limit=` (list) |

## Learnings from testing (sandbox, November 2026)
- **`destinationAuthKey` and `destination` are disabled** on our account ("destinationAuthKey is disabled for this merchant"). That's why Coinflow settles into the account's address (the treasury) and the app forwards to the user. It's a permission Coinflow turns on; there is no dashboard setting.
- **`chargebackProtectionData` is required** to pay with a card, even if the dashboard shows protection as "not enabled". We send `{ productName: "USDC", productType: "cryptoOnramp", quantity: 1, partnerId: "test" }` (the production `partnerId` comes from Coinflow).
- **In the webhook, `data.signature` may NOT be a transaction hash** (a UUID arrived). The real hash comes from `GET /api/merchant/payments/{id}`. The app only accepts `0x` + 64 hex values.
- The Amoy settlement came from `0xfcc779B1bc3b6C05406244107bAe04B858E7ED38`, between seconds and a few minutes after the payment.
- The payment screen notifies via `postMessage` when done; the app also reconciles by querying Coinflow.
- **Sandbox maximum per payment: 100 USD** (seen 2026-11-14: a 200 USD checkout was refused). The app
  blocks larger purchases before opening Coinflow (`PURCHASE_MAX_USDC`, default 100), so a refused
  checkout never holds daily allowance.
- **Sandbox fees:** 10 USDC → USD 11.27 (card 0.75, protection 0.48, gas 0.04); 50 USDC → USD 53.16. Roughly 4.7% + USD 0.76. These are not negotiated prices.

## Webhooks
- Dashboard: **Developers → Webhooks**. Version 3, *Authorization* header enabled, *Signing secret* = `COINFLOW_WEBHOOK_KEY`.
- URL: `https://usdcwallet-testnet.up.railway.app/api/webhooks/coinflow`.
- Subscribed events: Settled, Card Payment Authorized, Card Payment Declined, Payment Expiration, Card Payment Chargeback Opened/Won/Lost, Card Payment Suspected Fraud, Payment Pending Review, Refund.
- Verification: the `Authorization` header equals the key (constant-time comparison). Respond 200 in under 5 s; Coinflow retries for up to 36 h and may repeat events (we deduplicate by payment + event).

## Typical errors
- Card declines: grouped into 4 messages (`src/server/providers/coinflow/mapping.ts`).
- 429 (too many attempts), 423 (user blocked), 451 (verification required): own messages.

## How it's simulated in tests
Fake Coinflow in `tests/purchases.flow.test.ts` and `tests/purchases.http.test.ts`. Tests don't call the real sandbox.

## Other
- Test cards: `4242 4242 4242 4242`, CVV 123, a future date; postal code `99999` = decline.
- The checkout style is set in the dashboard (*Checkout theme*) or with the link's `theme` field.
- Dashboard **Developers → Allowed domains**: the allowed domains go there (not required in sandbox).
