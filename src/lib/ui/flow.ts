import { ApiError } from '@/lib/api';

/** Datos EIP-712 que arma el servidor para que el usuario firme (Privy). */
export type TypedData = {
  domain: { name: string; version: string; chainId: number; verifyingContract: string };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
};

/** eth_signTypedData_v4 espera el tipo EIP712Domain declarado. */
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

/** Mensaje para el usuario a partir de un error de la API o de la firma. */
export function message(e: unknown) {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return /reject|denied|cancel/i.test(e.message) ? 'Signature cancelled. Nothing was sent.' : e.message;
  return 'Something went wrong';
}

/** Corta a 2 decimales sin redondear ("12.349" → "12.34"): el "Max" nunca supera el saldo. */
export function floor2(v: string) {
  const [i, d = ''] = v.split('.');
  return d ? `${i}.${d.slice(0, 2)}`.replace(/\.?0+$/, '') || '0' : i;
}
