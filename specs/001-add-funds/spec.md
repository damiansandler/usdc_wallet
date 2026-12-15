Status: approved

# SPEC: Add funds (buying USDC with a card via Coinflow)

## Goal
Let a user **top up** their wallet by paying with a (test) credit or debit
card. The dollar payment is converted into USDC and arrives in the user's
wallet (Polygon Amoy).

**The treasury is an intermediary:** Coinflow settles the USDC into the treasury
and the app forwards it to the user. That's because the Coinflow sandbox account
doesn't have direct settlement into a third party's wallet enabled
(`destinationAuthKey`), and only Coinflow can turn that permission on. If it is
ever enabled, only the forwarding step changes and the treasury stops
intervening.

That balance is the same one **Send** (cash-out to COP) already uses: no change
to Send is needed to spend it.

Everything in **sandbox**: test cards and testnet USDC, no real money.

## Flow
1. On the home screen, the user taps **Add funds**. The button is to the left of
   **Send** and takes up a full screen, like Send.
2. On the same screen they type the USDC amount to receive (free field, minimum **5**, with
   up to 2 decimals) or tap one of the shortcuts **10**, **25** or **50**.
3. As soon as there is a valid amount, the summary computed by Coinflow appears below:
   **You get 10 USDC · Fees USD 1.27 · You pay USD 11.27**.
   - The user pays all fees and they are shown together on a single line,
     **Fees**, with an expandable breakdown (card, chargeback protection, gas,
     network and conversion, depending on what Coinflow reports).
   - There is no separate review screen: the **Pay USD 11.27** button opens the
     payment directly.
4. **Coinflow's payment screen** opens inside the app:
   - The user's email is already filled in.
   - The user enters the card and billing details, and pays.
   - Card details never go through our server.
5. **Payment approved**: *"Payment approved · Your USDC is on the way"* is shown,
   with the amount.
6. **Sending to your wallet**: when the USDC reaches the treasury, the app
   forwards it to the user. *"Sending to your wallet"* is shown.
7. **Deposited**: when the forward is confirmed on chain:
   - Green check, the **receipt** with the amount received, total paid, fees,
     transaction and date, and **Download receipt** as a PDF.
   - The home balance is updated.
8. In **Last transactions** it shows up as **Deposit · Card purchase**, with the
   USDC amount and its status.

### Purchase states
`created` → `processing` | `in_review` → `paid` → `forwarding` → `deposited`, or terminal
`failed` | `refunded` | `charged_back`, and `delayed` as a notice.

| State | Meaning | What the user sees |
|---|---|---|
| `created` | The payment link was built; the user hasn't paid yet | Nothing in *Last transactions* |
| `processing` | Coinflow is still processing the charge (for example, the card is only authorized or the payment was delayed) | *"Payment processing · Don't retry"*, with no retry button |
| `in_review` | Coinflow put the payment under anti-fraud review | *"In review · We'll let you know when it's done"* |
| `paid` | Coinflow confirmed the charge; the USDC hasn't reached the treasury yet | *Payment approved · USDC on the way* |
| `forwarding` | This purchase's USDC reached the treasury (verified with Coinflow and on chain) and the app is forwarding it | *Sending to your wallet* |
| `deposited` | The forward to the user's wallet was confirmed on chain | Green check and receipt |
| `failed` | The card was declined or the payment failed | One of 4 messages (see Errors) and "You were not charged" |
| `delayed` | 10 minutes passed since `paid` and the USDC didn't reach the treasury, or the forward couldn't be confirmed | *"Delayed"* with the Coinflow payment number |
| `refunded` | Coinflow refunded the payment after charging it | *"Refunded"* |
| `charged_back` | The cardholder disputed the payment (chargeback) | *"Charged back"* |

- `processing` and `in_review` are not failures: they don't count as `failed` and
  don't allow retrying, so nobody pays twice.
- A `delayed` purchase can still move on to `forwarding` and `deposited` if the
  USDC arrives later or the forward is confirmed.
- A `created` purchase that is never paid isn't shown and doesn't count toward the
  daily limit.
- `refunded` and `charged_back` are only recorded and shown. There is no automatic
  action on the user's balance.

### Errors
Coinflow and bank decline codes are grouped into **4 messages**:

| Message | When |
|---|---|
| **Incorrect card details** | Wrong number, CVV or expiry |
| **Insufficient funds** | Insufficient funds or card limit |
| **Contact your bank** | The bank requires authorizing the purchase (common with crypto). Steps: call the bank, authorize the payment and try again |
| **Card declined** | Any other decline, including fraud or a blocked card |

Also:
- **Too many attempts:** *"Too many attempts. Please wait a few minutes."*
- **User blocked by Coinflow:** *"Your account has been restricted."*
- **Verification required:** *"Additional verification is required."* We don't
  expect it in sandbox (see Out of scope).

## Business rules
- **Users only.** The admin account (treasury) doesn't see **Add funds** and the API
  rejects it (`403`).
