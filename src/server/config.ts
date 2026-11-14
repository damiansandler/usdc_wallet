import 'server-only';
import { parseUnits } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new ConfigError(`Missing ${name} in .env.local`);
  return v;
}

export class ConfigError extends Error {}

/**
 * Monto USDC positivo con hasta 2 decimales (lo que la UI deja escribir) leído de una variable.
 * Sin definir o vacía = default; un valor inválido es error, no un default silencioso.
 */
function usdcEnv(name: string, fallback: string): bigint {
  const raw = (process.env[name]?.trim() || fallback).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) throw new ConfigError(`${name} must be a positive USDC amount with at most 2 decimals`);
  const value = parseUnits(raw, USDC_DECIMALS);
  if (value <= 0n) throw new ConfigError(`${name} must be greater than 0`);
  return value;
}

/** Entorno de Transak. Un valor desconocido es error: confundir producción con staging no puede pasar en silencio. */
function transakEnv(): 'staging' | 'production' {
  const raw = (process.env.TRANSAK_ENV ?? '').trim().toLowerCase() || 'staging';
  if (raw !== 'staging' && raw !== 'production') throw new ConfigError('TRANSAK_ENV must be staging or production');
  return raw;
}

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
  /** Límites de envío de USDC entre usuarios. Configurables para ajustarlos sin tocar código. */
  transfers: () => {
    const min = usdcEnv('TRANSFER_MIN_USDC', '1');
    const maxPerDay = usdcEnv('TRANSFER_MAX_USDC_PER_DAY', '500');
    if (maxPerDay < min) throw new ConfigError('TRANSFER_MAX_USDC_PER_DAY must be at least TRANSFER_MIN_USDC');
    return { min, maxPerDay };
  },
  /**
   * Máximo por compra con tarjeta (Add funds). Coinflow sandbox rechaza más de 100 USD por pago
   * (visto el 2026-11-14); en producción depende del contrato con Coinflow.
   */
  purchases: () => ({ maxPerPurchase: usdcEnv('PURCHASE_MAX_USDC', '100') }),
  /** Withdraw → México: mínimo por retiro y máximo por usuario en 24 h (apunta al KYC liviano de Transak). */
  mxWithdrawals: () => {
    const min = usdcEnv('WITHDRAW_MIN_USDC', '20');
    const maxPerDay = usdcEnv('WITHDRAW_MAX_USDC_PER_DAY', '200');
    if (maxPerDay < min) throw new ConfigError('WITHDRAW_MAX_USDC_PER_DAY must be at least WITHDRAW_MIN_USDC');
    return { min, maxPerDay };
  },
  transak: () => {
    const env = transakEnv();
    return {
      env,
      apiUrl: env === 'production' ? 'https://api.transak.com' : 'https://api-stg.transak.com',
      gatewayUrl: env === 'production' ? 'https://api-gateway.transak.com' : 'https://api-gateway-stg.transak.com',
      apiKey: required('TRANSAK_API_KEY'),
      apiSecret: required('TRANSAK_API_SECRET'),
      // Dominio desde el que se abre el iframe de Transak (tiene que estar autorizado en Transak).
      referrerDomain: process.env.TRANSAK_REFERRER_DOMAIN?.trim() || 'localhost',
    } as const;
  },
  /**
   * Puente solo de testnet (ADR 0011): la tesorería recibe el USDC del usuario y le manda a Transak su
   * token de prueba. Nunca con Transak de producción: ahí el USDC va directo a Transak.
   */
  transakTestnetBridge: () => {
    const raw = (process.env.TRANSAK_TESTNET_BRIDGE ?? '').trim().toLowerCase();
    if (!['', 'false', '0', 'true', '1'].includes(raw)) throw new ConfigError('TRANSAK_TESTNET_BRIDGE must be true or false');
    const on = raw === 'true' || raw === '1';
    if (on && transakEnv() === 'production') {
      throw new ConfigError('TRANSAK_TESTNET_BRIDGE can only be used with Transak staging');
    }
    return on;
  },
  faucet: () => ({
    drip: parseUnits(process.env.FAUCET_DRIP_USDC || '0.01', USDC_DECIMALS),
    maxPerDay: parseUnits(process.env.FAUCET_MAX_USDC_PER_DAY || '1', USDC_DECIMALS),
    minSecondsBetween: Number(process.env.FAUCET_MIN_SECONDS_BETWEEN || '10'),
  }),
};
