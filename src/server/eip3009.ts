import { recoverTypedDataAddress, toHex, type Address, type Hex } from 'viem';
import { USDC_AMOY } from '@/lib/usdc';

/**
 * Gasless deposit for the user: USDC (FiatTokenV2) implements EIP-3009
 * `transferWithAuthorization`. The user signs the authorization and the treasury
 * sends it to the network, paying the gas. The contract verifies the signature: nobody can change
 * the destination or the amount.
 */

export type TransferAuthorization = {
  from: Address;
  to: Address;
  /** On-chain units (6 decimals), as a string. */
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: Hex;
};

export const USDC_DOMAIN = {
  name: 'USDC', // verified on chain: name() = "USDC", version() = "2"
  version: '2',
  chainId: 80002,
  verifyingContract: USDC_AMOY,
} as const;

export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

export function newAuthorization(params: { from: Address; to: Address; valueUnits: bigint; ttlSeconds: number; nowMs: number }): TransferAuthorization {
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  return {
    from: params.from,
    to: params.to,
    value: params.valueUnits.toString(),
    validAfter: '0',
    validBefore: String(Math.floor(params.nowMs / 1000) + params.ttlSeconds),
    nonce,
  };
}

/** EIP-712 data the user signs (JSON-serializable format for the client). */
export function typedDataFor(auth: TransferAuthorization) {
  return {
    domain: USDC_DOMAIN,
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: 'TransferWithAuthorization' as const,
    message: auth,
  };
}

function message(auth: TransferAuthorization) {
  return {
    from: auth.from,
    to: auth.to,
    value: BigInt(auth.value),
    validAfter: BigInt(auth.validAfter),
    validBefore: BigInt(auth.validBefore),
    nonce: auth.nonce,
  };
}

/** true if `signature` is `auth.from`'s signature over the authorization. */
export async function isValidAuthorizationSignature(auth: TransferAuthorization, signature: Hex): Promise<boolean> {
  try {
    const signer = await recoverTypedDataAddress({
      domain: USDC_DOMAIN,
      types: TRANSFER_WITH_AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message: message(auth),
      signature,
    });
    return signer.toLowerCase() === auth.from.toLowerCase();
  } catch {
    return false;
  }
}

export const TRANSFER_WITH_AUTHORIZATION_ABI = [
  {
    type: 'function',
    name: 'transferWithAuthorization',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
      { name: 'signature', type: 'bytes' },
    ],
    outputs: [],
  },
] as const;

export function transferWithAuthorizationArgs(auth: TransferAuthorization, signature: Hex) {
  const m = message(auth);
  return [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, signature] as const;
}

/** An authorization this close to expiring isn't broadcast: it would revert and the treasury would pay the gas. */
export const MIN_VALIDITY_MS = 60 * 1000;

/**
 * Margin for clocks and blocks after an authorization expires. Only then, and if the contract confirms the nonce
 * wasn't used, a send that isn't on chain counts as dropped: before that it can still be mined, and calling it
 * failed would invite a second one (double payment, ADR 0009).
 */
export const DROP_MARGIN_MS = 2 * 60 * 1000;
