import 'server-only';
import type { ActivityItem } from '@/server/activity';
import { SOMEONE } from '@/server/shared-account';
import { fmtUsdc, listUserTransfers, reconcileTransfers, type TransferDeps } from './flow';
import type { Transfer } from './store';

/** Movimientos de envíos de USDC del usuario (reconciliados contra la red antes de armarlos). */
export async function transferActivityFor(userId: string, deps: TransferDeps, limit: number, { hideCounterparty = false } = {}): Promise<ActivityItem[]> {
  await reconcileTransfers(userId, deps);
  const list = await listUserTransfers(userId, deps, limit);
  return list.map((t) => transferActivity(t, userId, { hideCounterparty })).filter((i): i is ActivityItem => i !== null);
}

/**
 * Un envío de USDC visto por `viewerId`:
 *  - emisor:       Transfer · "Sent to <email>" (si llegó a firmarse; los fallidos también, para que sepa qué pasó).
 *  - destinatario: Deposit · "Received from <email>" (solo en curso o confirmados: un fallido nunca le llegó).
 * Con `hideCounterparty` no se dice quién es la otra persona (cuenta compartida).
 */
export function transferActivity(t: Transfer, viewerId: string, { hideCounterparty = false } = {}): ActivityItem | null {
  const status: ActivityItem['status'] | null =
    t.status === 'confirmed' ? 'confirmed' : t.status === 'pending' ? 'pending' : t.status === 'failed' ? 'failed' : null;
  if (!status) return null;
  const base = { id: `tr_${t.id}`, amountUsdc: fmtUsdc(t.amount), status, txHash: t.txHash, createdAt: t.createdAt };

  if (viewerId === t.senderId) {
    if (t.submittedAt === null) return null; // nunca salió (sin firmar, vencido o sin saldo)
    return { ...base, type: 'transfer', description: `Sent to ${hideCounterparty ? SOMEONE : t.recipientEmail}` };
  }
  if (viewerId === t.recipientId) {
    if (status === 'failed') return null;
    return { ...base, type: 'deposit', description: `Received from ${(!hideCounterparty && t.senderEmail) || SOMEONE}` };
  }
  return null;
}
