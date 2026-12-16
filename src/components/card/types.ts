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

/** "YYYYMM…" or "YYYY-MM…" → "MM/YY". */
export function expiryLabel(raw: string) {
  const d = raw.replace(/\D/g, '');
  return d.length >= 6 ? `${d.slice(4, 6)}/${d.slice(2, 4)}` : raw;
}
