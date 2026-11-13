import { describe, expect, it } from 'vitest';
import {
  errorCategory,
  normalizePayment,
  parseWebhook,
  stageFromPaymentStatus,
  stageFromWebhook,
} from '@/server/onramp/coinflow/mapping';

describe('coinflow mapping', () => {
  it('agrupa los rechazos en 4 categorías (criterio 6)', () => {
    expect(errorCategory('14', 'Invalid card number')).toBe('incorrect_card_details');
    expect(errorCategory(undefined, 'CVV mismatch')).toBe('incorrect_card_details');
    expect(errorCategory('51', 'Insufficient funds')).toBe('insufficient_funds');
    expect(errorCategory('63', 'Security violation')).toBe('contact_bank');
    expect(errorCategory('998', undefined)).toBe('contact_bank');
    expect(errorCategory('05', 'Do not honor')).toBe('card_declined');
    expect(errorCategory(undefined, undefined)).toBe('card_declined');
  });

  it('traduce los estados de pago de Coinflow', () => {
    expect(stageFromPaymentStatus('SETTLED')).toBe('paid');
    expect(stageFromPaymentStatus('DEPOSITED')).toBe('paid');
    expect(stageFromPaymentStatus('AUTHORIZED')).toBe('processing');
    expect(stageFromPaymentStatus('FAILED')).toBe('failed');
    expect(stageFromPaymentStatus('VOIDED')).toBe('failed');
    expect(stageFromPaymentStatus('REFUNDED')).toBe('refunded');
    expect(stageFromPaymentStatus('CHARGEBACK_LOST')).toBe('charged_back');
    expect(stageFromPaymentStatus('SOMETHING_NEW')).toBe('unknown');
  });

  it('traduce los eventos de webhook', () => {
    expect(stageFromWebhook('Settled')).toBe('paid');
    expect(stageFromWebhook('Card Payment Declined')).toBe('failed');
    expect(stageFromWebhook('Card Payment Suspected Fraud')).toBe('failed');
    expect(stageFromWebhook('Payment Pending Review')).toBe('in_review');
    expect(stageFromWebhook('Card Payment Authorized')).toBe('processing');
    expect(stageFromWebhook('Refund')).toBe('refunded');
    expect(stageFromWebhook('Card Payment Chargeback Opened')).toBe('charged_back');
    expect(stageFromWebhook('Card Payment Chargeback Won')).toBe('unknown');
  });

  it('parsea el webhook y toma el id de pago correcto en reembolsos', () => {
    const settled = parseWebhook({
      eventType: 'Settled',
      data: { id: 'pay_1', signature: '0xabc', webhookInfo: { purchaseId: 'p1' }, subtotal: { cents: 1000 } },
    });
    expect(settled).toMatchObject({ eventType: 'Settled', paymentId: 'pay_1', signature: '0xabc', purchaseId: 'p1', subtotalCents: 1000 });

    const refund = parseWebhook({ eventType: 'Refund', data: { id: 'refund_9', paymentId: 'pay_1' } });
    expect(refund?.paymentId).toBe('pay_1');

    expect(parseWebhook({ nope: true })).toBeNull();
    expect(parseWebhook('x')).toBeNull();
  });

  it('normaliza un pago de la API', () => {
    const p = normalizePayment({
      paymentId: 'pay_1',
      cardInfo: { status: 'SETTLED' },
      signature: '0xabc',
      totals: { subtotal: { cents: 2500 } },
      idempotencyKey: 'p2',
    });
    expect(p).toEqual({ paymentId: 'pay_1', status: 'SETTLED', signature: '0xabc', subtotalCents: 2500, purchaseId: 'p2' });
    expect(normalizePayment({ paymentId: 'x', webhookInfo: { purchaseId: 'p3' }, totals: {} })?.purchaseId).toBe('p3');
  });
});
