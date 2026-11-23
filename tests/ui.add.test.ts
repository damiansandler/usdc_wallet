import { describe, expect, it } from 'vitest';
import { addNotice } from '@/lib/ui/add';

// Spec 006, regla 7: los avisos técnicos del servidor se dicen en palabras simples y sin prometer de más.
describe('add money: server notices in plain words', () => {
  it('a mismatch does not promise progress', () => {
    const n = addNotice('Mismatch: the treasury received 9 USDC instead of 10');
    expect(n?.progressing).toBe(false);
    expect(n?.line).not.toMatch(/treasury|USDC instead/);
  });

  it('a retry says so without the raw network error', () => {
    const n = addNotice('The transfer to your wallet could not be sent yet (nonce too low). Retrying.');
    expect(n).toEqual({ line: "We're retrying the transfer to your wallet.", progressing: true });
  });

  it('a transfer not yet visible, and anything else, stays generic', () => {
    expect(addNotice('Review: the transfer to your wallet is not visible on the network yet.')?.line).toBe("We're confirming the transfer to your wallet.");
    expect(addNotice('Something new')?.line).toBe("We're still checking your payment.");
    expect(addNotice(null)).toBeNull();
  });
});
