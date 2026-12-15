/** Pesos received and rate in the activity of cash-outs (critique 2026-11-24: the detail used to lose them). */
import { describe, expect, it } from 'vitest';
import { mxReceived, wdReceived } from '@/server/activity';

describe('activity: what the recipient got', () => {
  it('Colombia uses the reported pesos when known, else the quote; always an estimate, like the success screen and the receipt', () => {
    expect(wdReceived({ copAmount: null, exchangeRate: null, quote: { estimatedCop: '39105.25', exchangeRate: '3950' } })).toEqual({ amount: '39105.25', unit: 'COP', approx: true, rate: '3950' });
    expect(wdReceived({ copAmount: '39000', exchangeRate: '3940.5', quote: { estimatedCop: '39105.25', exchangeRate: '3950' } })).toEqual({ amount: '39000', unit: 'COP', approx: true, rate: '3940.5' });
  });

  it('Mexico uses the final Transak figures when there are, else the quote (an estimate)', () => {
    expect(mxReceived({ finalReceiveCents: 26868n, finalRate: '19.18', quoteReceiveCents: 26798n, quoteRate: '19.13' })).toEqual({ amount: '268.68', unit: 'MXN', approx: false, rate: '19.18' });
    expect(mxReceived({ finalReceiveCents: null, finalRate: null, quoteReceiveCents: 26798n, quoteRate: '19.13' })).toEqual({ amount: '267.98', unit: 'MXN', approx: true, rate: '19.13' });
    expect(mxReceived({ finalReceiveCents: null, finalRate: null, quoteReceiveCents: null, quoteRate: null })).toBeUndefined();
  });
});
