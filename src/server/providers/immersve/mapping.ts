import type { KycStatus } from '@/server/cards/types';

/**
 * Translation of Immersve formats. Only this directory knows its names and states.
 * Amounts: funding uses USDC units (6 decimals); the payment simulator uses USD cents.
 */

const UNITS_PER_CENT = 10_000n; // 10^(6-2)

export function unitsToCents(units: bigint): bigint {
  if (units % UNITS_PER_CENT !== 0n) throw new Error('Amount has more than 2 decimals');
  return units / UNITS_PER_CENT;
}

export function centsToUnits(cents: bigint): bigint {
  return cents * UNITS_PER_CENT;
}

/** "YYYYMM…" or "YYYY-MM…" → the first 6 digits (year and month). */
function yearMonth(raw: string): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length < 6) throw new Error('Invalid card expiry');
  return digits.slice(0, 6);
}

/** Expiry for display: "MM/YY". */
export function expiryLabel(raw: string): string {
  const ym = yearMonth(raw);
  return `${ym.slice(4, 6)}/${ym.slice(2, 4)}`;
}

/** Expiry for the payment simulator: "YYYYMM". */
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

/** Identity verification status from Immersve's "spending prerequisites". */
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
    // Identity ok: the AML check still has to finish before a card can be issued.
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
