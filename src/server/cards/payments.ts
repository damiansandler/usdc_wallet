import 'server-only';
import type { CardDeps, CardUser } from './session';

/**
 * Espejo de saldo y pagos de prueba (ADR 0013). Se completa en la tarea T3.
 */
export async function refreshMirror(_user: CardUser, deps: CardDeps): Promise<'off' | 'synced' | 'pending'> {
  if (!deps.mirrorEnabled()) return 'off';
  return 'pending';
}
