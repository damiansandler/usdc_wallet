import { MuralOffRampProvider } from '../provider';
import type { SimulatedOffRampProvider } from '../../types';
import { SimulatedMuralApi, type SimulatedMuralApiOptions } from './api';
import type { SimConfig } from './config';
import type { SimStore } from './store';

/** OffRampProvider completo (mapeo real de Mural) sobre la API simulada. */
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

  /** Hook de desarrollo: suma USDC a la cuenta simulada (como `/api/sandbox/simulate/payin`). */
  simulateDeposit(amountUsdc: string): Promise<void> {
    return this.sim.simulateDeposit(amountUsdc);
  }
}