- **Fixed destination:** Coinflow always settles into the treasury (configured in its
  dashboard). The forward always goes to the wallet Privy has registered for the
  user. The server builds the destination; an address sent by the browser is never
  accepted.
- **Forward only with the money received:** the app forwards only after verifying
  with Coinflow and on chain that **that** purchase's USDC reached the treasury
  (same hash and exact amount).
- **A single forward per purchase:** the database prevents a second forward, even if
  the webhook arrives repeatedly or the purchase is queried in parallel. It is only
  retried if the chain rejected the previous one with certainty (nothing moved).
- **Forward amount:** exactly the subtotal (what the user chose). The treasury pays
  the forward's gas in POL.
- **Amounts:** minimum **5 USDC** per purchase. Maximum **200 USDC per user in the
  last 24 h** (rolling window), counting what the user receives.
  - `processing`, `in_review`, `paid`, `forwarding`, `deposited` and `delayed`
    purchases count. `failed`, `created`, `refunded` and `charged_back` don't.
  - If the amount exceeds what they have left, they are told how much they can buy.
- **Fees:** the user pays all of them. What they choose is what they receive; Coinflow
  reports the total to pay before paying.
- **No floating-point amounts:** cents (USD) and USDC units (6 decimals) as
  integers.
- **Money is never advanced:** if Coinflow's USDC didn't reach the treasury, the
  app sends nothing to the user, even if the treasury has a balance.
- **Email:** the user's email is passed to Coinflow to fill in the payment screen
  (personal data shared with a third party, accepted).
- **Chargeback protection:** Coinflow's device-identification component is
  installed on every page. If the sandbox account doesn't have it enabled, it stays
  inactive without breaking payment.
- **The faucet stays the same.**

## Edge cases
- **The user closes the payment screen halfway:**
  - The purchase stays `created`.
  - If they tap **Add funds** again, a new purchase starts, unless Coinflow already has a payment
    for the one they left (then that one is shown).
- **The card is declined:** moves to `failed` with one of the 4 messages.
- **Coinflow says the payment is still processing:** moves to `processing` and no
  retry is offered.
- **Coinflow's webhook arrives repeatedly:** it is processed once (by payment id
  and event type).
- **The webhook arrives without the correct validation key:** it is discarded and
  logged.
- **The webhook mentions a payment we don't know:** it is logged and ignored.
- **A webhook is lost:** the purchase is reconciled by querying Coinflow
  (see Technical notes).
- **Less USDC than expected reaches the treasury, or with another hash:** it isn't
  forwarded. It stays `delayed` and the difference is logged.
- **The treasury has no POL for the forward's gas:** it stays `forwarding` and is
  retried when the purchase is queried; after 10 minutes `delayed` is shown.
- **The forward is slow on chain:** it isn't marked failed because of a delay;
  the hash is stored before broadcasting and checked against the chain (like the
  faucet).
- **No webhooks (local development):** the app asks Coinflow for the payment status
  and checks the chain every time the purchase is queried.
- **Coinflow without test USDC in sandbox:** the purchase stays `paid` and then
  `delayed`. This is expected behavior for this MVP.
- **Refund or chargeback after depositing:** the purchase moves to `refunded` or
  `charged_back`. The balance isn't touched.

## Acceptance criteria
1. A non-admin user sees **Add funds** to the left of **Send**, and **Receive**
   is still visible. The admin doesn't see **Add funds**.
2. They can type any amount or use the 10, 25 and 50 shortcuts. The field rejects
   amounts under 5, with more than 2 decimals, or exceeding what they have left in 24 h.
3. On the same amount screen, before paying, they see how much they get, a **Fees**
   line with an expandable breakdown, and the total to pay.
4. They pay with a Coinflow test card (for example `4242 4242 4242 4242`) without
   leaving the app.
5. With an approved card, they see *Payment approved* and, when the USDC arrives,
   the green check with the receipt. The home balance goes up by the amount bought.
6. With a declined card (postal code `99999` in sandbox), they see one of the 4
   error messages and the purchase is `failed`.
7. A purchase in `processing` or `in_review` shows its message and doesn't offer a
   retry.
8. The purchase appears in *Last transactions* as **Deposit · Card purchase**.
9. The PDF receipt can only be downloaded for `deposited` purchases.
10. The USDC bought can be used in **Send** without extra steps.
11. A call to the purchases API from the admin account responds `403`.
12. The API never accepts the destination wallet from the browser.
13. A repeated webhook doesn't change the outcome. A webhook without the correct
    validation key is discarded.
14. The app only forwards if the hash and amount that reached the treasury match
    what Coinflow reports and the chain. A purchase only moves to `deposited` when
    the forward to the user's wallet is confirmed.
15. Each purchase is forwarded only once, even if the webhook arrives repeatedly or
    it is queried in parallel.
16. If the USDC hasn't arrived 10 minutes after `paid`, the purchase shows as
    `delayed`. If it arrives later, it moves to `deposited`.
17. If the webhook is lost, the purchase still reaches its final state when
    queried.
