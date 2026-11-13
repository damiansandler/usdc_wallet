import 'server-only';
import { markDrip, pendingDrips } from './db';
import { txStatus } from './treasury';

// Si una transacción no aparece en la red después de este tiempo, se considera descartada.
const DROP_AFTER_MS = 10 * 60 * 1000;

/** Verifica contra la red los envíos pendientes y actualiza su estado. Nunca lanza. */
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
        // RPC caído: se reintenta en la próxima consulta.
      }
    }),
  );
}
