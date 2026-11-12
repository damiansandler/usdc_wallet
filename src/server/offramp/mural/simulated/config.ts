import type { MuralBlockchain } from '../wire';

export const SIM_SCENARIOS = ['none', 'quote_error', 'quote_expired', 'tos_required', 'supporting_details'] as const;
export type SimScenario = (typeof SIM_SCENARIOS)[number];

export type SimConfig = {
  /** UNVERIFIED: tasa arbitraria, no es la de Mural. */
  fxRateCopPerUsd: string;
  /** UNVERIFIED: comisión de cambio en %. */
  exchangeFeePercent: string;
  /** UNVERIFIED: comisión fija por payout. */
  transactionFeeUsdc: string;
  /** UNVERIFIED: Mural informa `minTransactionValue` pero no documenta el valor para COP. */
  minAmountUsdc: string;
  /** UNVERIFIED: Mural no documenta un vencimiento de cotización. */
  quoteTtlSeconds: number;
  /** Tiempo entre ejecutar y que el payout fiat pase a `pending`. */
  pendingDelayMs: number;
  /** El sandbox real deposita 100 USDC en la primera Account de cada Organization. */
  startingBalanceUsdc: string;
  scenario: SimScenario;
  /** UNVERIFIED: valor de `blockchain` para Amoy en el sandbox. */
  blockchain: MuralBlockchain;
  /**
   * Dirección de depósito de la cuenta simulada. Los USDC enviados ahí son reales (testnet),
   * así que conviene que sea una wallet propia (la app usa la tesorería) y no una inventada.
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
