/** C14: USDC send limits are changed through an environment variable, without touching code. */
import { afterEach, describe, expect, it } from 'vitest';
import { config, ConfigError } from '@/server/config';

const saved = { min: process.env.TRANSFER_MIN_USDC, max: process.env.TRANSFER_MAX_USDC_PER_DAY };
afterEach(() => {
  process.env.TRANSFER_MIN_USDC = saved.min;
  process.env.TRANSFER_MAX_USDC_PER_DAY = saved.max;
  if (saved.min === undefined) delete process.env.TRANSFER_MIN_USDC;
  if (saved.max === undefined) delete process.env.TRANSFER_MAX_USDC_PER_DAY;
});

describe('transfer limits', () => {
  it('defaults to 1 USDC minimum and 500 USDC per 24 h', () => {
    delete process.env.TRANSFER_MIN_USDC;
    delete process.env.TRANSFER_MAX_USDC_PER_DAY;
    expect(config.transfers()).toEqual({ min: 1_000_000n, maxPerDay: 500_000_000n });
  });

  it('reads new values from the environment', () => {
    process.env.TRANSFER_MIN_USDC = '2.5';
    process.env.TRANSFER_MAX_USDC_PER_DAY = '1000';
    expect(config.transfers()).toEqual({ min: 2_500_000n, maxPerDay: 1_000_000_000n });
  });

  it('rejects invalid values instead of silently using them', () => {
    process.env.TRANSFER_MIN_USDC = 'abc';
    expect(() => config.transfers()).toThrow(ConfigError);
    process.env.TRANSFER_MIN_USDC = '10';
    process.env.TRANSFER_MAX_USDC_PER_DAY = '5'; // maximum lower than the minimum
    expect(() => config.transfers()).toThrow(ConfigError);
    process.env.TRANSFER_MIN_USDC = '0';
    process.env.TRANSFER_MAX_USDC_PER_DAY = '500';
    expect(() => config.transfers()).toThrow(ConfigError);
    delete process.env.TRANSFER_MIN_USDC;
    process.env.TRANSFER_MAX_USDC_PER_DAY = '0';
    expect(() => config.transfers()).toThrow(/greater than 0/);
    process.env.TRANSFER_MAX_USDC_PER_DAY = '500.001'; // the UI only handles 2 decimals
    expect(() => config.transfers()).toThrow(ConfigError);
  });

  it('an empty variable means "use the default"', () => {
    process.env.TRANSFER_MIN_USDC = '';
    process.env.TRANSFER_MAX_USDC_PER_DAY = '  ';
    expect(config.transfers()).toEqual({ min: 1_000_000n, maxPerDay: 500_000_000n });
  });
});
