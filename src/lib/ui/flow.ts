import { ApiError } from '@/lib/api';

/** EIP-712 data the server builds for the user to sign (Privy). */
export type TypedData = {
  domain: { name: string; version: string; chainId: number; verifyingContract: string };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
};

/** eth_signTypedData_v4 expects the EIP712Domain type to be declared. */
export function withDomainType(t: TypedData) {
  return {
    ...t,
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      ...t.types,
    },
  };
}

/** Message for the user from an API or signing error. */
export function message(e: unknown) {
  if (e instanceof ApiError) return e.message;
  // The browser's own text for a lost connection ("Failed to fetch", "Load failed") means nothing to the user.
  if (e instanceof TypeError && /fetch|load failed|network/i.test(e.message)) return "We couldn't reach the server. Check your connection and try again.";
  if (e instanceof Error) return /reject|denied|cancel/i.test(e.message) ? 'Signature cancelled. Nothing was sent.' : e.message;
  return 'Something went wrong';
}

/**
 * Message when the request that sends the money fails after the user signed. Without an answer from the API it
 * isn't known whether the money left, so it never says "nothing was sent": it says trying again is safe, which
 * is true because the attempt keeps its idempotency key.
 */
export function messageAfterSigning(e: unknown) {
  if (e instanceof ApiError && e.status < 500) return e.message;
  return "We couldn't confirm your transfer. Check your connection and confirm again: it won't be sent twice.";
}

/** Truncates to 2 decimals without rounding ("12.349" → "12.34"): "Max" never exceeds the balance. */
export function floor2(v: string) {
  const [i, d = ''] = v.split('.');
  return d ? `${i}.${d.slice(0, 2)}`.replace(/\.?0+$/, '') || '0' : i;
}

/** `busy` value while Privy's dialog waits for the user's signature: the app's own button shows no spinner then. */
export const WAITING_CONFIRMATION = 'waiting_confirmation';
