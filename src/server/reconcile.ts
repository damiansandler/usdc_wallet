import 'server-only';
import { markDrip, pendingDrips } from './db';
import { txStatus } from './treasury';

// If a transaction does not show up on chain after this time, it is considered dropped.
const DROP_AFTER_MS = 10 * 60 * 1000;

/** Checks pending drips against the chain and updates their status. Never throws. */
export async function reconcilePending(userId?: string) {
  const pending = await pendingDrips(userId);
  await Promise.all(
    pending.map(async (d) => {
      try {
        const status = await txStatus(d.tx_hash as `0x${string}`);
        if (status === 'confirmed') await markDrip(d.id, { status: 'confirmed' });
        else if (status === 'reverted') await markDrip(d.id, { status: 'failed', error: 'Transaction reverted' });
        else if (status === 'not_found' && Date.now() - d.created_at > DROP_AFTER_MS)
          await markDrip(d.id, { status: 'failed', error: 'Transaction not found on the network (dropped)' });
      } catch {
        // RPC down: retried on the next request.
      }
    }),
  );
}
