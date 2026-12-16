# Business

Last updated: 2026-11-14. The problem, the users and the assumptions are in [product.md](product.md).

## What the product is
A **USDC wallet** that lets you **add funds by paying with a card** and **send** those
digital dollars:
- to **another user of the app**, by email (USDC);
- to **Colombia** (pesos via Bre-B, done with the simulated provider);
- to **Mexico** (paying someone else: pending).

And **withdraw** your own USDC as Mexican pesos to your own debit card (Transak).

Today it runs on testnet (Polygon Amoy): no real money.

## Who it's for
- **Now:** people who **send, earn or save in dollars between the US and Latin America**.
- **Later:** anyone in a **non-sanctioned country**.

## Business model
For now **the goal is not to make money**: the app charges no fees of its own. The user only pays
the providers' costs (for example, Coinflow's card fees), which are shown before paying.

## Actors
| Actor | What it does |
|---|---|
| **User** | Signs up with their email, adds funds with a card and sends USDC or pesos |
| **Recipient** | Receives Colombian pesos via Bre-B, or USDC from another user (later: Mexican pesos) |
| **Treasury** | The app's wallet (the admin account). Today it receives the USDC Coinflow settles and forwards it to the user, gives out the faucet's test USDC, and pays the gas of users' signed transfers |
| **Privy** | Email login and each user's embedded wallet |
| **Coinflow** | Charges the card and settles USDC (onramp) |
| **Mural Pay** | Converts USDC to pesos and pays via Bre-B (offramp). Simulated today |
| **Immersve** | Issues the virtual Mastercard and verifies identity for it. Public sandbox today |
| **Bre-B** | Colombia's instant payment system; the key identifies the recipient |
| **Polygon** | The network where the USDC and the wallets live |

## End-to-end flows

### Adding funds with a card (Add money)
1. The user chooses how much USDC they want to receive and sees the fees and the total to pay.
2. They pay with a card on Coinflow's secure screen, inside the app.
3. Coinflow charges the card and settles the USDC into the treasury.
4. The app checks in Coinflow and on chain that the exact amount of that purchase arrived.
5. The treasury forwards the USDC to the user (only once) and the purchase is deposited, with a receipt.

### Sending to Colombia (Send → Bank account → Colombia)
1. The user enters the USDC amount and the recipient's Bre-B key; the app shows the holder.
2. They see the quote: estimated pesos, rate and fees.
3. They confirm with a signature (no gas: the app pays the gas).
4. The USDC leaves their wallet to the payments provider; the provider converts it to pesos and pays via Bre-B.
5. The user sees the progress and, at the end, the receipt.

### Getting and using the card (Card, testnet)
1. On Home the user taps **Get your virtual card** (virtual; physical is "Soon") and signs a message with their wallet (no gas).
2. The first time, they verify their identity on Immersve's own screen (ID + face scan, usually on the phone via a QR); the app never sees the document.
3. They type their mobile number, optionally a nickname, and choose and confirm a 4-digit PIN with the device keyboard (or later). The card is ready.
4. Home shows the card with **Available to spend** = their USDC balance. The Card section is **one screen**: the card with Details (reveal and copy, hidden again after 60 s), Freeze and Change PIN; the card name (editable), cardholder, billing address and card transactions.
5. Testnet only: **Make a test purchase** pretends a store charged the card; the user signs and the USDC leaves their wallet only if the card network approves. A test purchase can be refunded once.

### Sending USDC to another user (Send → USDC)
1. The user taps Send → USDC and types the recipient's email; the app confirms they have an account.
2. They choose the amount (minimum 1 USDC, maximum 500 USDC per user in 24 h) and review: no fee, the app pays the gas.
3. They confirm with a signature; the treasury broadcasts the transaction and the USDC goes directly to the recipient's wallet.
4. The recipient sees it in their movements as *Received from …* (no email notification).

Only between registered users: wallet addresses and people without an account are not accepted.

