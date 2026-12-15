import type { Address } from 'viem';

/**
 * Mexico withdrawal provider, in the app's terms. Transak's names, states and formats
 * live only in `src/server/providers/transak/` (spec 003, technical notes).
 */

/** Personal data passed to Transak so it does not ask for it again. Never stored or logged. */
export type MxDetails = {
  firstName: string;
  lastName: string;
  /** 10 digits, without +52. */
  mobile: string;
  /** YYYY-MM-DD. */
  dob: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  /** 5 digits. */
  postCode: string;
};

/** Quote: USDC in on-chain units (6 decimals), pesos in cents. */
export type MxQuote = {
  amountUnits: bigint;
  /** Pesos per USDC before fees, decimal with 2 decimals. */
  rateMxn: string;
  feeCents: bigint;
  receiveCents: bigint;
};

/** Provider order state translated to the app's. */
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
  /** true if it is a sale (crypto → pesos). */
  isSell: boolean;
  /** The id of our withdrawal that the order carries back. */
  reference: string | null;
  /** Order's crypto amount in on-chain USDC units (6 decimals); null if it could not be read exactly. */
  cryptoUnits: bigint | null;
  /** Uppercase: 'USDC'. */
  crypto: string;
  /** Lowercase: 'polygon'. */
  network: string;
  /** Uppercase: 'MXN'. */
  fiat: string;
  /** Address the crypto has to be sent to. */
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
  /** IP of whoever is using the app (Transak ties the session to that IP). */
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
  /** One-time link (5 min) to the Transak screen with the amount locked. */
  createWidgetUrl(req: WidgetRequest): Promise<string>;
  getOrder(orderId: string): Promise<MxOrder>;
}
