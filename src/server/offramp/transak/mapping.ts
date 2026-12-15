import { getAddress, isAddress } from 'viem';
import { decimalStringToNumber, fromScaled, numberToDecimalString, toScaled } from '@/server/offramp/amounts';
import type { MxDetails, MxOrder, MxOrderStatus, MxQuote } from '@/server/mx-withdrawals/types';

/**
 * Transak ↔ app translation. It is the only place (along with `api.ts` and `http.ts`) that knows
 * Transak's names, states and formats. Transak sends amounts as `number`: they are converted to
 * exact decimals at the boundary and floats are never used for arithmetic.
 */

const STATUS: Record<string, MxOrderStatus> = {
  AWAITING_PAYMENT_FROM_USER: 'awaiting_payment',
  PAYMENT_DONE_MARKED_BY_USER: 'payment_sent',
  PROCESSING: 'processing',
  PENDING_DELIVERY_FROM_TRANSAK: 'processing',
  ON_HOLD_PENDING_DELIVERY_FROM_TRANSAK: 'on_hold',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  FAILED: 'failed',
  REFUNDED: 'refunded',
};

export function statusFromTransak(raw: unknown): MxOrderStatus {
  return (typeof raw === 'string' && STATUS[raw]) || 'unknown';
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Transak number → scaled integer. Rounds float noise (0.1 + 0.2) to the requested decimal. */
function scaled(v: unknown, decimals: number): bigint | null {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  try {
    const s = typeof v === 'number' ? numberToDecimalString(v) : v;
    const n = toScaled(s, decimals, 'half-up');
    return n >= 0n ? n : null;
  } catch {
    return null;
  }
}

/** Pesos per USDC with 2 decimals, from the gross amount (what the user receives + fee) and the USDC. */
function rateFrom(receiveCents: bigint | null, feeCents: bigint | null, units: bigint | null): string | null {
  if (receiveCents === null || feeCents === null || !units) return null;
  const gross = receiveCents + feeCents;
  // peso cents per USDC = gross * 10^6 / units, rounded to the cent
  const rateCents = (gross * 1_000_000n * 2n + units) / (units * 2n);
  return fromScaled(rateCents, 2).replace(/^(\d+)$/, '$1.00').replace(/^(\d+\.\d)$/, '$10');
}

export function orderFromTransak(raw: unknown): MxOrder {
  const o = obj(raw);
  // Verified on staging (2026-11-14): on a sale the deposit address comes in
  // `cryptoPaymentData.paymentAddress`; `walletAddress` does not come. Either one is accepted.
  const wallet = str(obj(o.cryptoPaymentData).paymentAddress) ?? str(o.walletAddress);
  const receiveCents = scaled(o.fiatAmount, 2);
  const feeCents = scaled(o.totalFeeInFiat, 2);
  const cryptoUnits = scaled(o.cryptoAmount, 6);
  // Verified on staging: the payout card comes in `cardDetails` with `last4`. No other card data is ever read.
  const last4 = str(obj(o.cardDetails).last4) ?? str(obj(o.cardPaymentData).cardLast4);
  return {
    id: str(o.id) ?? str(o._id) ?? '',
    status: statusFromTransak(o.status),
    isSell: String(o.isBuyOrSell ?? '').toUpperCase() === 'SELL',
    reference: str(o.partnerOrderId),
    cryptoUnits,
    crypto: (str(o.cryptoCurrency) ?? '').toUpperCase(),
    network: (str(o.network) ?? '').toLowerCase(),
    fiat: (str(o.fiatCurrency) ?? '').toUpperCase(),
    depositAddress: wallet && isAddress(wallet, { strict: false }) ? getAddress(wallet) : null,
    receiveCents,
    feeCents,
    rateMxn: rateFrom(receiveCents, feeCents, cryptoUnits),
    cardLast4: last4 && /^\d{4}$/.test(last4) ? last4 : null,
  };
}

/** Public quote response (`response`) → app quote for `amountUnits` USDC. */
export function quoteFromTransak(raw: unknown, amountUnits: bigint): MxQuote {
  const q = obj(raw);
  const receiveCents = scaled(q.fiatAmount, 2);
  const feeCents = scaled(q.totalFee, 2);
  const rate = rateFrom(receiveCents, feeCents, amountUnits);
  if (receiveCents === null || feeCents === null || rate === null) throw new Error('Unexpected quote from the provider');
  return { amountUnits, rateMxn: rate, feeCents, receiveCents };
}

/** Sell widget parameters: locked amount, MXN to card, USDC on Polygon. */
export function widgetParams(args: {
  apiKey: string;
  referrerDomain: string;
  withdrawalId: string;
  userId: string;
  email: string | null;
  amountUnits: bigint;
  details: MxDetails | null;
}) {
  const params: Record<string, unknown> = {
    apiKey: args.apiKey,
    referrerDomain: args.referrerDomain,
    productsAvailed: 'SELL',
    fiatCurrency: 'MXN',
    cryptoCurrencyCode: 'USDC',
    network: 'polygon',
    // Transak wants a number. Withdrawals have at most 2 decimals (the app allows no more) and
    // small amounts: the number represents the exact decimal.
    cryptoAmount: decimalStringToNumber(fromScaled(args.amountUnits, 6)),
    paymentMethod: 'credit_debit_card',
    // Transak notifies the app (event) instead of showing the address: the app does the send.
    walletRedirection: true,
    partnerOrderId: args.withdrawalId,
    partnerCustomerId: args.userId,
    hideMenu: true,
  };
  if (args.email) params.email = args.email;
  if (args.details) {
    const d = args.details;
    params.userData = {
      firstName: d.firstName,
      lastName: d.lastName,
      email: args.email ?? undefined,
      mobileNumber: `+52${d.mobile}`,
      dob: d.dob,
      address: {
        addressLine1: d.addressLine1,
        addressLine2: d.addressLine2 || undefined,
        city: d.city,
        state: d.state,
        postCode: d.postCode,
        countryCode: 'MX',
      },
    };
  }
  return params as Record<string, unknown> & { userData?: unknown };
}

/** The only thing logged from a response: its keys (never values, which can carry personal data). */
export function summarizeForLog(data: unknown): string[] | string | null {
  if (Array.isArray(data)) return `array(${data.length})`;
  if (data && typeof data === 'object') return Object.keys(data).slice(0, 20);
  return null;
}
