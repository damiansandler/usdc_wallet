import { describe, expect, it } from 'vitest';
import { buildTransferReceiptPdf, transferReceiptContent } from '@/server/transfers/receipt';
import type { Transfer } from '@/server/transfers/store';

// Spec 006, criterio 6: comprobante del envío de USDC. Sin direcciones de wallet, con el monto y el email.
const t: Transfer = {
  id: '9b2c7e10-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  senderId: 'did:privy:carlos',
  senderEmail: 'carlos@example.com',
  senderWallet: '0x1111111111111111111111111111111111111111',
  recipientId: 'did:privy:maria',
  recipientEmail: 'maria.gomez@example.com',
  recipientWallet: '0x2222222222222222222222222222222222222222',
  amount: 25_500_000n,
  status: 'confirmed',
  idempotencyKey: 'k',
  authorization: {} as Transfer['authorization'],
  expiresAt: 0,
  txHash: '0xda0b' + 'a'.repeat(56) + 'c66662',
  submittedAt: Date.parse('2026-11-23T19:10:00Z'),
  failureReason: null,
  createdAt: Date.parse('2026-11-23T19:09:00Z'),
  updatedAt: Date.parse('2026-11-23T19:10:05Z'),
};

describe('USDC transfer receipt', () => {
  it('shows the exact amount and the recipient email', () => {
    const c = transferReceiptContent(t);
    expect(c.amount).toBe('25.5 USDC');
    expect(c.amountCaption).toBe('sent to maria.gomez@example.com');
    expect(c.rows).toContainEqual({ label: 'To', value: 'maria.gomez@example.com' });
    expect(c.rows).toContainEqual({ label: 'They got', value: '25.5 USDC', highlight: true });
    expect(c.txHash).toBe(t.txHash);
  });

  it('never prints a wallet address (only the transaction hash)', () => {
    const text = JSON.stringify({ ...transferReceiptContent(t), txHash: undefined });
    expect(text).not.toMatch(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/);
    expect(text).not.toContain(t.senderWallet);
    expect(text).not.toContain(t.recipientWallet);
  });

  it('leaves the recipient out when it is asked to (shared demo account)', () => {
    const c = transferReceiptContent(t, { hideCounterparty: true });
    expect(JSON.stringify(c)).not.toContain(t.recipientEmail);
    expect(c.amountCaption).toBe('sent to a USDC Wallet user');
    expect(c.rows).toContainEqual({ label: 'To', value: 'a USDC Wallet user' });
  });

  it('renders a PDF', async () => {
    const bytes = await buildTransferReceiptPdf(t, { now: new Date('2026-11-23T19:20:00Z') });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
  });
});
