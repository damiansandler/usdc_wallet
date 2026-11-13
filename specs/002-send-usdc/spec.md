Status: approved

# SPEC: Send with options (Cash or USDC) and USDC transfers to another user by email

> The previous spec (Add funds, approved and built) is in `specs/001-add-funds/spec.md`.

## Goal
Let a user **send USDC to another user of the app** by typing their **email**,
without knowing or pasting wallet addresses. You can only send to people
**registered** in the app.

For that, **Send** no longer opens the Colombia cash-out directly and becomes a
screen where the user chooses **what** to send:
- **Cash**: pesos to a bank account. Only Colombia today (Bre-B), with the current flow unchanged.
- **USDC**: to another user of the app, by email. Free for the user and instant.

Example: Carlos (in the US) has 42.50 USDC and wants to send 10 USDC to María,
who also uses the app. He taps Send → USDC, types `maria.gomez@example.com`, the
app confirms she exists, he picks 10, reviews and confirms. María sees it in her
*Last transactions* as *"Received from carlos@…"*.

Everything on **testnet** (Polygon Amoy): no real money.

## How the money moves (PM decision: option A)
**The user signs and the treasury broadcasts and pays the gas**, like the
Colombia cash-out deposit (EIP-3009, USDC's `transferWithAuthorization`):
1. The server builds the authorization: **from** the sender's Privy wallet,
   **to** the recipient's Privy wallet (looked up by email on the server), for
   the **exact amount**, valid 15 minutes and with a unique nonce.
2. The user signs it in Privy's window (*Confirm transfer*), with no gas or POL.
3. The server verifies the signature and the treasury broadcasts it, paying the gas.
   The USDC contract verifies the signature again: nobody can change the
   destination or the amount, and the same signature can't be used twice.

The USDC goes **directly** from wallet to wallet; the treasury never holds it.

Discarded alternatives:
- **B. Direct transfer from the user's wallet:** needs POL for gas, and users
  don't have any.
- **C. Internal ledger in the database without going on chain:** breaks the
  current model (the balance is read from the chain) and turns the app into a custodian.

## Flow
1. On the home screen, the user taps **Send**. The **Send** screen opens (full
   screen, wide on desktop with the side menu visible, as today):
   - **Search** at the top: *"Search a contact or enter an email"*. It filters the
     recents; if the text contains `@`, the option *"Send USDC to <email>"* appears,
     which leads to step 3 with the email already filled in and looked up.
   - **What do you want to send?** with two cards: **Cash** and **USDC**.
   - **Recent**: the user's latest recipients (USDC transfers and Bre-B cash-outs),
     without repeats. Tapping a USDC one leads to step 4 with that recipient; a
     Bre-B one, to the Colombia flow. If there are none, *"No recent recipients yet"*.
2. **Cash** → **Send cash** screen with the list of countries: **Colombia** (active)
   and **Mexico** (disabled, *Soon*). Colombia opens the **current cash-out to COP
   flow, unchanged**; the back arrow returns to this list.
3. **USDC** → **Recipient's email**:
   - Email field and **Find** button. Help text: *"They must already have a
     USDC Wallet account. Wallet addresses aren't accepted."*
   - While searching: *"Looking up <email>…"* with a spinner.
   - Found: green *"USDC Wallet user"* card with initials and the email.
     **Continue** is enabled.
   - Not found: *"No USDC Wallet account with this email"* and that the person
     has to sign up first.
   - It's the user's own email: *"That's your own email. Enter someone else's."*
   - It's an admin account (treasury): *"This account can't receive transfers."*
4. **Amount**: the recipient at the top with **Change**; large USDC amount with
   the balance and **Max**; *"More than your balance"* warning; minimum and daily
   maximum (see rules). **Continue**.
5. **Review**: *"<email> gets 10.00 USDC"*; detail **To**, **You send**,
   **Fee 0.00 USDC**, **Network fee: Covered by the app**, **Arrives: In seconds**,
   and the notice *"Transfers between USDC Wallet users can't be reversed. Check the
   email before you confirm."* **Confirm & send** button.
6. **Privy confirmation**: *Confirm transfer* · *"Send 10.00 USDC to <email>"* ·
   *Confirm & send* button. If the user closes it, they go back to the review with
   nothing moved.
7. Full-screen **Processing…** while the server prepares, broadcasts and waits for
   confirmation on Polygon (not shown while Privy's window is open).
8. **Success**: animated green check, *"Sent 10.00 USDC to <email>"*, a receipt with
   amount, recipient, fee (0, gas covered), transaction (Polygonscan link and
   **Copy**) and date. **Done** button.
9. **Failure**: red icon, *"Transfer failed"*, the reason and *"No funds left your
   wallet"* when applicable. **Try again** and **Back to home** buttons.
10. If confirmation takes more than 2 minutes: it says it will arrive and leaves
    the Polygonscan link; it is never shown as failed because of a delay (like the faucet).

### On the recipient's side
- Only inside the app (PM decision): *Last transactions* and *Transactions*
  show **Deposit** · *"Received from <sender's email>"* · amount in green ·
  status. The balance updates when reading the chain.
- **No** email or notification is sent.

### In the sender's *Last transactions*
**Transfer** · *"Sent to <email>"* · amount with a minus sign · status
(*Processing*, *Confirmed*, *Failed*).

## Confirmed screens
Prototype approved by the PM: `prototype/index.html` in this folder (open it with
`python3 -m http.server 4100 --directory specs/002-send-usdc/prototype` and http://localhost:4100).
Screens: Send (choose Cash/USDC, search, recents with and without data), Send
cash (countries), Colombia (current flow), USDC · email (searching, found, not
found, own, admin), USDC · amount (balance, Max, over balance), USDC · review,
Privy window, Processing, success, failure and what the recipient sees.

Style: the app's (light, slate, USDC blue `#2775ca`, Geist, `rounded-2xl`/`rounded-3xl`
cards); the structure was taken from the reference, not the colors.

## Business rules
| Rule | Value | Variable |
|---|---|---|
| Minimum amount per transfer | 1 USDC | `TRANSFER_MIN_USDC` |
| Maximum per user | 500 USDC in the **last 24 h** (rolling window) | `TRANSFER_MAX_USDC_PER_DAY` |
| Decimals | up to 2 | — |
| Fee for the user | 0 (the treasury pays the gas) | — |

- The limits are changed with a configuration variable. **/admin shows them**
  (read-only) on a *USDC transfers* card.
- Transfers in progress count toward the daily maximum; failed ones don't. The limit
  check and the transfer reservation go together (one transaction with a per-user
  lock, like the faucet), so two simultaneous requests can't exceed it.
- Only to **registered** users: the recipient is looked up by email in Privy
  **from the server**. The destination is always that user's Privy wallet; the
  client never sends an address.
- The **admin (treasury)** account can't send USDC (`403`) or receive it
  (message *"This account can't receive transfers"*).
- You can't send to yourself.
- The server sets the amount and the destination in the authorization; the client only signs.
- Before broadcasting, the server checks the sender's on-chain balance again.

## Transfer states
`created` (authorization built, awaiting signature) → `pending` (signed, hash
computed and stored, broadcast) → `confirmed` | `failed`.

- The hash is computed and stored **before** broadcasting (like the faucet and the cash-out).
- `failed` only if the chain rejected it with certainty or it reverted, or if it
  doesn't show up on chain once its authorization has expired and the contract
  confirms the nonce wasn't used; never because of an RPC timeout. (This replaces
  the original "didn't show up within 10 minutes", which could have allowed a
  double payment; see `decisions.md` in this folder.)
- A `created` transfer without a signature expires with the authorization (15 min)
  and doesn't count toward the daily limit after expiring.
- If broadcasting fails safely (nothing went out), **Try again** builds a new
  transfer with a new signature; it is never sent twice.

## Edge cases
- **Double tap on Confirm & send or a slow network:** a single transfer per
  idempotency key; repeated requests return the same transfer.
- **The user closes Privy or abandons before signing:** nothing moves; the
  transfer stays `created` and expires on its own.
- **The balance changed between the review and the signature** (for example,
  another transfer in another tab): the server detects it before broadcasting and
  responds *"Not enough balance"*, without moving funds.
- **The recipient has no Privy wallet** (rare case): treated as *"No USDC Wallet
  account with this email"*.
- **Upper case or spaces in the email:** it is normalized (lower case, no spaces)
  before searching.
- **The treasury has no POL for gas:** the transfer doesn't go out and
  *"Transfers are temporarily unavailable"* is shown; nothing moves.
- **The daily maximum was exceeded:** it says how much is left and when it frees up.
- **The amount is below the minimum:** *"The minimum is 1 USDC"*; Continue disabled.
- **Webhooks:** this flow has none; the state is decided by querying the chain.

## Acceptance criteria
**Send screen**
1. Tapping **Send** opens the options screen with search, **Cash** and **USDC**
   cards and the **Recent** section.
2. **Cash** shows Colombia (active) and Mexico (disabled, *Soon*); Colombia
   opens the current cash-out to COP and works as before.
3. Typing an email in the search shows *"Send USDC to <email>"* and leads to the
   email screen with the email looked up.
4. **Recent** shows the user's latest recipients (USDC and Bre-B) without
   repeats; if there are none, it shows *"No recent recipients yet"*.

**Finding the recipient**
5. A registered user's email shows the *"USDC Wallet user"* card and
   enables Continue.
6. An unregistered email shows *"No USDC Wallet account with this email"* and
   doesn't allow continuing.
7. The user's own email and an admin account's show their message and don't allow continuing.
8. A wallet address (`0x…`) is not accepted as a recipient.
9. The email is looked up regardless of upper case and spaces.

**Amount and limits**
10. An amount above the balance shows *"More than your balance"* and doesn't allow continuing.
11. An amount below 1 USDC doesn't allow continuing.
12. If the amount takes the user over 500 USDC in 24 h, it says how much is left and nothing is sent.
13. Two simultaneous transfers from the same user can't exceed the daily maximum.
14. Changing `TRANSFER_MIN_USDC` or `TRANSFER_MAX_USDC_PER_DAY` changes the limits
    without touching code, and /admin shows the current values.

**Sending**
15. On confirming, the USDC leaves the sender's wallet and reaches the recipient's
    wallet for the exact amount, without the user having POL.
16. Even if the browser sends another destination or amount, the transfer goes to
    the wallet of the recipient looked up on the server and for the reviewed amount.
17. Tapping Confirm & send twice, or retrying the request, creates a single transfer.
18. Closing Privy's window doesn't move funds and goes back to the review.
19. If the balance went down before broadcasting, the transfer doesn't go out and *"Not enough balance"* is shown.
20. A slow transfer stays *Processing* and is never marked failed because of a delay;
    it moves to *Confirmed* when the chain confirms it.
21. A transfer the chain rejects shows the failure screen with *"No funds left
    your wallet"* and doesn't count toward the daily limit.
22. The admin account can't send USDC: the API responds `403`.

**After sending**
23. The success screen shows amount, recipient, fee 0, the transaction link with
    Copy, and the date.
24. The sender sees **Transfer** · *"Sent to <email>"* in *Last transactions* and in
    *Transactions*.
25. The recipient sees **Deposit** · *"Received from <email>"* in *Last transactions*
    and in *Transactions*, and their balance reflects the amount.

## Out of scope
- Sending to wallet addresses or to unregistered people (invitations).
- Email notifications or alerts to the recipient.
- Editing the limits from /admin (left pending; they are only shown for now).
- *Send pays with card* (paying the difference with a card if the balance isn't enough).
- Mexico (shows as *Soon*, without functionality).
- Saved contacts or an address book; *Recent* comes only from previous sends.
- PDF receipt for the USDC transfer.
- Showing USDC transfers in /admin.
- Canceling or reversing an already-confirmed transfer.

## Technical notes (for the build)
- **Reuse** `src/server/withdrawals/deposit.ts` (`newAuthorization`,
  `typedDataFor`, `isValidAuthorizationSignature`, `transferWithAuthorizationArgs`)
  and the treasury's serialized send (`treasury.ts`, `onSigned` before broadcasting).
- **Email lookup:** `@privy-io/node` has user lookup by email.
  It goes in `src/server/` and only returns whether the user exists and can
  receive; **never** the wallet address to the client.
- New `transfers` table in a new migration (`db/migrations/00N_transfers.sql`).
- **Contract first:** document the new endpoints in `openapi.yaml` before
  implementing them (find recipient, create transfer, submit signature, query transfer).
- Every route validates the session with `requireUser`; the admin role is decided on the server.
- `reconcilePending` (or its equivalent) also reconciles `pending` transfers.
- `activity.ts` adds the transfers (Transfer / Deposit depending on the viewpoint).
- Amounts as `bigint` with 6 decimals; limits read by `src/server/config.ts`
  and documented in `.env.example`.