18. Every Coinflow call and every webhook is logged in `logs/` without secrets,
    card data or personal data.
19. Tests simulate Coinflow (they don't depend on the real sandbox) and cover
    criteria 2, 5, 6, 7, 11, 12, 13, 14, 15, 16 and 17.

## Out of scope
- **Send paid by card** when the balance isn't enough. Defined later as a
  separate flow.
- Saving cards for the next purchase, and an own card form (Coinflow's hosted
  screen is used).
- 3DS verification (left off).
- Purchases view in `/admin`.
- Actions on refunds and chargebacks (only recorded), and blocking users after a
  chargeback.
- **Identity verification (KYC) and AFT data** (the payer identity Visa and
  Mastercard require for wallet top-ups). Needed before production and depends on
  which countries and users are targeted.
- Removing the **Receive** button (will be done later).
- Production with real money.

## Technical notes (for the build)
- **Integration:** payment link hosted by Coinflow (`POST /api/checkout/link`),
  embedded in an iframe.
  - Parameters: `blockchain: "polygon"` and `settlementType: "USDC"`, without
    `destinationAuthKey` (disabled on the account: the API responds
    *"destinationAuthKey is disabled for this merchant"*). Coinflow settles into
    the account's address, `settlementAddresses.polygon` = treasury.
  - The total with fees comes from `POST /api/checkout/totals/{merchantId}`.
  - User identity at Coinflow: `x-coinflow-auth-user-id` = Privy id. Coinflow
    returns it in webhooks as `rawCustomerId`.
  - Each purchase carries its id in `webhookInfo`, to identify it in webhooks.
- **Token:** Coinflow's sandbox USDC on Polygon is
  `0x41e94eb019c0762f9bfcf9fb1e58725bfb0e7582`, the same one the app uses.
- **Webhooks:**
  - Version 3, configured in the Coinflow dashboard.
  - Authentication: `Authorization` header equal to the validation key, compared
    in constant time.
  - Respond `200` in under 5 seconds and process afterwards. Coinflow retries for
    up to 36 hours and may repeat events.
  - Events: `Settled`, `Card Payment Authorized`, `Card Payment Declined`,
    `Card Payment Suspected Fraud`, `Payment Pending Review`, `Refund` and
    `Card Payment Chargeback Opened`/`Won`/`Lost`.
  - The `Refund` event carries the refund id in `data.id` and the payment id in
    `data.paymentId`.
- **Reconciliation:** when an open purchase is queried, its status is requested
  from Coinflow (`GET /api/merchant/payments/{paymentId}`). A periodic task goes
  over the last 24 h of payments to recover lost webhooks.
  - Coinflow states: `SETTLED`, `DEPOSITED` and `CHARGEBACK_WON` count as charged;
    `FAILED`, `VOIDED`, `EXPIRED`, `REFUNDED`, `CHARGEBACK` and `CHARGEBACK_LOST`
    as terminal; `AUTHORIZED` as pending.
- **Validation before forwarding:** the hash (`signature`) and the amount
  (`subtotal`) match Coinflow, and on chain there is a USDC transfer to the
  treasury for that amount, with at least 2 confirmations.
- **Forward:** uses the same treasury send as the faucet (`sendUsdc`: serialized,
  hash stored before broadcasting, reconciled against the chain). A unique
  constraint in the database (one forward row per purchase) guarantees a single send.
- **Sandbox, sample fees:** for 10 USDC, Coinflow reported a USD 11.27 total
  (card 0.75, chargeback protection 0.48, gas 0.04).
- **Chargeback protection:** `CoinflowPurchaseProtection` component
  (`@coinflowlabs/react`) in the layout.
- **Logs:** Coinflow errors may include billing data. The code and the response
  keys are logged, never the full response.
- **Contract first:** new endpoints are documented in `openapi.yaml` before being
  implemented.
- **Structure:** Coinflow names and formats only inside an own adapter (like
  `offramp/mural/`). Every HTTP call goes through a wrapper with timeout, retries
  and logging.
- **New variables:** `COINFLOW_API_KEY` (secret), `COINFLOW_MERCHANT_ID`,
  `COINFLOW_WEBHOOK_KEY` (secret), `COINFLOW_ENV=sandbox`.

## To confirm with Coinflow (on the first test)
- That Coinflow really settles test USDC into the treasury, on Amoy.
- Why it charges a chargeback protection fee if the dashboard shows it as
  "not enabled".
- Whether the payment link accepts the pre-filled email and a fixed, non-editable amount.
- Whether its reserve of test USDC on Amoy has funds.

## What we need from the PM before the build
1. Coinflow **sandbox API key**, in `.env.local` and in Railway. **Done.**
2. **Merchant ID.** **Done.**
3. In the Coinflow dashboard: settlement into the own wallet (treasury, Polygon).
   **Done.** The allowed domains option doesn't appear in the dashboard.
4. **Webhook** (version 3) pointing to the Railway URL defined in the build, and
   its validation key (in `.env.local` and Railway).
