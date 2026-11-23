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

/**
 * "1234.5" → "1,234.50". Trabaja con el texto (sin números de punto flotante) y trunca a 2 decimales:
 * nunca muestra más saldo del que hay.
 */
export function formatMoney(value: string | null) {
  if (value === null) return '—';
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(value.trim());
  if (!m) return value;
  const [, sign, whole, frac = ''] = m;
  return `${sign}${BigInt(whole).toLocaleString('en-US')}.${(frac + '00').slice(0, 2)}`;
}

/**
 * Nombre del titular para mostrar. En su entorno de prueba, Immersve reemplaza los datos del documento por
 * un perfil inventado ("test_…"): ese nombre no significa nada, así que se muestra "Cardholder"
 * (spec 006: sin avisos de prueba en pantalla).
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
