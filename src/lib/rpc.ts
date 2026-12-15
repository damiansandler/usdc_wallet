import { fallback, http } from 'viem';

// Varios RPC públicos de Amoy: si uno tarda o falla, viem pasa al siguiente.
// (El default de viem, drpc, a veces tarda más de 10 s en aceptar una transacción.)
const PUBLIC_AMOY_RPCS = [
  'https://polygon-amoy-bor-rpc.publicnode.com',
  'https://polygon-amoy.drpc.org',
  'https://polygon-amoy.gateway.tenderly.co',
];

/** `retryCount`: cuántas veces se le insiste a un mismo nodo antes de pasar al siguiente. */
export function amoyTransport({ retryCount = 1 } = {}) {
  const custom = process.env.NEXT_PUBLIC_AMOY_RPC_URL;
  const urls = custom ? [custom, ...PUBLIC_AMOY_RPCS] : PUBLIC_AMOY_RPCS;
  return fallback(
    urls.map((url) => http(url, { timeout: 15_000, retryCount })),
    { retryCount: 0 },
  );
}
