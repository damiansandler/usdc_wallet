import 'server-only';
import { renderReceiptPdf, type ReceiptRow } from '@/server/receipt-pdf';
import { ASSUMED_PAID_TESTNET, fmt } from './flow';
import type { MxWithdrawal } from './store';

const mxn = (cents: bigint | null) => (cents === null ? '-' : `${(Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`);

/** PDF receipt for a completed Mexico withdrawal. No personal or card data (only the last 4 digits). */
export async function buildMxReceiptPdf(w: MxWithdrawal, opts: { now?: Date } = {}): Promise<Uint8Array> {
  const received = mxn(w.finalReceiveCents ?? w.quoteReceiveCents);
  const rows: ReceiptRow[] = [
    { label: 'Status', value: 'Pesos sent to your card' },
    { label: 'Date', value: new Date(w.completedAt ?? w.updatedAt).toLocaleString('en-US', { timeZone: 'America/Mexico_City', dateStyle: 'medium', timeStyle: 'short' }) + ' (Mexico City)' },
    { label: 'You withdrew', value: `${fmt(w.amount)} USDC` },
    { label: 'Exchange rate', value: `1 USDC = ${w.finalRate ?? w.quoteRate ?? '-'} MXN` },
    { label: 'Transak fee', value: mxn(w.finalFeeCents ?? w.quoteFeeCents) },
    { label: 'You received', value: received, highlight: true },
    { label: 'Network fee', value: 'Covered by the app' },
    { label: 'Card', value: w.cardLast4 ? `**** ${w.cardLast4}` : 'Your debit card' },
    { label: 'Transak order', value: w.transakOrderId ?? '-', style: 'mono' },
    { label: 'Network', value: 'Polygon - USDC' },
    { label: 'Payout provider', value: 'Transak' },
    { label: 'Reference', value: w.id, style: 'mono' },
  ];
  return renderReceiptPdf({
    title: `Withdrawal receipt ${w.id}`,
    subject: 'USDC to MXN withdrawal via Transak',
    kind: 'WITHDRAWAL RECEIPT',
    reference: w.id,
    headline: 'Pesos sent to your card',
    amount: received,
    amountCaption: 'paid by Transak to your debit card in Mexico',
    // If Transak did not confirm the payment, the receipt says so: it is a state fact, not a testnet notice.
    note: w.providerStatus === ASSUMED_PAID_TESTNET ? "Transak didn't confirm this payment; the app marked it as sent after 30 seconds." : undefined,
    detailsTitle: 'WITHDRAWAL DETAILS',
    rows,
    txTitle: 'ON-CHAIN TRANSFER',
    txHash: w.depositTxHash,
    now: opts.now,
  });
}
