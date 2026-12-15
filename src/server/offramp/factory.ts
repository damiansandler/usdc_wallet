import { readSimConfig } from '@/server/providers/mural/simulated/config';
import { SimulatedMuralProvider } from '@/server/providers/mural/simulated/provider';
import type { SimStore } from '@/server/providers/mural/simulated/store';
import type { OffRampProvider } from './types';

export type OffRampProviderName = 'simulated' | 'mural';

export type CreateProviderOptions = {
  env?: Record<string, string | undefined>;
  /** Simulator storage. Defaults to Postgres (sim_mural_kv table). */
  simStore?: SimStore;
  now?: () => number;
};

/**
 * Creates the provider according to OFFRAMP_PROVIDER (default: simulated).
 * No Next dependencies: usable from tests.
 */
export async function createOffRampProvider(opts: CreateProviderOptions = {}): Promise<OffRampProvider> {
  const env = opts.env ?? process.env;
  const name = (env.OFFRAMP_PROVIDER || 'simulated') as OffRampProviderName;

  if (name === 'simulated') {
    const store = opts.simStore ?? new (await import('@/server/providers/mural/simulated/postgres-store')).PostgresSimStore();
    return new SimulatedMuralProvider(store, readSimConfig(env), { now: opts.now });
  }
  if (name === 'mural') {
    // Pending: HTTP client (MuralApi) once there is sandbox access.
    // It will be: new MuralOffRampProvider(new HttpMuralApi({...}), { accountId, blockchain })
    throw new Error('OFFRAMP_PROVIDER=mural is not implemented yet (waiting for Mural sandbox access)');
  }
  throw new Error(`Unknown OFFRAMP_PROVIDER: ${name}`);
}
