/** Client types for the virtual card (contract in openapi.yaml, specs/004-virtual-card-immersve). */

export type CardStage = 'not_started' | 'login_required' | 'kyc_required' | 'kyc_pending' | 'kyc_rejected' | 'ready' | 'active';

export type CardView = {
  last4: string;
  expiry: string;
  holderName: string | null;
  nickname: string | null;
  frozen: boolean;
  pinSet: boolean;
};

export type CardState = {
  stage: CardStage;
  kycUrl: string | null;
  needsPhone: boolean;
  card: CardView | null;
  availableUsdc: string | null;
  mirror: 'off' | 'synced' | 'pending';
};

export type CardPayment = {
  id: string;
  merchant: string;
  amountUsdc: string;
  status: 'created' | 'signed' | 'declined' | 'approved' | 'collecting' | 'collected' | 'not_collected' | 'expired';
  declineReason: string | null;
  refundStatus: 'refund_requested' | 'refunding' | 'refunded' | null;
  txHash: string | null;
  refundTxHash: string | null;
  createdAt: number;
};

/** Full card details, read by the browser directly from Immersve (they never pass through our server). */
export type SecureDetails = { pan: string; expiry: string; cvv: string; name: string | null };

/**
 * "1234.5" → "1,234.50". Works on the text (no floating-point numbers) and truncates to 2 decimals:
 * never shows more balance than there is.
 */
export function formatMoney(value: string | null) {
  if (value === null) return '—';
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(value.trim());
  if (!m) return value;
  const [, sign, whole, frac = ''] = m;
  return `${sign}${BigInt(whole).toLocaleString('en-US')}.${(frac + '00').slice(0, 2)}`;
}

/**
 * Cardholder name to display. In its test environment, Immersve replaces the document's data with
 * an invented profile ("test_…"): that name means nothing, so "Cardholder" is shown
 * (spec 006: no test notices on screen).
 */
export function holderLabel(name: string | null | undefined): string {
  if (!name?.trim()) return '—';
  return /^test_/i.test(name.trim()) ? 'Cardholder' : name;
}

/** "YYYYMM…" o "YYYY-MM…" → "MM/YY". */
export function expiryLabel(raw: string) {
  const d = raw.replace(/\D/g, '');
  return d.length >= 6 ? `${d.slice(4, 6)}/${d.slice(2, 4)}` : raw;
}

export function firstName(holderName: string | null, email: string) {
  const fromCard = holderName?.trim().split(/\s+/)[0];
  if (fromCard) return fromCard.charAt(0) + fromCard.slice(1).toLowerCase();
  const fromEmail = email.split('@')[0].split(/[._-]+/)[0] ?? '';
  return fromEmail ? fromEmail.charAt(0).toUpperCase() + fromEmail.slice(1) : '';
}
