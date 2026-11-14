# 0010. Withdrawals to Mexico go through Transak, to the user's own card

- **Status:** accepted
- **Date:** 2026-11-14
- **Decided by:** PM

## Context
Users want to turn their USDC into Mexican pesos. We compared Transak and MoonPay
(November 2026): neither offers SPEI bank payouts for MXN; both pay MXN only to a debit card,
and only to the person who sells (their own card, after their own KYC). Transak's off-ramp is
available only through its hosted widget (the Whitelabel API doesn't support off-ramp). Our
Transak staging account has sell enabled and the API key and secret work. MoonPay Enterprise
(payouts to third parties) plans SPEI for Q4 2026 but needs a sales process.

## Options considered
1. **"Send → Cash → Mexico" to a third party** — what the PM wanted first, but no available
   provider pays a third party in MXN today.
2. **Transak widget, user withdraws to their own card** — available now in staging; the user
   does KYC and enters the card in Transak's screen.
3. **MoonPay widget** — similar product, quotes work in test mode, but USDC on Polygon is not
   supported in its test mode.

## Decision
Option 2. A new **Withdraw** action (not part of Send) lets users sell their own USDC for MXN to
a debit card in their own name, through Transak's widget. Specifically:
- The amount is chosen and validated in our app; Transak's widget opens with it locked.
- The app asks for the user's details and passes them to Transak, but **does not store personal
  data**; Transak keeps them.
- **Card data never touches the app** (no PCI scope): the card is entered in Transak's own page.
- The USDC destination and amount come from the Transak order read on the server.
- Limits: min **20** USDC, max 200 USDC per user per rolling 24 h (max aims at Transak's light KYC). The
  minimum went 10 → 50 → 20 (PM, 2026-11-14). Transak charges a fixed ~111 MXN (~6 USD) per sale in
  staging, ~30% of a 20 USDC withdrawal; the quote shows it before the user confirms.
- No fee of our own: the Transak partner fee is set to 0% (ADR 0008).

## Consequences
- Mexico gets a working cash-out now; paying third parties in Mexico remains open.
- Each user goes through Transak's login (email code) and KYC the first time; we can't skip
  them with the widget integration.
- The experience partly lives in Transak's UI, which we don't control.
- Transak requires backend calls from whitelisted static IPs; Railway needs a static egress IP
  (or another host) before this works in the deployed app.
- Revisit if a provider offers SPEI or third-party payouts (e.g. MoonPay Enterprise), or if we
  get Transak Whitelabel access.
