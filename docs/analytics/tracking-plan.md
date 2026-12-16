# Tracking plan

What USDC Wallet will measure in Amplitude. **Nothing is instrumented yet**: this is the approved plan, and the reasons
behind it are in [ADR 0015](../adr/0015-product-analytics-amplitude.md).

Every money flow is measured with the same lifecycle, money outcomes come only from the server, and nothing personal leaves
the app.

**50 events** (21 from the server) · **4 money funnels** · **3 screens** · **7 user properties**

[Funnels](#how-each-money-flow-is-measured) · [Events](#events) · [User properties](#user-properties) · [Conventions](#conventions)

## How each money flow is measured

Every flow has the same shape: it starts in the browser and its outcome is decided on the server. Each step is a funnel stage.

| Flow | Funnel | Goal | Other events |
|---|---|---|---|
| **Deposit** | Started → Checkout Opened → Payment Submitted → Payment Confirmed → Completed | Deposit Completed | Delayed, Failed |
| **Transfer** | Started → Recipient Checked → Reviewed → Submitted → Completed | Transfer Completed | Failed, Received |
| **Cash out** | Started → Quote Viewed → Submitted → Deposit Confirmed → Completed | Cash Out Completed | Delayed, Cancelled, Failed |
| **Card** | Application Started → Identity Check Completed → Issued | Card Issued | Payment Authorized, Payment Settled, Payment Refunded |

## Events

**Recorded by Amplitude on its own, with no code:** page views, sessions and marketing attribution (UTM and referrer). The
app's routes carry no ids, so the paths are safe. Receipts are built inside the page, where this automatic recording can't be
trusted to see them, so they have their own event.

> **Privacy:** recording clicks and Session Replay both read the text on screen. Recent contacts show emails and Bre-B keys,
> the account menu shows the email, Receive shows the address, and the card screen shows the number and CVC. Keep click
> recording off, and mark those elements with Amplitude's masking class (`amp-mask`, or `amp-block` for the card details)
> before turning Session Replay on.

### Screens

No code: they are custom events created in Amplitude from the automatic page view, so they show up by name in every chart.
Flows that open as a panel (Deposit, Transfer, Cash out, Card application) have no address of their own; their Started event
plays this role. They need the SDK setting `autocapture.pageViews.trackHistoryChanges: 'pathOnly'`, so moving between screens
without a reload also counts.

| Screen | When | Page path |
|---|---|---|
| **Home Viewed** | User sees Home: balance, actions and recent activity. | `/` |
| **Card Viewed** | User opens the Card screen: the invitation to get a card, the identity check, or the active card, depending on `card_status`. | `/card` |
| **Activity Viewed** | User opens the full list of movements. | `/transactions` |

### Sign in and account

From typing an email to having a wallet.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Sign In Code Requested** | Client | User submits their email and a code is sent. *Never the email itself.* | `is_resend` (boolean) |
| **Sign In Failed** | Client | Sign-in cannot continue at the email or the code step. | `step` (enum: email, code)<br>`error_code` (enum: invalid_email, invalid_code, expired_code, too_many_attempts, network, unknown) |
| **Sign In Completed** | Client, **goal** | User is signed in. *Only on a real sign-in, not when a saved session is restored on reload. Call setUserId with the internal user id just before it, and reset() on sign-out.* | `is_new_user` (boolean) |
| **Wallet Created** | Client | The user's embedded wallet is created for the first time. *app_fallback: the app created it because the email-code sign-in did not.* | `created_by` (enum: privy, app_fallback) |

### Wallet and test funds

Receiving USDC and the test faucet.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Address Copied** | Client | User copies their wallet address. *Never the address.* | `location` (enum: receive, manage_wallet) |
| **Test Funds Received** | Server, testnet only | The treasury sends test USDC to the user. *Disappears on mainnet, so it is not a goal.* | `drip_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals) |
| **Test Funds Rejected** | Server, testnet only | The faucet refuses the request or the send fails. | `reason` (enum: daily_limit, admin_user, treasury_empty, chain_error) |

### Activity

Looking back at movements.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Activity Filtered** | Client | User changes the activity filter. | `filter` (enum: all, in, out) |
| **Transaction Viewed** | Client | User opens a movement's detail. | `activity_type` (enum: deposit, transfer_in, transfer_out, cash_out, card_payment, test_funds)<br>`status` (enum: pending, done, failed)<br>`entry_point` (enum: home, activity) |
| **Receipt Downloaded** | Client | User downloads the PDF receipt. | `activity_type` (enum: same values as Transaction Viewed) |

### Deposit

Add money: buying USDC with a card through Coinflow. Every event here also carries `flow_id` (one per attempt), and the server's also carry the
browser's `session_id`.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Deposit Started** | Client | Add money opens. | `entry_point` (enum: home, activity, other) |
| **Deposit Checkout Opened** | Client | User confirms the amount, the server creates the purchase, and Coinflow's checkout is shown. | `deposit_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`fee_usd` (number)<br>`preset` (enum: 10, 25, 50, none) |
| **Deposit Payment Submitted** | Client | User submits the card payment inside the checkout. *No card data.* | `deposit_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals) |
| **Deposit Payment Confirmed** | Server | Coinflow confirms the charge, by webhook or by query. *Once per deposit, even if the webhook repeats.* | `deposit_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals) |
| **Deposit Completed** | Server, **goal** | The USDC reaches the user's wallet. | `deposit_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`fee_usd` (number)<br>`duration_seconds` (number: from when the server created the operation)<br>`is_first_deposit` (boolean) |
| **Deposit Delayed** | Server | The purchase goes into review or takes longer than usual. | `deposit_id` (string)<br>`reason` (enum: in_review, slow) |
| **Deposit Failed** | Server | The purchase ends without funds. *The server maps the provider's own reason into this fixed list.* | `deposit_id` (string)<br>`outcome` (enum: failed, refunded, charged_back)<br>`failure_reason` (enum: card_declined, provider_rejected, chain_error, unknown)<br>`money_moved` (enum: yes, no, unknown) |

