import type { MuralBlockchain } from '@/server/providers/mural/wire';

export const SIM_SCENARIOS = ['none', 'quote_error', 'quote_expired', 'tos_required', 'supporting_details'] as const;
export type SimScenario = (typeof SIM_SCENARIOS)[number];

export type SimConfig = {
  /** UNVERIFIED: arbitrary rate, not Mural's. */
  fxRateCopPerUsd: string;
  /** UNVERIFIED: FX fee in %. */
  exchangeFeePercent: string;
  /** UNVERIFIED: flat fee per payout. */
  transactionFeeUsdc: string;
  /** UNVERIFIED: Mural reports `minTransactionValue` but does not document the value for COP. */
  minAmountUsdc: string;
  /** UNVERIFIED: Mural does not document a quote expiry. */
  quoteTtlSeconds: number;
  /** Time between execution and the fiat payout moving to `pending`. */
  pendingDelayMs: number;
  /** The real sandbox deposits 100 USDC into the first Account of each Organization. */
  startingBalanceUsdc: string;
  scenario: SimScenario;
  /** UNVERIFIED: `blockchain` value for Amoy in the sandbox. */
  blockchain: MuralBlockchain;
  /**
   * Deposit address of the simulated account. USDC sent there is real (testnet),
   * so it should be a wallet we own (the app uses the treasury), not a made-up one.
   */
  depositAddress: string;
};

export function readSimConfig(env: Record<string, string | undefined> = process.env): SimConfig {
  const scenario = (env.SIM_SCENARIO || 'none') as SimScenario;
  if (!SIM_SCENARIOS.includes(scenario)) {
    throw new Error(`SIM_SCENARIO must be one of: ${SIM_SCENARIOS.join(', ')}`);
  }
  return {
    fxRateCopPerUsd: env.SIM_FX_RATE_COP_PER_USD || '3950',
    exchangeFeePercent: env.SIM_EXCHANGE_FEE_PCT || '1',
    transactionFeeUsdc: env.SIM_TX_FEE_USDC || '0.5',
    minAmountUsdc: env.SIM_MIN_AMOUNT_USDC || '1',
    quoteTtlSeconds: Number(env.SIM_QUOTE_TTL_SECONDS || '60'),
    pendingDelayMs: Number(env.SIM_PENDING_DELAY_MS || '5000'),
    startingBalanceUsdc: env.SIM_STARTING_BALANCE_USDC || '100',
    scenario,
    blockchain: (env.MURAL_BLOCKCHAIN || 'POLYGON') as MuralBlockchain,
    depositAddress: env.SIM_DEPOSIT_ADDRESS || '0x5151515151515151515151515151515151515151',
  };
}
