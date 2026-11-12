import { recoverTypedDataAddress, toHex, type Address, type Hex } from 'viem';
import { USDC_AMOY } from '@/lib/usdc';

/**
 * Depósito sin gas para el usuario: USDC (FiatTokenV2) implementa EIP-3009
 * `transferWithAuthorization`. El usuario firma la autorización y la tesorería la
 * envía a la red pagando el gas. El contrato verifica la firma: nadie puede cambiar
 * destino ni monto.
 */

export type TransferAuthorization = {
  from: Address;
  to: Address;
  /** Unidades on-chain (6 decimales), como string. */
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: Hex;
};

export const USDC_DOMAIN = {
  name: 'USDC', // verificado on-chain: name() = "USDC", version() = "2"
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

/** Datos EIP-712 que firma el usuario (formato JSON-serializable para el cliente). */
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

/** true si `signature` es la firma de `auth.from` sobre la autorización. */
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