### Transfer

Send USDC to another user, found by email. Every event here also carries `flow_id` (one per attempt), and the server's also carry the
browser's `session_id`.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Transfer Started** | Client | Send → USDC opens. | `entry_point` (enum: send_menu, recent_contact) |
| **Transfer Recipient Checked** | Client | The typed email is looked up, when the user presses Continue (not on every keystroke). *Never the email typed. Skipped when a recent contact jumps straight to the amount, so make it an optional funnel step.* | `result` (enum: found, not_found, own_email, cannot_receive, error) |
| **Transfer Reviewed** | Client | User enters the amount and sees the review. | `amount_usdc` (number: USDC, 6 decimals) |
| **Transfer Submitted** | Client | User signs the transfer. | `transfer_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals) |
| **Transfer Completed** | Server, **goal** | The transfer is confirmed on chain. | `transfer_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`duration_seconds` (number: from when the server created the operation)<br>`is_first_transfer` (boolean) |
| **Transfer Failed** | Server | The transfer did not happen. Sent only once the authorization expired and the chain confirms it was not used, never on a timeout. | `transfer_id` (string)<br>`failure_reason` (enum: expired_unused, rejected, unknown) |
| **Transfer Received** | Server | A user receives USDC from another user. *Sent on the recipient's user id: measures the referral loop.* | `transfer_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`is_first_received` (boolean) |

### Cash out

USDC to pesos. One family for both countries, told apart by corridor, so they share one funnel. Every event here also carries `flow_id` (one per attempt), and the server's also carry the
browser's `session_id`.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Cash Out Started** | Client | Cash to Colombia or Withdraw to Mexico opens. | `corridor` (enum: colombia_breb, mexico_card)<br>`entry_point` (enum: send_menu, withdraw_menu, recent_contact) |
| **Cash Out Quote Viewed** | Client | User fills the form and sees the review with the rate and fees. *Only the key type, never the Bre-B key or the phone.* | `corridor` (enum)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`amount_local` (number: pesos)<br>`currency` (enum: COP, MXN)<br>`rate` (number)<br>`fee_usd` (number)<br>`recipient_key_type` (enum: alias, phone, email, other (Colombia only)) |
| **Cash Out Provider Opened** | Client | Transak's window is shown (Mexico only). | `corridor` (enum)<br>`provider` (enum: transak) |
| **Cash Out Provider Closed** | Client | User leaves Transak's window. | `corridor` (enum)<br>`provider` (enum: transak)<br>`completed` (boolean) |
| **Cash Out Submitted** | Client | User signs the USDC deposit. | `cash_out_id` (string)<br>`corridor` (enum)<br>`amount_usdc` (number: USDC, 6 decimals) |
| **Cash Out Deposit Confirmed** | Server | The provider received the USDC. | `cash_out_id` (string)<br>`corridor` (enum)<br>`duration_seconds` (number: from when the server created the operation) |
| **Cash Out Completed** | Server, **goal** | The pesos were paid out. | `cash_out_id` (string)<br>`corridor` (enum)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`amount_local` (number)<br>`currency` (enum: COP, MXN)<br>`duration_seconds` (number: from when the server created the operation)<br>`is_first_cash_out` (boolean) |
| **Cash Out Delayed** | Server | On hold, refund in progress, or slower than usual. | `cash_out_id` (string)<br>`corridor` (enum)<br>`reason` (enum: on_hold, refund_in_progress, slow) |
| **Cash Out Cancelled** | Server | Ends before any money moves. | `cash_out_id` (string)<br>`corridor` (enum)<br>`reason` (enum: closed, not_signed, expired) |
| **Cash Out Failed** | Server | The cash-out fails after it started moving. | `cash_out_id` (string)<br>`corridor` (enum)<br>`failed_step` (enum: payout, deposit, confirmed, executed, sent)<br>`outcome` (enum: failed, refunded)<br>`failure_reason` (enum: provider_rejected, deposit_not_received, payout_failed, unknown)<br>`money_moved` (enum: yes, no, unknown) |

