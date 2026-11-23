import { describe, expect, it } from 'vitest';
import { addSteps, cashSteps } from '@/lib/ui/steps';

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

describe('add money: 3 user-facing steps', () => {
  const st = (x: Parameters<typeof addSteps>[0]) => addSteps(x).map((s) => s.state);

  it('waits on the card first, also while in review', () => {
    for (const x of ['created', 'processing', 'in_review'] as const) expect(st(x)).toEqual(['active', 'todo', 'todo']);
    expect(addSteps('processing').map((s) => s.label)).toEqual(['Processing your card', 'Receive the USDC', 'Send to your wallet']);
  });

  it('after payment waits for the USDC (also when delayed), then sends it', () => {
    expect(st('paid')).toEqual(['done', 'active', 'todo']);
    expect(st('delayed')).toEqual(['done', 'active', 'todo']);
    expect(addSteps('paid')[1].label).toBe('Waiting for the USDC');
    expect(st('forwarding')).toEqual(['done', 'done', 'active']);
  });

  it('is all done when deposited', () => {
    expect(addSteps('deposited').map((s) => s.label)).toEqual(['Payment approved', 'USDC received from Coinflow', 'In your wallet']);
    expect(st('deposited')).toEqual(['done', 'done', 'done']);
  });

  it('a failed payment fails on the card step', () => {
    expect(st('failed')).toEqual(['failed', 'todo', 'todo']);
  });
});
