/**
 * Traducción entre los formatos de Coinflow y los tipos propios de la app.
 * Los nombres y estados de Coinflow solo viven en `src/server/onramp/coinflow/`.
 */

/** Etapa de una compra según lo que informa Coinflow (sin mirar la red). */
export type PaymentStage = 'processing' | 'in_review' | 'paid' | 'failed' | 'refunded' | 'charged_back' | 'unknown';

/** Los 4 mensajes de error que ve el usuario (specs/001-add-funds/spec.md, Errores). */
export type ErrorCategory = 'incorrect_card_details' | 'insufficient_funds' | 'contact_bank' | 'card_declined';

export const ERROR_MESSAGES: Record<ErrorCategory, string> = {
  incorrect_card_details: 'Please check your card number, CVV and expiration date, and try again.',
  insufficient_funds: 'Your card has insufficient funds or reached its limit. Try a different card.',
  contact_bank: 'Your bank needs to authorize this purchase. Call your bank, authorize the payment and try again.',
  card_declined: 'Your card was declined. Try a different card or contact your bank.',
};

/** `cardInfo.status` del pago (según la referencia de la API de Coinflow). */
export function stageFromPaymentStatus(status: string | null | undefined): PaymentStage {
  switch (status) {
    case 'SETTLED':
    case 'DEPOSITED':
    case 'CHARGEBACK_WON':
      return 'paid';
    case 'AUTHORIZED':
      return 'processing';
    case 'FAILED':
    case 'VOIDED':
    case 'EXPIRED':
      return 'failed';
    case 'REFUNDED':
      return 'refunded';
    case 'CHARGEBACK':
    case 'CHARGEBACK_LOST':
      return 'charged_back';
    default:
      return 'unknown';
  }
}

/** Tipo de evento del webhook (versión 3). `unknown` = el evento no cambia el estado. */
export function stageFromWebhook(eventType: string): PaymentStage {
  switch (eventType) {
    case 'Settled':
      return 'paid';
    case 'Card Payment Authorized':
      return 'processing';
    case 'Payment Pending Review':
      return 'in_review';
    case 'Card Payment Declined':
    case 'Card Payment Suspected Fraud':
    case 'Payment Expiration':
      return 'failed';
    case 'Refund':
      return 'refunded';
    case 'Card Payment Chargeback Opened':
    case 'Card Payment Chargeback Lost':
      return 'charged_back';
    default:
      return 'unknown';
  }
}

// Códigos de rechazo del emisor (ISO 8583) y de Coinflow. Los de "contactá a tu banco" son los que
// exigen que el titular autorice la compra con su banco (común en compras de cripto).
const CONTACT_BANK = new Set(['9', '09', '63', '78', '83', '93', '103', '998']);
const INSUFFICIENT = new Set(['51', '61', '65']);
const INCORRECT = new Set(['14', '54', '82', 'N7']);

export function errorCategory(code: string | null | undefined, description: string | null | undefined): ErrorCategory {
  const c = (code ?? '').trim().toUpperCase();
  const d = (description ?? '').toLowerCase();
  if (CONTACT_BANK.has(c)) return 'contact_bank';
  if (INSUFFICIENT.has(c) || /insufficient|exceeds.*limit|over limit/.test(d)) return 'insufficient_funds';
  if (INCORRECT.has(c) || /cvv|cvc|expir|invalid card|card number|incorrect/.test(d)) return 'incorrect_card_details';
  if (/contact.*(bank|issuer)|authoriz.*issuer/.test(d)) return 'contact_bank';
  return 'card_declined';
}

export type WebhookEvent = {
  eventType: string;
  /** Id del pago original (en `Refund`, `data.id` es el del reembolso). */
  paymentId: string;
  signature: string | null;
  purchaseId: string | null;
  subtotalCents: number | null;
  declineCode: string | null;
  declineDescription: string | null;
};

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);

export function parseWebhook(body: unknown): WebhookEvent | null {
  const b = obj(body);
  const data = obj(b?.data);
  const eventType = str(b?.eventType);
  if (!b || !data || !eventType) return null;
  const paymentId = eventType === 'Refund' ? str(data.paymentId) ?? str(data.id) : str(data.id) ?? str(data.paymentId);
  if (!paymentId) return null;
  const cents = obj(data.subtotal)?.cents;
  return {
    eventType,
    paymentId,
    signature: str(data.signature),
    purchaseId: str(obj(data.webhookInfo)?.purchaseId),
    subtotalCents: typeof cents === 'number' ? cents : null,
    declineCode: str(data.declineCode),
    declineDescription: str(data.declineDescription),
  };
}

export type CoinflowPayment = {
  paymentId: string;
  /** `cardInfo.status` (AUTHORIZED, SETTLED, FAILED…). */
  status: string | null;
  /** Hash de la liquidación on-chain. */
  signature: string | null;
  subtotalCents: number | null;
  /** Id de nuestra compra: viaja en `webhookInfo.purchaseId` y como `idempotencyKey`. */
  purchaseId: string | null;
};

export function normalizePayment(raw: unknown): CoinflowPayment | null {
  const r = obj(raw);
  const paymentId = str(r?.paymentId) ?? str(r?._id);
  if (!r || !paymentId) return null;
  const cents = obj(obj(r.totals)?.subtotal)?.cents;
  return {
    paymentId,
    status: str(obj(r.cardInfo)?.status) ?? str(r.status),
    signature: str(r.signature),
    subtotalCents: typeof cents === 'number' ? cents : null,
    purchaseId: str(obj(r.webhookInfo)?.purchaseId) ?? str(r.idempotencyKey),
  };
}
