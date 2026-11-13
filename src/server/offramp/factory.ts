import { readSimConfig } from './mural/simulated/config';
import { SimulatedMuralProvider } from './mural/simulated/provider';
import type { SimStore } from './mural/simulated/store';
import type { OffRampProvider } from './types';

export type OffRampProviderName = 'simulated' | 'mural';

export type CreateProviderOptions = {
  env?: Record<string, string | undefined>;
  /** Almacenamiento del simulador. Por defecto, Postgres (tabla sim_mural_kv). */
  simStore?: SimStore;
  now?: () => number;
};

/**
 * Crea el proveedor según OFFRAMP_PROVIDER (default: simulated).
 * Sin dependencias de Next: se puede usar desde tests.
 */
export async function createOffRampProvider(opts: CreateProviderOptions = {}): Promise<OffRampProvider> {
  const env = opts.env ?? process.env;
  const name = (env.OFFRAMP_PROVIDER || 'simulated') as OffRampProviderName;

  if (name === 'simulated') {
    const store = opts.simStore ?? new (await import('./mural/simulated/postgres-store')).PostgresSimStore();
    return new SimulatedMuralProvider(store, readSimConfig(env), { now: opts.now });
  }
  if (name === 'mural') {
    // Pendiente: cliente HTTP (MuralApi) cuando haya acceso al sandbox.
    // Va a ser: new MuralOffRampProvider(new HttpMuralApi({...}), { accountId, blockchain })
    throw new Error('OFFRAMP_PROVIDER=mural is not implemented yet (waiting for Mural sandbox access)');
  }
  throw new Error(`Unknown OFFRAMP_PROVIDER: ${name}`);
}
