/** Fixes from the impeccable critique (2026-11-23): card and signing window (src/lib/ui/card.ts, sign.ts). */
import { describe, expect, it } from 'vitest';
import type { CardPayment } from '@/components/card/types';
import { cardHint, embossedLabel, isPlaceholderHolder, purchaseDone, purchaseOutcome, revealErrorText } from '@/lib/ui/card';
import { cardPaymentPrompt, cashPrompt, mxPrompt, usdcPrompt } from '@/lib/ui/sign';

const SANDBOX_HOLDER = 'test_RXhLJZwCJj PASSALL SiZcThPwcQ';

describe('card identity', () => {
  it('recognises the issuer placeholder holder name', () => {
    expect(isPlaceholderHolder(SANDBOX_HOLDER)).toBe(true);
    expect(isPlaceholderHolder('JUAN PEREZ')).toBe(false);
    expect(isPlaceholderHolder(null)).toBe(true);
    expect(isPlaceholderHolder('  ')).toBe(true);
  });

  it('never prints the placeholder embossed name on the card', () => {
    // The test issuer returns the made-up name in uppercase and without "_" ("TESTRXHLJZWCJJ SIZCTHPWCQ").
    expect(embossedLabel('TESTRXHLJZWCJJ SIZCTHPWCQ', SANDBOX_HOLDER)).toBeNull();
    expect(embossedLabel('test_abc def', null)).toBeNull();
    expect(embossedLabel('JUAN PEREZ', 'JUAN PEREZ')).toBe('JUAN PEREZ');
    expect(embossedLabel(undefined, 'JUAN PEREZ')).toBeNull();
  });
});

describe('card hint under the actions', () => {
  const base = { loading: false, shown: false, frozen: false, revealError: null };
  it('shows the reveal error there, next to the Show card details button', () => {
    expect(cardHint({ ...base, revealError: "Couldn't load your card details. Try again." })).toEqual({ text: "Couldn't load your card details. Try again.", error: true });
  });
  it('keeps the other states', () => {
    // While loading and at rest, the button already says it: the line stays empty.
    expect(cardHint({ ...base, loading: true }).text).toBe('');
    expect(cardHint({ ...base, shown: true }).text).toMatch(/hide on their own/);
    expect(cardHint({ ...base, frozen: true }).text).toMatch(/^Frozen/);
    expect(cardHint(base)).toEqual({ text: '', error: false });
  });
});

describe('reveal error text', () => {
  it('does not repeat "Try again" when the server already says it', () => {
    expect(revealErrorText('The card service is unavailable. Nothing was charged or moved. Try again later.')).toBe('The card service is unavailable. Nothing was charged or moved. Try again later.');
    expect(revealErrorText('Card not active')).toBe('Card not active. Try again.');
    expect(revealErrorText(null)).toBe("Couldn't load your card details. Try again.");
  });
});

describe('test purchase ends on the receipt ticket', () => {
  const payment: CardPayment = {
    id: 'p1',
    merchant: 'Test Store',
    amountUsdc: '1.000000',
    status: 'collected',
    declineReason: null,
    refundStatus: null,
    txHash: null,
    refundTxHash: null,
    createdAt: Date.UTC(2026, 10, 23, 22, 0),
  };
  it('builds the ticket with store, card, status and date', () => {
    const done = purchaseDone(payment, '3541');
    expect(done.title).toBe('Payment approved');
    expect(done.subtitle).toBe('at Test Store');
    expect(done.ticket.label).toBe('You paid');
    expect(done.ticket.amount).toBe('$1.00');
    expect(done.ticket.unit).toBe('USD');
    const rows = Object.fromEntries(done.ticket.rows.map((r) => [r.label, r.value]));
    expect(rows.Store).toBe('Test Store');
    expect(rows.Card).toBe('•••• 3541');
    expect(rows.Status).toBe('Approved');
    expect(rows['Network fee']).toBe('Free');
    expect(rows.Date).toMatch(/2026/);
  });
  it('says the money is still being collected when it is', () => {
    const rows = purchaseDone({ ...payment, status: 'collecting' }, '3541').ticket.rows;
    expect(rows.find((r) => r.label === 'Status')?.value).toBe('Approved · collecting');
  });
});

describe('a test purchase is approved only when the card network said so', () => {
  const at = (status: CardPayment['status'], declineReason: string | null = null): CardPayment => ({
    id: 'p1', merchant: 'Test Store', amountUsdc: '2.000000', status, declineReason, refundStatus: null, txHash: null, refundTxHash: null, createdAt: 0,
  });
  it('approved, collecting and collected show the receipt', () => {
    for (const status of ['approved', 'collecting', 'collected'] as const) expect(purchaseOutcome(at(status))).toEqual({ kind: 'approved' });
  });
  it('signed without an answer is neither approved nor declined, and stays the same payment', () => {
    for (const status of ['signed', 'created'] as const) {
      const o = purchaseOutcome(at(status));
      expect(o).toMatchObject({ kind: 'checking' });
      expect('text' in o && o.text).toMatch(/Check Card transactions before trying again/);
      expect('text' in o && o.text).not.toMatch(/approved|Nothing was charged/i);
    }
  });
  it('the ones that ended say why', () => {
    expect(purchaseOutcome(at('declined', 'Card frozen'))).toEqual({ kind: 'failed', text: 'Declined at Test Store: Card frozen. No money was moved.' });
    expect(purchaseOutcome(at('expired'))).toMatchObject({ kind: 'failed' });
    expect(purchaseOutcome(at('not_collected'))).toMatchObject({ kind: 'failed' });
  });
});

describe('signing window speaks in plain words', () => {
  it('card payment names amount, store and card, and the button names the amount', () => {
    const p = cardPaymentPrompt('1.000000', 'Test Store', '3541');
    expect(p.description).toBe('Pay $1.00 at Test Store with your card ••••\u00a03541. No network fee.');
    expect(p.buttonText).toBe('Pay $1.00');
  });
  it('cash to Colombia names the person and the dollars', () => {
    const p = cashPrompt('25', 'Simulated Holder');
    expect(p.description).toBe('Send $25.00 to Simulated Holder in Colombia. They get pesos in their bank (Bre-B).');
    expect(p.buttonText).toBe('Send $25.00');
  });
  it('USDC send and Mexico withdrawal name the amount on the button', () => {
    expect(usdcPrompt('1.5', 'ana@example.com')).toEqual({ title: 'Confirm transfer', description: 'Send 1.50 USDC to ana@example.com.', buttonText: 'Send 1.50 USDC' });
    expect(mxPrompt('10').buttonText).toBe('Withdraw $10.00');
  });
});

describe('success screen rows', () => {
  it('folds only the technical rows (anything to copy or open) into Technical details', async () => {
    const { splitReceiptRows } = await import('@/lib/ui/receipt');
    const { main, technical } = splitReceiptRows([
      { label: 'You sent', value: '$1.00' },
      { label: 'Bre-B key', value: 'pepe', mono: true },
      { label: 'Transak order', value: 'abc…', mono: true, copy: 'abcdef' },
      { label: 'Transaction', value: '0x12…34', href: 'https://x/tx', copy: '0x1234' },
      { label: 'Date', value: 'Nov 23' },
    ]);
    expect(main.map((r) => r.label)).toEqual(['You sent', 'Bre-B key', 'Date']);
    expect(technical.map((r) => r.label)).toEqual(['Transak order', 'Transaction']);
  });
});