### Card

Getting the virtual card and using it. Every event here also carries `flow_id` (one per attempt), and the server's also carry the
browser's `session_id`.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Card Application Started** | Client | User starts "Get your card". | `entry_point` (enum: home, card_page) |
| **Card Identity Check Completed** | Server | The identity check ends. | `result` (enum: approved, rejected, pending) |
| **Card Issued** | Server, **goal** | The card is issued to the user. | `duration_seconds` (number: from when the server created the operation) |
| **Card PIN Set** | Client | User chooses and confirms a PIN. *Never the PIN.* | `context` (enum: issue, change) |
| **Card Details Revealed** | Client | User shows the card number and CVC. | — |
| **Card Frozen** | Server | The card is frozen. | — |
| **Card Unfrozen** | Server | The card is unfrozen. | — |
| **Card Payment Authorized** | Server | A card payment is approved or declined. *is_test_purchase is testnet only. The server maps its own decline text into this list.* | `payment_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`result` (enum: approved, declined)<br>`decline_reason` (enum: card_frozen, insufficient_balance, provider_declined, no_response)<br>`is_test_purchase` (boolean) |
| **Card Payment Settled** | Server | The USDC for an approved payment is collected, or not. | `payment_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals)<br>`result` (enum: collected, not_collected, expired) |
| **Card Payment Refunded** | Server | A card payment is refunded to the user. | `payment_id` (string)<br>`amount_usdc` (number: USDC, 6 decimals) |

### Shared across flows

One event with a flow property instead of a copy per flow.

| Event | Sent by | When | Properties |
|---|---|---|---|
| **Flow Abandoned** | Client | User closes a flow before it ends. *Shows where each funnel leaks. Not sent once the flow reached its status screen.* | `flow` (enum: deposit, transfer, cash_out, card_application)<br>`last_step` (enum: the step names the code already uses: deposit amount, pay; transfer recipient, amount, review; cash_out form, review (Colombia) or country, amount, details, transak, sign (Mexico); card_application intro, verify, checking, details, pin)<br>`seconds_in_flow` (number) |
| **Signature Cancelled** | Client | User closes the wallet's signing prompt. *card_application: the wallet sign-in to the card provider.* | `flow` (enum: transfer, cash_out, card_application, card_payment) |
| **Validation Failed** | Client | A field is rejected when the user tries to continue (not on every keystroke). | `flow` (enum)<br>`field` (enum: amount, recipient_email, bre_b_key, phone, pin, card_details)<br>`error_code` (enum: insufficient_balance, below_minimum, above_maximum, over_24h_limit, invalid_format, key_not_found, mismatch, quote_unavailable) |
| **Status Screen Viewed** | Client | A flow shows a delayed, failed or cancelled screen. | `flow` (enum)<br>`pattern` (enum: delayed, failed, cancelled)<br>`money_moved` (enum: yes, no, unknown) |
| **Coming Soon Clicked** | Client | User taps something marked "Soon". *Measures demand before building.* | `feature` (enum: send_cash_mexico) |
| **API Request Failed** | Client | An API call returns 4xx or 5xx to the app. | `endpoint` (string: route template, no ids: /api/transfers/[id])<br>`status_code` (number)<br>`error_code` (enum: the API's own error code, never its message) |

## User properties

Only what describes the user's current state. Anything that can be worked out from events (counts, first and last dates,
totals) is left to Amplitude.

