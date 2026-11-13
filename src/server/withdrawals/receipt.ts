import type { Withdrawal } from './store';
import { renderReceiptPdf, type ReceiptRow } from '@/server/receipt-pdf';

export { clean } from '@/server/receipt-pdf';

/** Comprobante PDF de un retiro completado. */
export async function buildReceiptPdf(w: Withdrawal, opts: { now?: Date } = {}): Promise<Uint8Array> {
  const cop = formatCop(w.copAmount ?? w.quote.estimatedCop);
  const copLabel = `${cop} COP`;
  const rows: ReceiptRow[] = [
    { label: 'Status', value: w.sandbox ? 'Sent (sandbox)' : 'Delivered' },
    { label: 'Date', value: formatDateOf(w.createdAt) },
    { label: 'You sent', value: `${w.amountUsdc} USDC` },
    { label: 'Fees', value: `${w.quote.feeTotalUsdc} USDC` },
    { label: 'Exchange rate', value: `1 USDC = ${formatCop(w.exchangeRate ?? w.quote.exchangeRate)} COP` },
    { label: 'Recipient gets', value: `approx. ${copLabel}`, highlight: true },
    { label: 'Network fee', value: 'Covered by the app' },
    { label: 'Recipient', value: w.holderName ?? '-' },
    { label: 'Bre-B key', value: w.keyValue, style: 'mono' },
    { label: 'From wallet', value: w.walletAddress, style: 'mono' },
    { label: 'Network', value: 'Polygon Amoy (testnet) - USDC' },
    { label: 'Payout provider', value: 'Mural Pay (simulated)' },
    { label: 'Reference', value: w.id, style: 'mono' },
  ];
  return renderReceiptPdf({
    title: `Transfer receipt ${w.id}`,
    subject: 'USDC to COP transfer via Bre-B',
    kind: 'TRANSFER RECEIPT',
    reference: w.id,
    headline: w.sandbox ? 'Transfer sent (sandbox)' : 'Transfer delivered',
    amount: copLabel,
    amountCaption: `approx. sent to ${w.holderName ?? w.keyValue} via Bre-B`,
    note: w.sandbox ? 'Sandbox: the payout provider is simulated. No real pesos were delivered.' : undefined,
    detailsTitle: 'TRANSFER DETAILS',
    rows,
    txTitle: 'ON-CHAIN DEPOSIT',
    txHash: w.depositTxHash,
    now: opts.now,
  });
}

function formatCop(v: string) {
  return Number(v).toLocaleString('es-CO', { maximumFractionDigits: 0 });
}

function formatDateOf(ms: number) {
  return `${new Date(ms).toLocaleString('en-US', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'short' })} (Bogota)`;
}
