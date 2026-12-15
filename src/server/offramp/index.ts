import 'server-only';
import { treasuryAddress } from '@/server/treasury';
import { createOffRampProvider } from './factory';
import type { OffRampProvider } from './types';

export * from './types';
export * from './errors';

// Module-level singleton, NOT on globalThis: in development, when code reloads, the module
// is re-evaluated and a new provider is created. On globalThis an instance with stale code would remain.
// (The simulator state lives in Postgres, so it is not lost.)
let instance: Promise<OffRampProvider> | undefined;

/** The app's offramp provider (one per module version). */
export function getOffRampProvider(): Promise<OffRampProvider> {
  return (instance ??= createOffRampProvider({
    // In the simulator, real deposits go to the treasury: that way test USDC gets recycled.
    env: { ...process.env, SIM_DEPOSIT_ADDRESS: process.env.SIM_DEPOSIT_ADDRESS || treasuryAddress() },
  }));
}
