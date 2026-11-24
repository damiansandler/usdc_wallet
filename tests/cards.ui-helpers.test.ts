/** Funciones de formato de la UI de la tarjeta (src/components/card/types.ts). */
import { describe, expect, it } from 'vitest';
import { expiryLabel, firstName, formatMoney, holderLabel } from '@/components/card/types';

describe('card UI helpers', () => {
  it('formats money from text, truncating (never shows more than there is)', () => {
    expect(formatMoney('42.5')).toBe('42.50');
    expect(formatMoney('1234.567891')).toBe('1,234.56');
    expect(formatMoney('2.005')).toBe('2.00');
    expect(formatMoney('0')).toBe('0.00');
    expect(formatMoney(null)).toBe('—');
  });

  it('formats the expiry as MM/YY from either Immersve format', () => {
    expect(expiryLabel('203110')).toBe('10/31');
    expect(expiryLabel('2031-10-31T00:00:00Z')).toBe('10/31');
  });

  it('picks a first name from the card holder, else from the email', () => {
    expect(firstName('JUAN PEREZ', 'x@example.com')).toBe('Juan');
    expect(firstName(null, 'maria.gomez@example.com')).toBe('Maria');
    expect(firstName(null, '')).toBe('');
  });

  it('hides the sandbox random holder name', () => {
    // Spec 006, regla 2: sin "test" en pantalla (antes "Test cardholder").
    expect(holderLabel('test_RXhLJZwCJj PASSALL SiZcThPwcQ')).toBe('Cardholder');
    expect(holderLabel('JUAN PEREZ')).toBe('JUAN PEREZ');
    expect(holderLabel(null)).toBe('—');
  });
});
