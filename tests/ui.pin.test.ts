import { describe, expect, it } from 'vitest';
import { pinCheck } from '@/lib/ui/pin';
import { holderLabel } from '@/components/card/types';

// Spec 006 (regla 3 y tarjeta): el PIN se escribe con el teclado del dispositivo y se confirma dos veces.
describe('card PIN', () => {
  it('waits for 4 digits, then asks to confirm', () => {
    expect(pinCheck('12', '')).toBe('choose');
    expect(pinCheck('4821', '')).toBe('confirm');
    expect(pinCheck('4821', '48')).toBe('confirm');
  });

  it('accepts a matching confirmation and rejects a different one', () => {
    expect(pinCheck('4821', '4821')).toBe('ok');
    expect(pinCheck('4821', '4812')).toBe('mismatch');
  });
});

// Spec 006, regla 2: sin "test" en lo que ve el usuario. Immersve pone un perfil inventado en su entorno.
describe('cardholder label', () => {
  it('shows a neutral label for the issuer placeholder profile', () => {
    expect(holderLabel('test_RXhLJZwCJj PASSALL SiZcThPwcQ')).toBe('Cardholder');
  });
});
