import 'server-only';
import { formatDate, renderReceiptPdf, type ReceiptRow } from '@/server/receipt-pdf';
import { fmtUsdc } from './flow';
import type { Transfer } from './store';

/**
 * Comprobante PDF de un envío de USDC confirmado (spec 006, criterio 6). Solo lectura: no cambia el envío.
 * Sin direcciones de wallet (como la vista pública del envío): el destinatario va por email.
 */
export function buildTransferReceiptPdf(t: Transfer, opts: { now?: Date } = {}): Promise<Uint8Array> {
  return renderReceiptPdf({ ...transferReceiptContent(t), now: opts.now });
}

/** Lo que dice el comprobante (separado del dibujo del PDF para poder probarlo). */
export function transferReceiptContent(t: Transfer) {
  const amount = `${fmtUsdc(t.amount)} USDC`;
  const rows: ReceiptRow[] = [
    { label: 'Status', value: 'Delivered' },
    { label: 'Date', value: formatDate(t.submittedAt ?? t.createdAt) },
    { label: 'They got', value: amount, highlight: true },
    { label: 'Fee', value: '0.00 USDC' },
    { label: 'Network fee', value: 'Covered by the app' },
    { label: 'To', value: t.recipientEmail },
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
    amountCaption: `sent to ${t.recipientEmail}`,
    detailsTitle: 'TRANSFER DETAILS',
    rows,
    txTitle: 'ON-CHAIN TRANSFER',
    txHash: t.txHash,
  };
}
