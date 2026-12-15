import { fallback, http } from 'viem';

// Several public Amoy RPCs: if one is slow or fails, viem moves to the next.
// (viem's default, drpc, sometimes takes more than 10 s to accept a transaction.)
const PUBLIC_AMOY_RPCS = [
  'https://polygon-amoy-bor-rpc.publicnode.com',
  'https://polygon-amoy.drpc.org',
  'https://polygon-amoy.gateway.tenderly.co',
];

/** `retryCount`: how many times the same node is retried before moving on to the next. */
export function amoyTransport({ retryCount = 1 } = {}) {
  const custom = process.env.NEXT_PUBLIC_AMOY_RPC_URL;
  const urls = custom ? [custom, ...PUBLIC_AMOY_RPCS] : PUBLIC_AMOY_RPCS;
  return fallback(
    urls.map((url) => http(url, { timeout: 15_000, retryCount })),
    { retryCount: 0 },
  );
}