### Withdrawing to Mexico (Withdraw → Mexico)
1. The user taps Withdraw → Mexico, chooses the USDC amount and sees Transak's quote.
2. The first time, they enter their details (name, phone, date of birth, address in Mexico); the app passes them to Transak and doesn't keep them.
3. In Transak's own screen (inside the app) they confirm the email code, add their debit card and confirm the sale. The app never sees the card.
4. They sign in the app (no gas); the USDC goes to Transak, which pays pesos to their card.
5. They see the progress and, at the end, the receipt.

Only to a card in the user's own name: Transak doesn't pay third parties. Min 20 USDC (Transak charges a fixed ~6 USD per sale, ~30% at 20 USDC: shown before confirming), max 200 USDC per user in 24 h.

### Sending to Mexico (paying someone else, pending)
To be defined with `/spec` (provider and local payment method to be confirmed).

## Business rules
- **Card top-up:** minimum 5 USDC and maximum 100 USDC per purchase; maximum 200 USDC per user in 24 h.
- **USDC transfer to another user:** minimum 1 USDC; maximum 500 USDC per user in 24 h (configurable); no fee, the treasury pays the gas.
- **Fees:** paid by the user and shown before paying. The app adds no fee of its own.
- **Destination:** the user's wallet is always decided by the server (the Privy one), never by the browser.
- **Admin account (treasury):** can't add funds, send, receive transfers from users or use the faucet.
- **Card:** one virtual card per user; not for the admin (treasury). Test payments: 0.01–100 USDC each, one at a time, testnet only. The card number, CVV and PIN are never stored by the app.
- **Card test payment:** 0.01 to 100 USDC, maximum 50 per user in 24 h (testnet only).
- **Test faucet:** 0.01 USDC per request, maximum 1 USDC per user in 24 h (testnet only).
- **Looking people up:** 30 searches per user every 10 minutes, counting emails and Bre-B keys together, so nobody can go through a list to see who has an account.
- **Amounts:** USDC with 6 decimals and pesos in cents; never floating-point numbers.
- **Language:** the app is in English only.

## Glossary
| Term | What it means |
|---|---|
| **USDC** | Digital dollar (stablecoin) issued by Circle; 1 USDC ≈ 1 USD |
| **Wallet** | Account on the network where the user keeps their USDC |
| **Onramp** | Going from traditional money (card) to USDC |
| **Offramp** | Going from USDC to traditional money (pesos) |
| **Settlement** | When the provider delivers the USDC after charging the card |
| **Payout** | The payment in local currency to the recipient |
| **Bre-B** | Colombia's instant payment system that uses "keys" (alias, phone, email, ID document) |
| **Bre-B key** | The recipient's identifier in Bre-B |
| **Testnet / Amoy** | Polygon's test network: the USDC has no real value |
| **Gas** | The cost of processing a transaction on the network (paid in POL) |
| **Chargeback** | When the cardholder disputes a payment with their bank |
| **KYC / KYB** | Identity verification of a person / of a company |
| **IC++** | Card pricing model: the bank's and network's real cost plus a processor margin |
| **EIP-3009** | USDC feature that lets a user sign a transfer that someone else broadcasts (and pays the gas for) |

## What is still unclear
- **Mexico (third parties / SPEI):** no provider pays a third party in MXN or uses SPEI today (Transak and MoonPay pay only to the seller's card). MoonPay Enterprise plans SPEI for Q4 2026.
- **Expansion to other countries:** which specific countries and what identity verification is needed.
- **Coinflow in production:** whether it enables direct settlement into the user's wallet, whether it accepts the company depending on where it is incorporated, and the final price.
- **Real Mural:** whether it accepts the recipient details we send for Bre-B and how it detects deposits (see [mural.md](providers/mural.md)).
- **Regulation:** which licenses or registrations are needed depending on the model (consult a lawyer).
- **Future monetization:** if an own fee is charged later, how much and how it is shown.
