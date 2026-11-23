import { describe, expect, it } from 'vitest';
import { cashSteps } from '@/lib/ui/steps';

// Spec 006 (regla 6): el usuario ve 3 pasos, no los 5 técnicos del retiro a Colombia.
const states = (s: ReturnType<typeof cashSteps>) => s.map((x) => x.state);
const labels = (s: ReturnType<typeof cashSteps>) => s.map((x) => x.label);

describe('cash to Colombia: 3 user-facing steps', () => {
  it('starts on "Sending your dollars" until the deposit is confirmed', () => {
    for (const st of ['quoted', 'payout_created', 'awaiting_deposit'] as const) {
      expect(states(cashSteps(st, null))).toEqual(['active', 'todo', 'todo']);
    }
    expect(labels(cashSteps('awaiting_deposit', null))).toEqual(['Sending your dollars', 'Convert to pesos', 'Deliver via Bre-B']);
  });

  it('moves to converting, then delivering', () => {
    expect(states(cashSteps('deposit_confirmed', null))).toEqual(['done', 'active', 'todo']);
    expect(labels(cashSteps('deposit_confirmed', null))).toEqual(['Dollars sent', 'Converting to pesos', 'Deliver via Bre-B']);
    expect(states(cashSteps('executed_pending', null))).toEqual(['done', 'done', 'active']);
    expect(labels(cashSteps('executed_pending', null))[2]).toBe('Sending via Bre-B');
  });

  it('is all done when completed', () => {
    const s = cashSteps('completed', null);
    expect(states(s)).toEqual(['done', 'done', 'done']);
    expect(labels(s)).toEqual(['Dollars sent', 'Converted to pesos', 'Delivered via Bre-B']);
  });

  it('marks the user step where a technical step failed', () => {
    expect(states(cashSteps('failed', 'payout'))).toEqual(['failed', 'todo', 'todo']);
    expect(states(cashSteps('failed', 'deposit'))).toEqual(['failed', 'todo', 'todo']);
    expect(states(cashSteps('failed', 'confirmed'))).toEqual(['failed', 'todo', 'todo']);
    expect(states(cashSteps('failed', 'executed'))).toEqual(['done', 'failed', 'todo']);
    expect(states(cashSteps('failed', 'sent'))).toEqual(['done', 'done', 'failed']);
    expect(states(cashSteps('failed', null))).toEqual(['failed', 'todo', 'todo']);
  });
});
