import { describe, expect, it } from 'vitest';
import { formatCop } from '@/lib/format';

describe('formatCop', () => {
  it('uses "," for thousands and "." for decimals, always two decimals', () => {
    expect(formatCop('39105')).toBe('39,105.00');
    expect(formatCop('3910.5')).toBe('3,910.50');
    expect(formatCop('1234567.891')).toBe('1,234,567.89');
    expect(formatCop('0')).toBe('0.00');
  });

  it('rounds half up to cents without floating point', () => {
    expect(formatCop('39104.995')).toBe('39,105.00');
    expect(formatCop('999.994')).toBe('999.99');
  });
});
