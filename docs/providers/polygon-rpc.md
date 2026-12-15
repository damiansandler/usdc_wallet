# Polygon Amoy RPC

## What we use it for
Every read and write on Polygon Amoy (testnet): USDC balances, treasury sends, EIP-3009 relays,
transaction status and the `authorizationState` check.

## Configuration
`src/lib/rpc.ts` → `amoyTransport()`: viem `fallback` over several public RPCs (15 s timeout,
1 retry each). If `NEXT_PUBLIC_AMOY_RPC_URL` is set, it goes first. Broadcasting a transaction asks
each RPC only once: on a retry viem reports just the last error, which would hide a first unclear one.

| Order | RPC |
|---|---|
| 0 (optional) | `NEXT_PUBLIC_AMOY_RPC_URL` |
| 1 | `https://polygon-amoy-bor-rpc.publicnode.com` |
| 2 | `https://polygon-amoy.drpc.org` |
| 3 | `https://polygon-amoy.gateway.tenderly.co` |

Always use `amoyTransport()`: viem's default (drpc alone) sometimes takes more than 10 s to
accept a transaction.

## Contracts and addresses
- USDC (Circle, 6 decimals): `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582`. EIP-712 domain:
  name `USDC`, version `2`, chain id `80002` (verified on chain).
- Treasury: `0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`.
- Explorer: https://amoy.polygonscan.com
- Mainnet USDC for the future migration: `0x3c499c542cef5e3811e1192ce70d8cc03d5c3359`.

## Faucets
- USDC: https://faucet.circle.com (Polygon Amoy, 20 USDC every 2 h per address).
- POL: https://faucet.polygon.technology (Amoy; asks for a GitHub login).

## Limitations
- The public RPCs reject `eth_getLogs`, so the app can't read transfer history: *Last
  transactions* only shows movements the app made.
- A transaction an RPC doesn't see isn't proof it wasn't sent: the app never marks a send failed
  just because it's missing (see [ARCHITECTURE.md](../../ARCHITECTURE.md#sending-transactions-safely)).
- viem replaces the node's message with a generic one: `already known` arrives as *Missing or invalid
  parameters*. To classify an error read `details`, never `shortMessage` (`nodeMessage` in `treasury.ts`).
- Public RPCs can be slow or rate-limited; a paid RPC goes in `NEXT_PUBLIC_AMOY_RPC_URL`.

## How it's tested
The flows use a fake chain; `tests/treasury.send.test.ts` runs the real viem client against fake RPCs;
`tests/live/` (only with `LIVE=1`) talks to Amoy for real and spends treasury gas.
