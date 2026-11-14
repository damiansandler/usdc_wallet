Status: approved

# SPEC: Virtual card (Immersve sandbox) that spends the USDC balance

> Previous specs: 001 (Add funds), 002 (Send USDC), 003 (Withdraw to Mexico).
> Clickable prototype: [`prototype/index.html`](prototype/index.html) (see "Confirmed screens" for the
> layout changes agreed after it).
> Provider facts (verified in the sandbox on 2026-11-14): [docs/providers/immersve.md](../../docs/providers/immersve.md).
> Proposed ADRs: [0012](../../docs/adr/0012-immersve-card-via-wallet-login-public-sandbox.md) (Immersve,
> wallet login, public sandbox) and [0013](../../docs/adr/0013-testnet-card-mirrors-wallet-balance.md)
> (testnet: the card balance mirrors the wallet).

## Goal
Prove the Immersve integration end to end with an experience like ether.fi's card: a user gets a
**virtual Mastercard** that spends **the same USDC balance they see in the app**, can see and copy the
card details, set a PIN, freeze it, and make test payments and refunds.

This is a **test prototype** ("just try Immersve"): Immersve's public sandbox, Polygon Amoy, fake
money. Example: Juan has 42.50 USDC. He taps **Get your card** on Home, verifies his identity once on
his phone, names the card "Online", sets a PIN, and sees "Available to spend $42.50". In the sandbox
he pays 2.00 at "Test Store": he signs, his balance and the card both show 40.50, and the payment
appears in Card transactions.

## How the money moves (testnet)
Immersve on Polygon only supports pre-funded cards, and the public sandbox only has *simulated*
funding (no real USDC reaches Immersve). To give one balance (ADR 0013, testnet only):
- **Mirror:** the card's simulated balance at Immersve is kept equal to the user's on-chain USDC.
  It's synced every time the user opens Home or Card: if they differ, the server raises it
  (simulated deposit) or lowers it (simulated withdrawal) by the difference.
- **Test payment:** the user signs an EIP-3009 authorization for the amount **to the treasury** (the
  treasury plays the store). The server asks Immersve to authorize and clear the payment. **Only if
  Immersve approves** does the treasury broadcast the signed transfer (and pay the gas). If Immersve
  declines, the signature is discarded and nothing moves.
- **Test refund:** Immersve refunds the payment on the card; the treasury sends the same USDC back to
  the user (one send, hash stored first).
- While a payment's USDC is still on its way to the treasury (or a refund's back to the user), the
  mirror counts it as already moved, so a sync can't undo it.

In production this can't work (a real store doesn't wait for a signature): it needs Immersve's
approval-based funding (available on Base, not Polygon) or custodial funding. Out of scope here.

## Flow
1. **Home, no card:** next to "Last transactions", a half-width panel: USDC logo, the user's first
   name, *"New · Test card"* (or *"You've been approved"* if KYC is already done), **Get your card**.
2. **Ready to create your card?** Card art + *"A virtual Mastercard that spends your USDC balance.
   Test mode: fake money only."* → **Get your card**. The first time, the app signs the user in to
   Immersve: a login message signed by their Privy wallet (no gas), which creates their Immersve account.
3. **Add a new card:** Virtual / Physical tabs (Physical disabled, *"Soon"*), *"1 virtual card per
   account"* → **Select virtual card**.
4. **Verify your identity** (only if Immersve's KYC isn't done): explanation, **Verify identity ↗**
   opens Immersve's own screen in a new tab, and a **QR code** "or scan with your phone" (it needs a
   camera). Each tap or each page view gets a fresh link (they last 5 minutes). Then **Checking your
   identity…** until Immersve approves (≈10 s seen); the user can leave and come back.
5. **Card details:** *Name on card* (from the verified ID, read-only), **mobile number** (Immersve
   requires one; prefilled if we already have it), **Card nickname** (optional, max 20) → **Skip** /
   **Create card**.
