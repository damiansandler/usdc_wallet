import 'server-only';
import { formatUnits } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import type { ActivityItem } from '@/server/activity';
import { paymentsForActivity } from './store';

/**
 * Pagos de prueba con la tarjeta en "Last transactions": el pago sale de la wallet (transfer) y su
 * devolución vuelve (deposit). Los rechazados, vencidos o sin firmar no movieron USDC: no aparecen.
 */
export async function cardActivityFor(userId: string, limit: number): Promise<ActivityItem[]> {
  const items: ActivityItem[] = [];
  for (const p of await paymentsForActivity(userId, limit)) {
    const amountUsdc = formatUnits(p.amount, USDC_DECIMALS);
    items.push({
      id: `card_${p.id}`,
      type: 'transfer',
      amountUsdc,
      status: p.status === 'collected' ? 'confirmed' : p.status === 'not_collected' ? 'failed' : 'pending',
      title: 'Card purchase',
      description: p.merchant,
      txHash: p.txHash,
      createdAt: p.createdAt,
    });
    if (p.refundStatus === 'refunding' || p.refundStatus === 'refunded') {
      items.push({
        id: `card_refund_${p.id}`,
        type: 'deposit',
        amountUsdc,
        status: p.refundStatus === 'refunded' ? 'confirmed' : 'pending',
        title: 'Card refund',
        description: p.merchant,
        txHash: p.refundTxHash,
        createdAt: p.refundedAt ?? p.updatedAt,
      });
    }
  }
  // Con la misma hora, la devolución va arriba: siempre ocurre después del pago.
  const rank = (i: ActivityItem) => (i.id.startsWith('card_refund_') ? 1 : 0);
  return items.sort((a, b) => b.createdAt - a.createdAt || rank(b) - rank(a)).slice(0, limit);
}
