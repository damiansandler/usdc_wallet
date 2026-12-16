import { describe, expect, it } from 'vitest';
import { pinCheck } from '@/lib/ui/pin';

// Spec 006 (rule 3 and card): the PIN is typed with the device keyboard and confirmed twice.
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
