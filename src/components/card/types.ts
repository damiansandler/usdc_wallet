/** Tipos del cliente para la tarjeta virtual (contrato en openapi.yaml, specs/004-virtual-card-immersve). */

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

/** Datos completos de la tarjeta, leídos por el navegador directo de Immersve (nunca pasan por nuestro servidor). */
export type SecureDetails = { pan: string; expiry: string; cvv: string; name: string | null };

export function formatMoney(value: string | null) {
  if (value === null) return '—';
  const n = Number(value);
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
