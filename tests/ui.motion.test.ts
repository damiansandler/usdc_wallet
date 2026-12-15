/** Numbers that count up to their value (delight): the format is kept and the final frame is the exact text. */
import { describe, expect, it } from 'vitest';
import { animatedAmount, easeOutExpo, tweenBalance } from '@/lib/ui/motion';

describe('animated amounts', () => {
  it('ends on the exact original text', () => {
    expect(animatedAmount('≈ 78,210.00', 1)).toBe('≈ 78,210.00');
    expect(animatedAmount('$1.00', 1)).toBe('$1.00');
    expect(animatedAmount('268.68', 1.4)).toBe('268.68');
  });
  it('starts from zero keeping prefix, decimals and grouping', () => {
    expect(animatedAmount('≈ 78,210.00', 0)).toBe('≈ 0.00');
    expect(animatedAmount('$1.00', 0)).toBe('$0.00');
    expect(animatedAmount('268.68', 0)).toBe('0.00');
    expect(animatedAmount('≈ 78,210.00', 0.5)).toMatch(/^≈ \d{2},\d{3}\.\d{2}$/);
  });
  it('leaves text without a number alone', () => {
    expect(animatedAmount('—', 0)).toBe('—');
  });
  it('eases out and stops at 1', () => {
    expect(easeOutExpo(0)).toBe(0);
    expect(easeOutExpo(1)).toBe(1);
    expect(easeOutExpo(0.5)).toBeGreaterThan(0.9);
  });
  it('rolls the balance from the old value to the exact new one', () => {
    expect(tweenBalance('279.07', '289.07', 0)).toBe('279.07');
    expect(tweenBalance('279.07', '289.07', 1)).toBe('289.07');
    expect(Number(tweenBalance('279.07', '289.07', 0.5))).toBeGreaterThan(285);
  });
});
