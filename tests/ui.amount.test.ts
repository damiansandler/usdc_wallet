import { describe, expect, it } from 'vitest';
import { acceptAmount, activeCodeBox, sanitizeAmount, sanitizeCode } from '@/lib/ui/amount';

// Spec 006: the amount is typed with the device keyboard; whatever comes in is cleaned without changing its value.
describe('sanitizeAmount', () => {
  it('treats a comma as the decimal separator (Spanish keyboards)', () => {
    expect(sanitizeAmount('12,50')).toBe('12.50');
  });

  it('keeps only the first separator', () => {
    expect(sanitizeAmount('1.2.3')).toBe('1.23');
    expect(sanitizeAmount('1,2.3')).toBe('1.23');
  });

  it('drops letters, spaces and symbols', () => {
    expect(sanitizeAmount('$ 1 000a')).toBe('1000');
  });

  it('caps the decimals (USDC has 6 by default)', () => {
    expect(sanitizeAmount('0.12345678')).toBe('0.123456');
    expect(sanitizeAmount('10.999', 2)).toBe('10.99');
    expect(sanitizeAmount('10.5', 0)).toBe('10');
  });

  it('reads comma thousands separators without changing the value', () => {
    expect(sanitizeAmount('1,000')).toBe('1000');
    expect(sanitizeAmount('$1,234.56')).toBe('1234.56');
    expect(sanitizeAmount('1,234,567')).toBe('1234567');
    expect(sanitizeAmount('1.000,50')).toBe('1000.50');
    expect(sanitizeAmount('1.000.000')).toBe('1000000');
  });

  it('never reads a comma after a leading zero as thousands', () => {
    expect(sanitizeAmount('0,500')).toBe('0.500');
    expect(sanitizeAmount(',500')).toBe('0.500');
    expect(sanitizeAmount('0,123')).toBe('0.123');
    expect(sanitizeAmount('1,000,5')).toBe('1.0005');
    expect(sanitizeAmount('1,000,')).toBe('1000');
  });

  it('adds a leading zero when the user starts with the separator', () => {
    expect(sanitizeAmount('.5')).toBe('0.5');
    expect(sanitizeAmount('')).toBe('');
  });
});

describe('amount field typing', () => {
  it('ignores a key that adds more decimals than allowed, so the field and the value never differ', () => {
    expect(acceptAmount('10.55', 2)).toBe('10.55');
    expect(acceptAmount('10.555', 2)).toBeNull();
    expect(acceptAmount('12,5', 2)).toBe('12.5');
    expect(acceptAmount('1,000', 2)).toBe('1000');
    expect(acceptAmount('0.1234567', 6)).toBeNull();
  });
});

describe('code input helpers', () => {
  it('keeps only digits and cuts to the length after cleaning (paste "123 456")', () => {
    expect(sanitizeCode('123 456', 6)).toBe('123456');
    expect(sanitizeCode('12-34-56-78', 6)).toBe('123456');
  });

  it('highlights a box only while the field has focus, the last one when full', () => {
    expect(activeCodeBox(2, 6, true)).toBe(2);
    expect(activeCodeBox(6, 6, true)).toBe(5);
    expect(activeCodeBox(2, 6, false)).toBeNull();
  });
});
