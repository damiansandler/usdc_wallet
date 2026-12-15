import 'server-only';
import type { ActivityItem } from '@/server/activity';
import { SOMEONE } from '@/server/shared-account';
import { fmtUsdc, listUserTransfers, reconcileTransfers, type TransferDeps } from './flow';
import type { Transfer } from './store';

/** Activity for the user's USDC transfers (reconciled against the chain before building it). */
export async function transferActivityFor(userId: string, deps: TransferDeps, limit: number, { hideCounterparty = false } = {}): Promise<ActivityItem[]> {
  await reconcileTransfers(userId, deps);
  const list = await listUserTransfers(userId, deps, limit);
  return list.map((t) => transferActivity(t, userId, { hideCounterparty })).filter((i): i is ActivityItem => i !== null);
}

/**
 * A USDC transfer as seen by `viewerId`:
 *  - sender:    Transfer · "Sent to <email>" (if it got signed; failed ones too, so they know what happened).
 *  - recipient: Deposit · "Received from <email>" (only in progress or confirmed: a failed one never reached them).
 * With `hideCounterparty` the other person is not identified (shared account).
 */
export function transferActivity(t: Transfer, viewerId: string, { hideCounterparty = false } = {}): ActivityItem | null {
  const status: ActivityItem['status'] | null =
    t.status === 'confirmed' ? 'confirmed' : t.status === 'pending' ? 'pending' : t.status === 'failed' ? 'failed' : null;
  if (!status) return null;
  const base = { id: `tr_${t.id}`, amountUsdc: fmtUsdc(t.amount), status, txHash: t.txHash, createdAt: t.createdAt };

  if (viewerId === t.senderId) {
    if (t.submittedAt === null) return null; // never went out (unsigned, expired or insufficient balance)
    return { ...base, type: 'transfer', description: `Sent to ${hideCounterparty ? SOMEONE : t.recipientEmail}` };
  }
  if (viewerId === t.recipientId) {
    if (status === 'failed') return null;
    return { ...base, type: 'deposit', description: `Received from ${(!hideCounterparty && t.senderEmail) || SOMEONE}` };
  }
  return null;
}
