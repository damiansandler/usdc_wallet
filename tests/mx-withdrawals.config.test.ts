/** Withdraw → México: límites (mín. 10, máx. 200 en 24 h), credenciales de Transak y el puente de testnet (ADR 0011). */
import { afterEach, describe, expect, it } from 'vitest';
import { config, ConfigError } from '@/server/config';

const VARS = [
  'WITHDRAW_MIN_USDC',
  'WITHDRAW_MAX_USDC_PER_DAY',
  'TRANSAK_API_KEY',
  'TRANSAK_API_SECRET',
  'TRANSAK_ENV',
  'TRANSAK_REFERRER_DOMAIN',
  'TRANSAK_TESTNET_BRIDGE',
] as const;
const saved = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
afterEach(() => {
  for (const v of VARS) {
    if (saved[v] === undefined) delete process.env[v];
    else process.env[v] = saved[v];
  }
});

describe('withdraw limits', () => {
  it('defaults to 50 USDC minimum (PM, 2026-11-14: Transak charges ~6 USD minimum) and 200 USDC per 24 h', () => {
    delete process.env.WITHDRAW_MIN_USDC;
    delete process.env.WITHDRAW_MAX_USDC_PER_DAY;
    expect(config.mxWithdrawals()).toEqual({ min: 50_000_000n, maxPerDay: 200_000_000n });
  });

  it('reads new values and rejects invalid ones', () => {
    process.env.WITHDRAW_MIN_USDC = '15';
    process.env.WITHDRAW_MAX_USDC_PER_DAY = '150.5';
    expect(config.mxWithdrawals()).toEqual({ min: 15_000_000n, maxPerDay: 150_500_000n });
    process.env.WITHDRAW_MIN_USDC = 'abc';
    expect(() => config.mxWithdrawals()).toThrow(ConfigError);
    process.env.WITHDRAW_MIN_USDC = '300';
    process.env.WITHDRAW_MAX_USDC_PER_DAY = '200';
    expect(() => config.mxWithdrawals()).toThrow(ConfigError);
  });
});

describe('transak', () => {
  it('requires the key and the secret, defaults to staging', () => {
    delete process.env.TRANSAK_API_KEY;
    process.env.TRANSAK_API_SECRET = 'secret';
    expect(() => config.transak()).toThrow(ConfigError);
    process.env.TRANSAK_API_KEY = 'key';
    delete process.env.TRANSAK_API_SECRET;
    expect(() => config.transak()).toThrow(ConfigError);
    process.env.TRANSAK_API_SECRET = 'secret';
    delete process.env.TRANSAK_ENV;
    delete process.env.TRANSAK_REFERRER_DOMAIN;
    const t = config.transak();
    expect(t.env).toBe('staging');
    expect(t.apiUrl).toBe('https://api-stg.transak.com');
    expect(t.gatewayUrl).toBe('https://api-gateway-stg.transak.com');
    expect(t.referrerDomain).toBe('localhost');
  });

  it('production uses the production hosts', () => {
    process.env.TRANSAK_API_KEY = 'key';
    process.env.TRANSAK_API_SECRET = 'secret';
    process.env.TRANSAK_ENV = 'production';
    process.env.TRANSAK_REFERRER_DOMAIN = 'usdcwallet-testnet.up.railway.app';
    const t = config.transak();
    expect(t.apiUrl).toBe('https://api.transak.com');
    expect(t.gatewayUrl).toBe('https://api-gateway.transak.com');
    expect(t.referrerDomain).toBe('usdcwallet-testnet.up.railway.app');
  });
});

describe('testnet bridge (ADR 0011)', () => {
  it('is off unless explicitly turned on', () => {
    delete process.env.TRANSAK_TESTNET_BRIDGE;
    expect(config.transakTestnetBridge()).toBe(false);
    process.env.TRANSAK_TESTNET_BRIDGE = 'true';
    delete process.env.TRANSAK_ENV;
    expect(config.transakTestnetBridge()).toBe(true);
  });

  it('is refused with Transak production (any casing)', () => {
    process.env.TRANSAK_TESTNET_BRIDGE = 'true';
    process.env.TRANSAK_ENV = 'production';
    expect(() => config.transakTestnetBridge()).toThrow(ConfigError);
    process.env.TRANSAK_ENV = 'Production';
    expect(() => config.transakTestnetBridge()).toThrow(ConfigError);
  });

  it('rejects unknown values instead of guessing', () => {
    process.env.TRANSAK_TESTNET_BRIDGE = 'yes';
    delete process.env.TRANSAK_ENV;
    expect(() => config.transakTestnetBridge()).toThrow(ConfigError);
    process.env.TRANSAK_TESTNET_BRIDGE = '1';
    expect(config.transakTestnetBridge()).toBe(true);
    process.env.TRANSAK_ENV = 'prod';
    process.env.TRANSAK_API_KEY = 'key';
    process.env.TRANSAK_API_SECRET = 'secret';
    expect(() => config.transak()).toThrow(ConfigError);
  });
});
