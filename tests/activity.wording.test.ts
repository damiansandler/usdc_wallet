import { describe, expect, it } from 'vitest';
import { mxActivityDescription } from '@/server/activity';

// Spec 006 (regla 2): la actividad no muestra avisos de testnet; el resto del texto se mantiene.
describe('activity wording', () => {
  it('a Mexico withdrawal never says "testnet", even when staging was assumed paid', () => {
    const text = mxActivityDescription({ cardLast4: '0359', status: 'completed', providerStatus: 'assumed_paid_testnet' });
    expect(text).toBe('Withdrawal · Mexico · card •••• 0359');
    expect(text).not.toMatch(/testnet/i);
  });

  it('keeps the card and the in-review / refunded notes', () => {
    expect(mxActivityDescription({ cardLast4: '5119', status: 'on_hold', providerStatus: null })).toBe('Withdrawal · Mexico · card •••• 5119 · in review');
    expect(mxActivityDescription({ cardLast4: null, status: 'refunded', providerStatus: null })).toBe('Withdrawal · Mexico · refunded');
  });
});
