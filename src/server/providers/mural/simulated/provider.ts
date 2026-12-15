import { MuralOffRampProvider } from '@/server/providers/mural/provider';
import type { SimulatedOffRampProvider } from '@/server/offramp/types';
import { SimulatedMuralApi, type SimulatedMuralApiOptions } from './api';
import type { SimConfig } from './config';
import type { SimStore } from './store';

/** Full OffRampProvider (real Mural mapping) on top of the simulated API. */
export class SimulatedMuralProvider extends MuralOffRampProvider implements SimulatedOffRampProvider {
  private readonly sim: SimulatedMuralApi;

  constructor(store: SimStore, config: SimConfig, options: SimulatedMuralApiOptions = {}) {
    const sim = new SimulatedMuralApi(store, config, options);
    super(sim, {
      accountId: SimulatedMuralApi.ACCOUNT_ID,
      blockchain: config.blockchain,
      quoteTtlSeconds: config.quoteTtlSeconds,
      now: options.now,
    });
    this.sim = sim;
  }

  /** Development hook: adds USDC to the simulated account (like `/api/sandbox/simulate/payin`). */
  simulateDeposit(amountUsdc: string): Promise<void> {
    return this.sim.simulateDeposit(amountUsdc);
  }
}
