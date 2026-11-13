# Treasury low on gas (POL) or USDC

## Symptoms
- `/admin` shows **Low gas** (below 0.05 POL) or a low USDC balance.
- Faucet: *"The faucet is out of funds"* (`503`).
- Send → USDC: *"Transfers are temporarily unavailable."* (nothing moved).
- Cash-out deposits or purchase forwards don't go out (forwards stay `forwarding`, then `delayed`).

## Why it matters
The treasury pays the gas of every transaction the app sends, including users' transfers and
cash-out deposits ([ADR 0002](../adr/0002-treasury-sponsors-gas-with-eip-3009.md)). Without POL,
nothing can be broadcast. Without USDC, the faucet can't give out test USDC.

## Fix
1. Sign in to `/admin` with the admin account and copy the treasury address
   (`0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`).
2. **POL:** https://faucet.polygon.technology → network **Amoy** → paste the address (asks for a
   GitHub login).
3. **USDC (for the faucet):** https://faucet.circle.com → **Polygon Amoy** → paste the address
   (20 USDC every 2 h per address).
4. Wait for the faucet transactions to confirm (Polygonscan), then **Refresh** in `/admin`.
5. Retry the failed action. Nothing needs to be cleaned up: failed sends never moved funds.
   Purchases waiting in `forwarding`/`delayed` advance on their own the next time they're queried.

## Prevent it
- Check `/admin` before demos. A few hundredths of POL cover many sends on Amoy.
- Before production: alerting on the treasury balance and a funded, policy-controlled server wallet.
