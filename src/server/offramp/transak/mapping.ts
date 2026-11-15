import { getAddress, isAddress } from 'viem';
import { decimalStringToNumber, fromScaled, numberToDecimalString, toScaled } from '@/server/offramp/amounts';
import type { MxDetails, MxOrder, MxOrderStatus, MxQuote } from '@/server/mx-withdrawals/types';

/**
 * Traducción Transak ↔ app. Es el único lugar (junto con `api.ts` y `http.ts`) que conoce los
 * nombres, estados y formatos de Transak. Transak manda montos como `number`: se convierten a
 * decimales exactos en la frontera y nunca se opera con floats.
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

/** number de Transak → entero escalado. Redondea el ruido de float (0.1 + 0.2) al decimal pedido. */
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

/** Pesos por USDC con 2 decimales, a partir de lo bruto (lo que recibe + comisión) y los USDC. */
function rateFrom(receiveCents: bigint | null, feeCents: bigint | null, units: bigint | null): string | null {
  if (receiveCents === null || feeCents === null || !units) return null;
  const gross = receiveCents + feeCents;
  // centavos de peso por USDC = gross * 10^6 / units, redondeado al centavo
  const rateCents = (gross * 1_000_000n * 2n + units) / (units * 2n);
  return fromScaled(rateCents, 2).replace(/^(\d+)$/, '$1.00').replace(/^(\d+\.\d)$/, '$10');
}

export function orderFromTransak(raw: unknown): MxOrder {
  const o = obj(raw);
  // Verificado en staging (2026-11-14): en una venta la dirección de depósito viene en
  // `cryptoPaymentData.paymentAddress`; `walletAddress` no viene. Se acepta cualquiera de las dos.
  const wallet = str(obj(o.cryptoPaymentData).paymentAddress) ?? str(o.walletAddress);
  const receiveCents = scaled(o.fiatAmount, 2);
  const feeCents = scaled(o.totalFeeInFiat, 2);
  const cryptoUnits = scaled(o.cryptoAmount, 6);
  // Verificado en staging: la tarjeta de cobro viene en `cardDetails` con `last4`. Nunca se lee otro dato de la tarjeta.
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

/** Respuesta de la cotización pública (`response`) → cotización de la app para `amountUnits` USDC. */
export function quoteFromTransak(raw: unknown, amountUnits: bigint): MxQuote {
  const q = obj(raw);
  const receiveCents = scaled(q.fiatAmount, 2);
  const feeCents = scaled(q.totalFee, 2);
  const rate = rateFrom(receiveCents, feeCents, amountUnits);
  if (receiveCents === null || feeCents === null || rate === null) throw new Error('Unexpected quote from the provider');
  return { amountUnits, rateMxn: rate, feeCents, receiveCents };
}

/** Parámetros del widget de venta: monto bloqueado, MXN a tarjeta, USDC en Polygon. */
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
    // Transak pide un number. Los retiros tienen como máximo 2 decimales (la app no deja más) y
    // montos chicos: el number representa el decimal exacto.
    cryptoAmount: decimalStringToNumber(fromScaled(args.amountUnits, 6)),
    paymentMethod: 'credit_debit_card',
    // Transak avisa a la app (evento) en vez de mostrar la dirección: el envío lo hace la app.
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

/** Lo único que se registra de una respuesta: sus claves (nunca valores, que pueden traer datos personales). */
export function summarizeForLog(data: unknown): string[] | string | null {
  if (Array.isArray(data)) return `array(${data.length})`;
  if (data && typeof data === 'object') return Object.keys(data).slice(0, 20);
  return null;
}
