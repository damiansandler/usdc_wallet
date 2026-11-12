import 'server-only';
import { treasuryAddress } from '@/server/treasury';
import { createOffRampProvider } from './factory';
import type { OffRampProvider } from './types';

export * from './types';
export * from './errors';

// Singleton a nivel de módulo, NO en globalThis: en desarrollo, al recargar el código, el módulo
// se re-evalúa y se crea un proveedor nuevo. En globalThis quedaría una instancia con código viejo.
// (El estado del simulador vive en SQLite, así que no se pierde.)
let instance: Promise<OffRampProvider> | undefined;

/** Proveedor de offramp de la app (uno por versión del módulo). */
export function getOffRampProvider(): Promise<OffRampProvider> {
  return (instance ??= createOffRampProvider({
    // En el simulador, los depósitos reales van a la tesorería: así los USDC de prueba se reciclan.
    env: { ...process.env, SIM_DEPOSIT_ADDRESS: process.env.SIM_DEPOSIT_ADDRESS || treasuryAddress() },
  }));
}
