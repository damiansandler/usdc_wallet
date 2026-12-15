import { renderReceiptPdf, formatDate } from '@/server/receipt-pdf';
import { fmtUsd, fmtUsdc } from './flow';
import type { Purchase } from './store';

/** PDF receipt for a deposited purchase (Add funds). */
export function buildPurchaseReceiptPdf(p: Purchase, opts: { now?: Date } = {}): Promise<Uint8Array> {
  const amount = `${fmtUsdc(p.amount)} USDC`;
  return renderReceiptPdf({
    title: `Purchase receipt ${p.id}`,
    subject: 'USDC purchase with card via Coinflow',
    kind: 'PURCHASE RECEIPT',
    reference: p.id,
    headline: 'Funds added',
    amount,
    amountCaption: `added to your wallet, paid with card (USD ${fmtUsd(p.totalCents)})`,
    detailsTitle: 'PURCHASE DETAILS',
    rows: [
      { label: 'Status', value: 'Deposited' },
      { label: 'Date', value: formatDate(p.depositedAt ?? p.updatedAt) },
      { label: 'You received', value: amount, highlight: true },
      { label: 'Card fee', value: `USD ${fmtUsd(p.fees.cardCents)}` },
      { label: 'Chargeback protection', value: `USD ${fmtUsd(p.fees.chargebackProtectionCents)}` },
      { label: 'Network fees', value: `USD ${fmtUsd(p.fees.gasCents + p.fees.networkCents + p.fees.fxCents)}` },
      { label: 'Total paid', value: `USD ${fmtUsd(p.totalCents)}`, highlight: true },
      { label: 'To wallet', value: p.walletAddress, style: 'mono' },
      { label: 'Network', value: 'Polygon - USDC' },
      { label: 'Card processor', value: 'Coinflow' },
      { label: 'Payment ID', value: p.coinflowPaymentId ?? '-', style: 'mono' },
      { label: 'Reference', value: p.id, style: 'mono' },
    ],
    txTitle: 'ON-CHAIN DEPOSIT TO YOUR WALLET',
    txHash: p.forwardTxHash,
    now: opts.now,
  });
}
