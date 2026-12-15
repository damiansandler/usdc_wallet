import type { Withdrawal } from './store';
import { renderReceiptPdf, type ReceiptRow } from '@/server/receipt-pdf';
import { SOME_BANK } from '@/server/shared-account';
import { formatCop } from '@/lib/format';

export { clean } from '@/server/receipt-pdf';

/** PDF receipt for a completed withdrawal. */
export function buildReceiptPdf(w: Withdrawal, opts: { now?: Date; hideCounterparty?: boolean } = {}): Promise<Uint8Array> {
  return renderReceiptPdf({ ...withdrawalReceiptContent(w, opts), now: opts.now });
}

/** Receipt contents (separate so it can be tested without reading the PDF). */
export function withdrawalReceiptContent(w: Withdrawal, { hideCounterparty = false } = {}) {
  const cop = formatCop(w.copAmount ?? w.quote.estimatedCop);
  const copLabel = `${cop} COP`;
  const recipient: ReceiptRow[] = hideCounterparty
    ? [{ label: 'Recipient', value: SOME_BANK }]
    : [
        { label: 'Recipient', value: w.holderName ?? '-' },
        { label: 'Bre-B key', value: w.keyValue, style: 'mono' },
      ];
  const rows: ReceiptRow[] = [
    { label: 'Status', value: w.sandbox ? 'Sent' : 'Delivered' },
    { label: 'Date', value: formatDateOf(w.createdAt) },
    { label: 'You sent', value: `${w.amountUsdc} USDC` },
    { label: 'Fees', value: `${w.quote.feeTotalUsdc} USDC` },
    { label: 'Exchange rate', value: `1 USDC = approx. ${formatCop(w.exchangeRate ?? w.quote.exchangeRate)} COP` },
    { label: 'Recipient gets', value: `approx. ${copLabel}`, highlight: true },
    { label: 'Network fee', value: 'Covered by the app' },
    ...recipient,
    { label: 'From wallet', value: w.walletAddress, style: 'mono' },
    { label: 'Network', value: 'Polygon - USDC' },
    { label: 'Payout provider', value: 'Mural Pay' },
    { label: 'Reference', value: w.id, style: 'mono' },
  ];
  return {
    title: `Transfer receipt ${w.id}`,
    subject: 'USDC to COP transfer via Bre-B',
    kind: 'TRANSFER RECEIPT',
    reference: w.id,
    headline: w.sandbox ? 'Transfer sent' : 'Transfer delivered',
    amount: copLabel,
    amountCaption: `approx. sent to ${hideCounterparty ? SOME_BANK : (w.holderName ?? w.keyValue)} via Bre-B`,
    detailsTitle: 'TRANSFER DETAILS',
    rows,
    txTitle: 'ON-CHAIN DEPOSIT',
    txHash: w.depositTxHash,
  };
}

function formatDateOf(ms: number) {
  return `${new Date(ms).toLocaleString('en-US', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' })} (Bogota)`;
}
