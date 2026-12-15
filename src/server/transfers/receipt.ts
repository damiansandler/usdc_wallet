import 'server-only';
import { formatDate, renderReceiptPdf, type ReceiptRow } from '@/server/receipt-pdf';
import { SOMEONE } from '@/server/shared-account';
import { fmtUsdc } from './flow';
import type { Transfer } from './store';

/**
 * PDF receipt for a confirmed USDC send (spec 006, criterion 6). Read-only: it does not change the send.
 * No wallet addresses (like the public view of the send): the recipient is shown by email.
 */
export function buildTransferReceiptPdf(t: Transfer, opts: { now?: Date; hideCounterparty?: boolean } = {}): Promise<Uint8Array> {
  return renderReceiptPdf({ ...transferReceiptContent(t, opts), now: opts.now });
}

/** What the receipt says (separate from the PDF drawing so it can be tested). */
export function transferReceiptContent(t: Transfer, { hideCounterparty = false } = {}) {
  const recipient = hideCounterparty ? SOMEONE : t.recipientEmail;
  const amount = `${fmtUsdc(t.amount)} USDC`;
  const rows: ReceiptRow[] = [
    { label: 'Status', value: 'Delivered' },
    { label: 'Date', value: formatDate(t.submittedAt ?? t.createdAt) },
    { label: 'They got', value: amount, highlight: true },
    { label: 'Fee', value: '0.00 USDC' },
    { label: 'Network fee', value: 'Covered by the app' },
    { label: 'To', value: recipient },
    { label: 'Network', value: 'Polygon - USDC' },
    { label: 'Reference', value: t.id, style: 'mono' },
  ];
  return {
    title: `USDC transfer receipt ${t.id}`,
    subject: 'USDC transfer to another user',
    kind: 'TRANSFER RECEIPT',
    reference: t.id,
    headline: 'USDC sent',
    amount,
    amountCaption: `sent to ${recipient}`,
    detailsTitle: 'TRANSFER DETAILS',
    rows,
    txTitle: 'ON-CHAIN TRANSFER',
    txHash: t.txHash,
  };
}
