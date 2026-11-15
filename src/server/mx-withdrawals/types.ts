import type { Address } from 'viem';

/**
 * Proveedor del retiro a México, en términos de la app. Los nombres, estados y formatos de Transak
 * viven solo en `src/server/offramp/transak/` (spec 003, notas técnicas).
 */

/** Datos personales que se le pasan a Transak para que no los vuelva a pedir. Nunca se guardan ni se registran. */
export type MxDetails = {
  firstName: string;
  lastName: string;
  /** 10 dígitos, sin +52. */
  mobile: string;
  /** YYYY-MM-DD. */
  dob: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  /** 5 dígitos. */
  postCode: string;
};

/** Cotización: USDC en unidades on-chain (6 decimales), pesos en centavos. */
export type MxQuote = {
  amountUnits: bigint;
  /** Pesos por USDC antes de comisiones, decimal con 2 decimales. */
  rateMxn: string;
  feeCents: bigint;
  receiveCents: bigint;
};

/** Estado de la orden del proveedor traducido a la app. */
export type MxOrderStatus =
  | 'awaiting_payment'
  | 'payment_sent'
  | 'processing'
  | 'on_hold'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'failed'
  | 'refunded'
  | 'unknown';

export type MxOrder = {
  id: string;
  status: MxOrderStatus;
  /** true si es una venta (cripto → pesos). */
  isSell: boolean;
  /** El id de nuestro retiro que la orden trae de vuelta. */
  reference: string | null;
  /** Monto de cripto de la orden en unidades on-chain de USDC (6 decimales); null si no se pudo leer exacto. */
  cryptoUnits: bigint | null;
  /** Mayúsculas: 'USDC'. */
  crypto: string;
  /** Minúsculas: 'polygon'. */
  network: string;
  /** Mayúsculas: 'MXN'. */
  fiat: string;
  /** Dirección a la que hay que mandar la cripto. */
  depositAddress: Address | null;
  receiveCents: bigint | null;
  feeCents: bigint | null;
  rateMxn: string | null;
  cardLast4: string | null;
};

export type WidgetRequest = {
  withdrawalId: string;
  userId: string;
  email: string | null;
  amountUnits: bigint;
  details: MxDetails | null;
  /** IP de quien usa la app (Transak ata la sesión a esa IP). */
  userIp: string;
};

export class MxProviderError extends Error {
  constructor(
    public readonly kind: 'unavailable' | 'not_found' | 'rejected',
    message: string,
  ) {
    super(message);
  }
}

export interface MxProvider {
  quote(amountUnits: bigint): Promise<MxQuote>;
  /** Link de un solo uso (5 min) a la pantalla de Transak con el monto bloqueado. */
  createWidgetUrl(req: WidgetRequest): Promise<string>;
  getOrder(orderId: string): Promise<MxOrder>;
}