| Property | Type and values | What it means | Set when | Sent by |
|---|---|---|---|---|
| `role` | enum: user, admin | Decided by the server. Filter admins out of every chart. | On sign-in, and when it changes | Server |
| `is_test_account` | boolean | Internal or QA account. Filter out of every chart. | On sign-in, and when it changes | Server |
| `signup_at` | datetime | First sign-in. | Once (setOnce) | Server |
| `lifecycle_stage` | enum: signed_up, funded, transacted, repeat | signed_up: has an account. funded: first funds arrived. transacted: first completed transfer or cash-out. repeat: two or more. Only moves forward. | When the user reaches a new stage | Server |
| `first_funding_method` | enum: card, test_funds, transfer_in | How the first USDC arrived. | Once (setOnce) | Server |
| `usdc_balance` | number | Current balance. Amplitude buckets numbers by itself when you segment. | Each time the balance loads (identify, no event) | Client |
| `card_status` | enum: none, identity_required, identity_pending, identity_rejected, ready_to_issue, active, frozen | Where the user is with the card, including the identity check. Follows the stages the card service already reports. | When it changes | Server |

Amplitude sets these on its own: country and city (from the IP), device, operating system, browser, language, first seen, and
the `initial_utm_*` and `initial_referrer` attribution properties.

## Conventions

The rules that keep the plan clean as the app grows. A new event that breaks one of them needs a reason.

| Rule | Why and how | Example |
|---|---|---|
| **Object, then action in the past** | Title Case, the thing first and what happened to it after. Related events sort together and survive a redesign. | `Deposit Completed`<br>`Card Frozen` |
| **One lifecycle per money flow** | Started, then the review or checkout step, Submitted, and Completed as the goal. Delayed, Cancelled and Failed as the other endings. Every flow can be compared on the same funnel and time-to-complete. | `Transfer Started`<br>`Transfer Completed` |
| **Money outcomes come from the server** | Only after the state changes in the database. Each server event sends insert_id = object id + event name, so retries and repeated webhooks are dropped by Amplitude. | `insert_id: dep_91:Deposit Completed` |
| **Properties in snake_case with units** | Lowercase enum values, the unit in the name, and the same name means the same thing in every event. | `amount_usdc`<br>`duration_seconds` |
| **Same user on client and server** | The internal user id as user_id, set with setUserId right after sign-in and cleared on sign-out. Never the email. | `user_id: usr_8f3a` |
| **Nothing personal, no free text** | No emails, names, phones, wallet addresses, Bre-B keys, card data or PINs. Errors are codes from a fixed list, never the message. | `error_code: expired_code` |
| **Let autocapture do clicks and views** | No page-view events in code and no event per button. Screens get readable names as custom events in Amplitude, built on the automatic page view. Track decisions and outcomes in code; turn on element clicks only for a screen being investigated. | `Card Viewed (custom event)`<br>`Transfer Reviewed` |
| **Shared events take a flow property** | When the same thing happens in several flows, it is one event with flow, not a copy per flow. | `Validation Failed {flow}` |
| **One attempt, one flow_id** | The client creates a flow_id when a flow opens and sends it with the request that creates the operation. Every event of that attempt, client and server, carries it, so a funnel can hold it constant and count attempts, not just users. | `flow_id: 3f9c… on Started and Completed` |
| **Server events join the session** | The client sends its Amplitude session_id with each API call, and the server passes it on. Server outcomes then land in the same session as the clicks, and in its Session Replay. | `session_id on Deposit Completed` |
| **Amounts convert only at the edge** | On the server, money stays bigint. Convert with formatUnits to a number only inside the analytics call, never to do maths. | `formatUnits(amount, 6)` |
| **Testnet-only events are marked** | The faucet and test purchases disappear on mainnet. They carry a Testnet only tag and are never a goal. | — |
| **Never use the [Amplitude] prefix** | Autocaptured events are named [Amplitude] …. Our own names never start that way, so the two never mix. | — |
| **One project per environment** | Development and production go to separate Amplitude projects instead of an environment property, so test traffic never mixes into real charts. | — |
| **The plan lives in Amplitude Data** | This page is the source; load it into Amplitude's tracking plan so unplanned events and properties are flagged when they arrive. | — |
