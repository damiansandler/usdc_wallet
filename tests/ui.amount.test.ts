import { describe, expect, it } from 'vitest';
import { sanitizeAmount } from '@/lib/ui/amount';

// Spec 006: el monto se escribe con el teclado del dispositivo; lo que llegue se limpia sin cambiar su valor.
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

  it('adds a leading zero when the user starts with the separator', () => {
    expect(sanitizeAmount('.5')).toBe('0.5');
    expect(sanitizeAmount('')).toBe('');
  });
});
