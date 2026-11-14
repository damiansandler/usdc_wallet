import type { KycStatus } from '../types';

/**
 * Traducción de formatos de Immersve. Solo este directorio conoce sus nombres y estados.
 * Montos: el fondeo usa unidades USDC (6 decimales); el simulador de pagos usa centavos de USD.
 */

const UNITS_PER_CENT = 10_000n; // 10^(6-2)

export function unitsToCents(units: bigint): bigint {
  if (units % UNITS_PER_CENT !== 0n) throw new Error('Amount has more than 2 decimals');
  return units / UNITS_PER_CENT;
}

export function centsToUnits(cents: bigint): bigint {
  return cents * UNITS_PER_CENT;
}

/** "YYYYMM…" o "YYYY-MM…" → los primeros 6 dígitos (año y mes). */
function yearMonth(raw: string): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length < 6) throw new Error('Invalid card expiry');
  return digits.slice(0, 6);
}

/** Vencimiento para mostrar: "MM/YY". */
export function expiryLabel(raw: string): string {
  const ym = yearMonth(raw);
  return `${ym.slice(4, 6)}/${ym.slice(2, 4)}`;
}

/** Vencimiento para el simulador de pagos: "YYYYMM". */
export function simulatorExpiry(raw: string): string {
  return yearMonth(raw);
}

type Prerequisite = { stage?: string; type?: string; status?: string; actionType?: string; params?: { kycUrl?: string; status?: string } };

export type KycView = {
  kyc: KycStatus;
  kycUrl: string | null;
  needsPhone: boolean;
  needsEmail: boolean;
  needsExpectedSpend: boolean;
};

/** Estado de la verificación de identidad a partir de los "spending prerequisites" de Immersve. */
export function kycFromPrerequisites(body: unknown): KycView {
  const items: Prerequisite[] = Array.isArray((body as { prerequisites?: unknown })?.prerequisites)
    ? ((body as { prerequisites: Prerequisite[] }).prerequisites)
    : [];
  const kycItem = items.find((i) => i.stage === 'kyc' && i.type === 'kyc');
  const aml = items.find((i) => i.stage === 'aml');
  const missing = (type: string) => items.some((i) => i.stage === 'kyc' && i.type === type && i.status !== 'ok');

  let kyc: KycStatus;
  if (kycItem && kycItem.status !== 'ok') {
    if (kycItem.status === 'blocked' || kycItem.params?.status === 'kyc_check_failed') kyc = 'rejected';
    else if (kycItem.status === 'pending') kyc = 'pending';
    else kyc = 'required';
  } else {
    // Identidad ok: falta que el chequeo AML termine para poder emitir.
    kyc = aml && aml.status !== 'ok' ? (aml.status === 'blocked' ? 'rejected' : 'pending') : 'approved';
  }

  return {
    kyc,
    kycUrl: kycItem?.params?.kycUrl ?? null,
    needsPhone: missing('contact_phone'),
    needsEmail: missing('contact_email'),
    needsExpectedSpend: missing('expected_spend_amount'),
  };
}
