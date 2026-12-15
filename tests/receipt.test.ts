import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildReceiptPdf, clean, withdrawalReceiptContent } from '@/server/co-withdrawals/receipt';
import type { Withdrawal } from '@/server/co-withdrawals/store';

const sample: Withdrawal = {
  id: '3f2b9c1e-7a4d-4e8b-9c1a-2b3c4d5e6f70',
  userId: 'u',
  email: 'user@example.com',
  walletAddress: '0x3bEf550Ffec2b4258250109b875055CcbAcFC100',
  amountUsdc: '25',
  rail: 'bre-b',
  keyValue: '@CBPRUEBA',
  holderName: 'José Pérez Ñúñez',
  recipient: { firstName: 'José', lastName: 'Pérez Ñúñez' },
  quote: {
    ok: true, rail: 'bre-b', amountUsdc: '25', exchangeRate: '3950', exchangeFeePercent: '1', transactionFeeUsdc: '0',
    feeTotalUsdc: '0.25', estimatedCop: '97762.5', minAmountUsdc: '0.01', expiresAt: null,
  },
  status: 'completed',
  providerPayoutId: 'p',
  idempotencyKey: 'k',
  depositAddress: '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5',
  authorization: null,
  depositTxHash: '0x2a809f5e2d8b1c4a7f3e6d9c0b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3dc014a7',
  depositSubmittedAt: 0,
  depositCredited: true,
  providerBalanceBefore: '100',
  fiatStatus: 'pending',
  copAmount: '97762.5',
  exchangeRate: '3950',
  sandbox: true,
  notice: null,
  failureReason: null,
  createdAt: Date.parse('2026-11-12T03:23:00Z'),
  updatedAt: Date.parse('2026-11-12T03:23:10Z'),
};

describe('PDF receipt', () => {
  it('builds a valid one-page PDF with metadata', async () => {
    const bytes = await buildReceiptPdf(sample, { now: new Date('2026-11-12T03:30:00Z') });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe(`Transfer receipt ${sample.id}`);
    if (process.env.RECEIPT_OUT) writeFileSync(process.env.RECEIPT_OUT, bytes);
  });

  it('leaves the recipient out when it is asked to (shared demo account)', () => {
    const shown = JSON.stringify(withdrawalReceiptContent(sample));
    expect(shown).toContain('@CBPRUEBA');
    expect(shown).toContain('José Pérez Ñúñez');
    const hidden = JSON.stringify(withdrawalReceiptContent(sample, { hideCounterparty: true }));
    expect(hidden).not.toContain('@CBPRUEBA');
    expect(hidden).not.toContain('José Pérez');
    expect(hidden).toContain('sent to a bank account via Bre-B');
  });

  it('the pesos and the rate are an estimate, as on the screens', () => {
    const { rows, amountCaption } = withdrawalReceiptContent(sample);
    const value = (label: string) => rows.find((r) => r.label === label)!.value;
    expect(value('Exchange rate')).toMatch(/^1 USDC = approx\. [\d,.]+ COP$/);
    expect(value('Recipient gets')).toMatch(/^approx\. /);
    expect(amountCaption).toMatch(/^approx\. /);
  });

  it('keeps Spanish characters and replaces the ones Helvetica cannot encode', () => {
    expect(clean('José Pérez Ñúñez')).toBe('José Pérez Ñúñez');
    expect(clean('≈ 39 COP — ok')).toBe('~ 39 COP - ok');
    expect(clean('Zoë 🚀')).toBe('Zoë ?');
  });
});
