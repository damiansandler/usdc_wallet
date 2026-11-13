import 'server-only';
import { parseUnits } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new ConfigError(`Missing ${name} in .env.local`);
  return v;
}

export class ConfigError extends Error {}

export const config = {
  privyAppId: () => required('NEXT_PUBLIC_PRIVY_APP_ID'),
  privyAppSecret: () => required('PRIVY_APP_SECRET'),
  treasuryKey: (): `0x${string}` => {
    // Privy exporta la clave sin "0x"; aceptamos ambos formatos.
    const raw = required('TREASURY_PRIVATE_KEY').trim();
    const key = raw.startsWith('0x') ? raw : `0x${raw}`;
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new ConfigError('TREASURY_PRIVATE_KEY must be 64 hex characters');
    return key as `0x${string}`;
  },
  adminEmails: () =>
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  coinflow: () => {
    const env = (process.env.COINFLOW_ENV || 'sandbox') === 'production' ? 'production' : 'sandbox';
    return {
      env,
      apiUrl: env === 'production' ? 'https://api.coinflow.cash' : 'https://api-sandbox.coinflow.cash',
      apiKey: required('COINFLOW_API_KEY'),
      merchantId: required('COINFLOW_MERCHANT_ID'),
    } as const;
  },
  /** Clave de validación de webhooks de Coinflow. Vacía = webhooks deshabilitados (se rechazan). */
  coinflowWebhookKey: () => process.env.COINFLOW_WEBHOOK_KEY?.trim() || null,
  faucet: () => ({
    drip: parseUnits(process.env.FAUCET_DRIP_USDC || '0.01', USDC_DECIMALS),
    maxPerDay: parseUnits(process.env.FAUCET_MAX_USDC_PER_DAY || '1', USDC_DECIMALS),
    minSecondsBetween: Number(process.env.FAUCET_MIN_SECONDS_BETWEEN || '10'),
  }),
};