6. **Set your PIN:** 4-digit keypad → **Continue**, or **Do this later**.
7. **Your card is ready** ✓ *"It spends your USDC balance: $42.50 available."* → **View your card**.
8. **Card section** (side menu *Card*): the large card art (masked •••• 3768) and **Your cards**
   (Card holder · ••3768 + nickname + *Virtual* · Status *Active*/*Frozen*; **Add card +** disabled).
   Clicking the card or its row opens the **details drawer** on the right.
9. **Details drawer** (right side panel, closes with ×): *VIRTUAL* tag, card art, **Show card details**
   (number, expiry, CVV with **Copy** each; hides after 60 s), **Available to spend** (= USDC balance),
   *Set a PIN* box (or *Change PIN*), *Add to Wallet* disabled (*"not in test mode"*), cardholder name,
   **Billing address** (collapsible), **View card transactions**, **Freeze / Unfreeze**, **Edit card**
   (nickname).
10. **Home with card:** the half-width panel becomes the card widget: logo, first name top right,
    **Available to spend $X**, *"Same as your USDC balance"*, chevron → opens the details drawer.
11. **Test a payment (sandbox only)** in the Card section: store name + amount → **Pay with card** →
    confirm sheet (store, amount, *Network fee: Free*, *"Test mode only: real card payments won't ask
    you to sign"*) → **Sign and pay** → *Approved* / *Declined*. Each approved payment in Card
    transactions has **Simulate refund**.

## Confirmed screens
The prototype shows the flow, states and copy. Agreed layout changes (from the PM's ether.fi
references) that the build follows instead of the prototype:
- Home: the *Get your card* panel and the card widget take **half the width** (like "Available to
  spend" next to "Borrow" in ether.fi). The card widget shows **name and balance** (screenshot 3).
- Card section: the **large card + "Your cards" table** layout (screenshot 2).
- Card details live in a **right-side drawer** over the Card section (screenshot 1), not in a fixed column.
- Our visual style (light, Geist, USDC blue, rounded cards), not ether.fi's. No memberships,
  cashback, borrow, *Report a Decline* or Travel.

## Business rules
- **Who:** any signed-in user except the admin (treasury), which gets `403` and sees no card entry.
- **One virtual card per user.** Physical cards: not offered.
- **KYC:** done by Immersve on its own screen; the app never sees the document. The app sends Immersve
  the user's email (from Privy), the mobile number the user typed, and a fixed expected monthly spend
  (500 USD). The app doesn't store the mobile number beyond sending it (prefill uses Immersve's copy).
- **Name on card** comes from KYC and can't be edited. The **nickname** is ours (stored by the app).
- **Available to spend = the user's USDC balance** (the mirror). It's shown in USD with 2 decimals.
- **Test payment:** min 0.01, max 100.00 USDC per payment; must not exceed the balance. One test
  payment in progress per user at a time. A frozen card always declines.
- **Refund:** only of an approved test payment, once, for its full amount.
- **Card details:** shown only after a tap, hidden after 60 s, fetched by the browser directly from
  Immersve; the full number and CVV never pass through or get stored/logged by our server, except the
  sandbox-only payment simulator (see Technical notes).
- **PIN:** 4 digits with Immersve's rules (not 0000…9999, not the card's last 4, not birth-date or
  phone patterns); never stored or logged by the app.
- **Fees:** none from the app; the treasury pays the gas of test payments and refunds.
- **Testnet only:** the mirror and the test-payment box exist only while `CARD_MIRROR_ENABLED` is on.

## Edge cases
- **Immersve is down / the public sandbox credentials were revoked:** *"The card service is
  unavailable. Nothing was charged or moved."* Nothing changes; Home keeps working without the card widget data.
- **KYC link expired:** tapping *Verify identity* (or reopening the step) gets a fresh link and QR.
- **KYC rejected:** *"Immersve could not verify your identity…"*, back to the verify step.
- **KYC still pending:** *Checking…*; re-checked whenever the user opens Home or Card.
- **User abandons halfway** (before KYC, before creating the card, at the PIN): they resume at the
  same step next time; nothing is created twice (one Immersve account and one card per user).
- **Repeated clicks** (*Create card*, *Pay with card*, *Simulate refund*): only one goes through.
- **Wallet balance changes elsewhere** (received transfer, Add funds, faucet, Send, Withdraw): the card
  catches up at the next sync; it may lag by seconds.
- **Payment declined** (no balance, frozen card, Immersve says no): *Declined* with the reason; the
  signed transfer is never broadcast, so no USDC moves.
- **User cancels the signature:** *"Nothing was charged."*
- **Approved payment but the transfer to the treasury fails** (e.g. the user moved their USDC in
  between, signature expired): the payment stays *Approved* in Immersve, the app marks it *"Not
  collected (test)"*, logs it, and the mirror lowers the card balance to the real USDC. Never marked
  failed because of a delay (ADR 0009): only after the authorization expired and the nonce is unused.
- **Refund sent but slow:** shown *Refunding…* until the treasury's transfer confirms.
- **Mirror can't lower the balance enough** (Immersve holds funds for a pending payment): retried on
  the next read; logged.
- **The 60 s secure-details link is used twice / expired:** *"Tap Show card details again."*
- **Treasury without POL:** test payments and refunds are blocked before anything moves (*"Card test
  payments are temporarily unavailable"*).
- **Immersve token expired:** renewed with the refresh token without asking the user; if the refresh
  token is lost or expired (30 days), the user signs the login message again.

## Acceptance criteria
1. A user without a card sees **Get your card** on Home (half width); the admin doesn't, and the card
   API answers `403` to the admin.
2. A new user can go from *Get your card* to *Your card is ready* using Immersve's real KYC screen,
   signing only the Immersve login message (no gas), and ends with exactly one active card.
3. The KYC step always offers a link that isn't expired, plus a QR code that opens the same link.
4. Leaving at any step and coming back resumes there; no second Immersve account or card is created.
5. Home with a card shows the widget with first name and **Available to spend** equal to the user's
   USDC balance (2 decimals), and opens the details drawer.
6. After the user receives USDC (e.g. a transfer), opening Home or Card makes Immersve's card balance
   equal to the new wallet balance; same after sending USDC.
7. **Show card details** shows number, expiry and CVV with working Copy buttons, hides them after
   60 s, and our server logs/stores none of them.
8. Setting a PIN that breaks Immersve's rules shows the reason; a valid PIN is accepted; the app
   never stores or logs it.
9. **Freeze** makes the next test payment decline; **Unfreeze** allows it again; the status shows
   *Frozen*/*Active*.
10. A test payment of 2.00 with 42.50 available: after signing, it's *Approved*, the wallet and the
    card show 40.50, the payment is in Card transactions and in Home's transactions, and the treasury
    received exactly 2.00 USDC (one transfer).
11. A test payment above the balance, on a frozen card, or cancelled at the signature moves no USDC.
12. **Simulate refund** on that payment returns exactly 2.00 USDC to the wallet once (a second click
    does nothing) and the card shows 42.50 again.
13. Double-clicking *Pay with card*, *Create card* or *Simulate refund* has the effect of one click.
14. With Immersve unreachable, every card action shows the "unavailable" message and moves nothing.
15. Every call to Immersve is logged to `logs/` (request, response, timing) with tokens, card number,
    CVV, PIN and personal data masked.
16. Switching to a private Immersve sandbox requires only environment variables (no code change).
17. Nickname can be set at creation and edited later; it shows in *Your cards*.

## Out of scope
- Real funding: USDC deposits into Immersve's Amoy contract, approval-based (non-custodial) or
  custodial funding; moving the app to Base.
- Production: real merchants, 3DS challenges, disputes/chargebacks, Apple/Google Pay, physical cards,
  several cards per user, spending limits, cashback/memberships, *Report a Decline*.
- Withdrawing the card balance separately (there's no separate balance).
- Webhooks from Immersve (not available on the public sandbox): we reconcile on read.
- Partner-conducted (API) KYC: needs a private sandbox.

## Technical notes
- **Provider module:** `src/server/cards/` with a `CardProvider` interface; Immersve names, statuses
  and formats only inside `src/server/cards/immersve/` (same rule as Mural). Amounts: USDC as `bigint`
  6 decimals; Immersve funding amounts are USDC minor units; the payment simulator uses **USD cents**
  (1 USDC = 100 cents here; convert with helpers, never floats).
- **Config** (`src/server/config.ts`, documented in `.env.example`): `IMMERSVE_API_URL`,
  `IMMERSVE_CLIENT_APP_ID`, `IMMERSVE_LOGIN_ORIGIN` (`http://localhost:3000` for the public sandbox),
  `IMMERSVE_CARD_PROGRAM_ID`, `IMMERSVE_FUNDING_CHANNEL_ID`, `CARD_MIRROR_ENABLED`,
  `CARD_TOKEN_ENCRYPTION_KEY`. A private sandbox swaps these values.
- **Login (SIWE):** server `login-init` with the user's Privy wallet address (from Privy, never the
  client) → the browser signs `signingChallenge.message` with Privy (`personal_sign`) → server
  `login-complete`. Store `cardholderAccountId` and the **refresh token encrypted**; refresh tokens are
  single-use, so the exchange runs under a per-user advisory lock. Never log tokens.
- **KYC:** `spending-prerequisites` with `kycType: immersve-conducted` and **no** `kycRedirectUrl`
  (it caused `403`). Contact details and expected spend via their endpoints. KYC state is read from
  the prerequisites on every Home/Card read (no webhooks).
- **Card details:** server gets `pan-token` and returns only `callbackUrl` to the browser, which
  fetches it from `test-sec.immersve.com` (CORS `*` verified). The `callbackUrl` is a bearer secret:
  never logged.
- **PCI caveat (sandbox only):** the payment simulator requires PAN/expiry/CVV, so the server fetches
  them for each test payment, uses them in memory for that call and never stores or logs them. PIN
  also passes through the server to Immersve. Both are unacceptable for production and are disabled
  with `CARD_MIRROR_ENABLED`.
- **Mirror sync:** under a per-user advisory lock: target = on-chain USDC − test payments approved
  but not yet collected + refunds sent but not yet confirmed; deposit/withdraw (intent + execute) the
  difference; never two syncs at once.
- **Test payment states:** `created` (authorization built) → `signed` → `approved`/`declined` (Immersve)
  → `collecting` (hash stored, treasury broadcast, `serialized`) → `collected` / `not_collected`.
  Refund: `refund_requested` → `refunding` (hash stored first) → `refunded`. Idempotency key per
  payment; unique index for one in-progress payment per user.
- **API contract first:** document the card endpoints in `openapi.yaml` before implementing.
- **Tests:** Immersve simulated with fixtures captured from the sandbox; a `tests/live/` script
  (with `LIVE=1`) replays the 2026-11-14 spike (login, funding, card, payment, refund).
- **UI:** QR generated client-side from the KYC link; the drawer is a right-side panel; Home grid
  keeps the existing two half-width panels.
