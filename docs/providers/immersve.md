# Immersve (virtual card issuing)

Used for: the **virtual Mastercard** of spec [004](../../specs/004-virtual-card-immersve/spec.md).
Decision: [ADR 0012](../adr/0012-immersve-card-via-wallet-login-public-sandbox.md); testnet balance
mirror: [ADR 0013](../adr/0013-testnet-card-mirrors-wallet-balance.md).

Everything here was **verified against the public sandbox on 2026-11-14** with a throwaway wallet,
unless marked *unverified*. Docs: https://docs.immersve.com.

## Environments and credentials
| | Test | Live |
|---|---|---|
| API | `https://test.immersve.com` | `https://api.immersve.com` |
| Secure card details host | `https://test-sec.immersve.com` | *unverified* |
| KYC screen | `https://verify.test.immersve.com/kyc/session/…` | *unverified* |

**Public sandbox** (https://docs.immersve.com/resources/public-sandbox-account/):
partner account `d1bc97edfa4f7dc9b56726c7d82a9956`, client application `d0b05d44204810fc61991a49e289dda3`
(allowed origin `http://localhost:3000`), card program `7dfa2e3ed390493ab307fac622f05ae9`, funding
channel `4cdc4310718674342d561647194e2446` (**simulator** strategy). Immersve warns these may be
revoked at any time.

- The page also lists **API keys** (Card Issuer, Account Admin). **Both are disabled**: every call
  answers `403 API_KEY_DISABLED`. So the public sandbox can't be used in custodial/API-key mode.
- What works: **SIWE wallet login** with the client application id (no API key).
- Only the simulator funding channel is available. No Polygon Amoy channel id is published, so real
  USDC deposits can't be tested on the public sandbox.

## Authentication: wallet login (SIWE)
1. `POST /auth/login-init` `{ loginMethod: "siwe", network: "polygon-amoy", clientApplicationId,
   scopes: ["cardholder-partner"], address, url: "http://localhost:3000", autoSignup: true }` →
   `{ id, signingChallenge: { message } }`. First time: `mode: "cardholder-signup"` (creates the
   cardholder account).
2. The wallet signs `message` (EIP-191 `personal_sign`).
3. `POST /auth/login-complete` `{ loginRequestId, signature }` → `{ accessToken, refreshToken,
   cardholderAccountId }`.
- Calls are server-to-server; we send `Origin: http://localhost:3000` (the allowed origin) ourselves.
- Access token ≈ 20 min. Refresh token ≈ 30 days, **single-use** (each exchange returns a new one)
  via *Exchange Auth Token* (endpoint shape *unverified*).
- Then `Authorization: Bearer <accessToken>` on every call.

## Onboarding a cardholder (order that worked)
1. `POST /api/funding-sources` `{ accountId, fundingChannelId }` (simulator variant: no address).
2. `POST /api/spending-prerequisites` `{ cardProgramId, fundingSourceId, spendableAmount: "500",
   spendableCurrency: "USD", kycType: "immersve-conducted" }` → list of `{ stage, type, status,
   actionType, params }`. Stages: `kyc` (kyc, contact_email, contact_phone, expected_spend_amount),
   `aml`, `funding`.
   - Passing `kycRedirectUrl: "http://localhost:3000/"` → `403` (no body). Leave it out.
3. Contact details: `PATCH /api/accounts/{id}/contact-details` `{ email: { emailAddress },
   phone: { phoneNumber } }` → 200.
4. Expected spend: `POST /api/accounts/{id}/expected-spend-amount` `{ expectedSpendAmount: "500" }` → 200.
5. KYC: the `follow_kyc_url` prerequisite carries `params.kycUrl` (valid **5 minutes**; asking for the
   prerequisites again returns a fresh one for the same session). The user uploads an ID and does a
   face scan with a real face. Then `kyc` goes `pending` (`check_in_progress`) → disappears (= ok)
   in ~10 s; `aml` → `ok`.
   - **Partner-conducted KYC** (`PUT /api/accounts/{id}/partner-kyc-statement`, auto-approves with
     `middleName: "passall"`) answers `403 FORBIDDEN` with a cardholder token (needs partner keys).
6. `POST /api/cards` `{ cardProgramId, fundingSourceId }` → `{ cardId }`; before KYC → `403
   KYC_REQUIRED`. `GET /api/cards/{id}` → `status: "active"` immediately, `panFirst6`, `panLast4`,
   `expiry`, `cardholderName`, `isBlocked`. The test card was a Mastercard (BIN 528854), expiry 10/2031.

## Card features
| Feature | Call | Result |
|---|---|---|
| Show details | `POST /api/cards/{id}/pan-token` → `{ callbackUrl }`; `GET callbackUrl` → `{ pan, expiry, cvv2, embossedName }` | ✅ `callbackUrl` single-use, ~60 s; host sends `access-control-allow-origin: *`, so the **browser** can fetch it |
| Set PIN | `POST /api/cards/{id}/set-pin` `{ newPin }` | ✅ (~2.8 s). Rules: 4 digits, not 0000…9999, not birth-date patterns, not PAN last 4, not phone digits; a refused PIN comes back as `403 INVALID_PIN_FORMAT` (seen 2026-11-15) |
| Freeze / unfreeze | `POST /api/cards/{id}/freeze` / `unfreeze` with body `{}` | ✅ `isBlocked` true/false; `status` stays `active`. `unfreeze` with no body → `400` |
| Transactions | `GET /api/accounts/{id}/transactions?limit=` | ✅ items with `status`, amount, currency |
| Billing address | `GET /api/accounts/{id}/residential-addresses` | *unverified* |
| Card nickname, daily limit | — | ❌ not in the API |
| Apple/Google Pay | — | ❌ not available in the test environment (docs) |

## Funding (simulator) — amounts in USDC minor units (6 decimals) as strings
- Deposit: `POST /api/simulator/execute-deposit` `{ fundingSourceId, amount: "5000000" }` → `Confirmed`, instant.
- Withdraw: `POST /api/funding-sources/{id}/withdraw` `{ amount: 1500000 }` (a number) → intent with
  `execution.url` + `execution.payload`; the balance drops **at intent time**; then
  `POST /api/simulator/execute-withdrawal` with exactly `execution.payload` → `Confirmed`.
  A second intent before executing replaces the first (same nonce: the highest amount wins).
- Balance: `GET /api/accounts/{id}/funding-sources` → `items[].balance`.
- History: `GET /api/funding-sources/{id}/interactions`.
- The list items carry `fundingChannelId` (seen in the spike), used to adopt an existing funding source.
- Token refresh verified: `POST /auth/token` `{ refreshToken, clientApplicationId }` (with the `origin` header) → new `accessToken` and a **rotated** `refreshToken` (reusing the old one still worked once, but we never rely on it).

## Payment simulator — amounts in **USD cents** as strings
- `POST /api/simulator/authorize` `{ transactionType: "purchase"|"refund", transactionAmount: "200",
  cardPan, cardExpiry: "YYYYMM", cardCvv }` → 200 `{ requestMsg, responseMsg, transactionId }` (ISO 8583 XML).
  Insufficient balance → `403 INSUFFICIENT_FUNDS` "iso code 51". Max 100000 (USD 1,000).
- `POST /api/simulator/clear` with `authorizationRequestMsg`, `authorizationResponseMsg`, the same card
  data and `clearingMode: "final"` → 200.
- Timings seen: authorize ~2 s, clear ~1.6 s. The balance drops at authorization.
- The simulator needs the full PAN/CVV: the server must fetch them (PCI note in the spec).

## Supported chains (docs, 2026-11)
Polygon (and Amoy): **deposit-based only**. Approval-based ("spend straight from the wallet",
non-custodial) and custodial billing exist on Base, Arbitrum and Sei (approval also on Monad, BNB);
**not on Polygon**. Amoy contract: `0xe50FF3C352C0176c12c0a130dCa7655eC518fc40`.

## Webhooks
Signed (RSA-SHA256 over `{X-Delivery-Id}:{X-Key-Id}:{body}`, keys at `/.well-known/jwks.json`).
Listeners belong to a partner account: **not usable with the public sandbox**. We reconcile on read.

## Errors seen
| Error | Meaning | What we do |
|---|---|---|
| `403 API_KEY_DISABLED` | public keys disabled | don't use API keys |
| `403 KYC_REQUIRED` | card before KYC | show the verify step |
| `403 FORBIDDEN` (empty) | not allowed for this token, or a bad option (e.g. `kycRedirectUrl`) | log, show generic error |
| `403 INSUFFICIENT_FUNDS` | simulator decline | show "Declined" |
| `400 INVALID_REQUEST_INPUT` | schema error (`errors[].path`) | bug: log |

## Open questions for Immersve
- A **private sandbox** (own partner account, API keys, Amoy funding channel, partner-conducted KYC).
- **Approval-based (non-custodial) funding on Polygon**, or else on Base.
- Webhook listeners for the sandbox; rate limits; production regions (US is not listed today).
