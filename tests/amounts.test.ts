import { describe, expect, it } from 'vitest';
import {
  AmountError,
  centsStringToUsdc,
  mulDecimal,
  numberToDecimalString,
  onchainUnitsToUsdc,
  usdcToCentsString,
  usdcToOnchainUnits,
} from '@/server/offramp/amounts';

describe('usdcToCentsString / centsStringToUsdc', () => {
  it('converts the spec example', () => {
    expect(usdcToCentsString('5.67')).toBe('567');
    expect(centsStringToUsdc('567')).toBe('5.67');
  });

  it('handles integers, one decimal and zero', () => {
    expect(usdcToCentsString('5')).toBe('500');
    expect(usdcToCentsString('5.5')).toBe('550');
    expect(usdcToCentsString('0.01')).toBe('1');
    expect(usdcToCentsString('0')).toBe('0');
    expect(centsStringToUsdc('500')).toBe('5');
    expect(centsStringToUsdc('550')).toBe('5.5');
    expect(centsStringToUsdc('1')).toBe('0.01');
  });

  it('round-trips without loss', () => {
    for (const v of ['0.01', '0.1', '1', '12.34', '1000000.99', '0.3']) {
      expect(centsStringToUsdc(usdcToCentsString(v))).toBe(v);
    }
  });

  it('is exact where floats are not (0.1 + 0.2, 1.005)', () => {
    expect(usdcToCentsString('0.3')).toBe('30');
    expect(usdcToCentsString('1.005', 'half-up')).toBe('101'); // Math.round(1.005*100) would give 100
  });

  it('rejects extra decimals by default and rounds when asked', () => {
    expect(() => usdcToCentsString('5.675')).toThrow(AmountError);
    expect(usdcToCentsString('5.675', 'down')).toBe('567');
    expect(usdcToCentsString('5.675', 'half-up')).toBe('568');
    expect(usdcToCentsString('5.674', 'half-up')).toBe('567');
    expect(usdcToCentsString('5.670')).toBe('567'); // ceros extra no cuentan
  });

  it('rejects invalid input', () => {
    for (const bad of ['', 'abc', '-1', '1,5', '1e3', '.5', '5.']) {
      expect(() => usdcToCentsString(bad)).toThrow(AmountError);
    }
    expect(() => centsStringToUsdc('5.67')).toThrow(AmountError);
  });
});

describe('usdcToOnchainUnits / onchainUnitsToUsdc', () => {
  it('converts the spec example', () => {
    expect(usdcToOnchainUnits('5.67')).toBe(5_670_000n);
    expect(onchainUnitsToUsdc(5_670_000n)).toBe('5.67');
    expect(onchainUnitsToUsdc('5670000')).toBe('5.67');
  });

  it('handles 6 decimals and the smallest unit', () => {
    expect(usdcToOnchainUnits('0.000001')).toBe(1n);
    expect(onchainUnitsToUsdc(1n)).toBe('0.000001');
    expect(usdcToOnchainUnits('100')).toBe(100_000_000n);
    expect(onchainUnitsToUsdc(100_000_000n)).toBe('100');
  });

  it('round-trips without loss', () => {
    for (const v of ['0.000001', '0.01', '5.67', '123456.789012']) {
      expect(onchainUnitsToUsdc(usdcToOnchainUnits(v))).toBe(v);
    }
  });

  it('rejects more than 6 decimals', () => {
    expect(() => usdcToOnchainUnits('0.0000001')).toThrow(AmountError);
  });

  it('keeps both scales apart', () => {
    // The same amount differs by 10^4 between the two scales.
    expect(BigInt(usdcToCentsString('5.67')) * 10_000n).toBe(usdcToOnchainUnits('5.67'));
  });
});

describe('helpers', () => {
  it('multiplies decimals exactly', () => {
    expect(mulDecimal('10', '4000.5', 2)).toBe('40005');
    expect(mulDecimal('0.1', '0.2', 6)).toBe('0.02');
    expect(mulDecimal('5.67', '3950.123', 2)).toBe('22397.19');
  });

  it('turns numbers into plain decimal strings', () => {
    expect(numberToDecimalString(0.0000001)).toBe('0.0000001');
    expect(numberToDecimalString(21000.5)).toBe('21000.5');
    expect(numberToDecimalString(1e21)).toBe('1000000000000000000000');
  });
});
