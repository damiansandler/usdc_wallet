import { describe, expect, it } from 'vitest';
import { cashFailureMoney, cashNoticeKind, cleanProviderText, exactUsd } from '@/lib/ui/cash';

// Spec 006, criterion 7: a failed send to Colombia says what happened to the money only when it is known.
describe('cash to Colombia: money after a failure', () => {
  it('without a deposit, no money left the wallet', () => {
    expect(cashFailureMoney({ amountUsdc: '10', depositTxHash: null, failedStep: 'payout' })).toEqual({ moved: false, text: 'No money was moved.' });
  });

  it('after the deposit was confirmed (failed while converting or delivering), the dollars left the wallet', () => {
    const n = cashFailureMoney({ amountUsdc: '10', depositTxHash: '0xabc', failedStep: 'executed' });
    expect(n?.moved).toBe(true);
    expect(n?.text).toBe('Your $10.00 already left your wallet. Contact support to get it back.');
    expect(cashFailureMoney({ amountUsdc: '10', depositTxHash: '0xabc', failedStep: 'sent' })?.moved).toBe(true);
  });

  it('with a deposit that may have reverted, it says nothing (the server reason explains it)', () => {
    expect(cashFailureMoney({ amountUsdc: '10', depositTxHash: '0xabc', failedStep: 'deposit' })).toBeNull();
    expect(cashFailureMoney({ amountUsdc: '10', depositTxHash: '0xabc', failedStep: 'confirmed' })).toBeNull();
  });
});

describe('cash to Colombia: server notices', () => {
  it('a refund is not a simple delay, a review is a delay, anything else is a normal wait', () => {
    expect(cashNoticeKind('Refund in progress: account closed')).toBe('refund');
    expect(cashNoticeKind('On hold for review by the provider')).toBe('delayed');
    expect(cashNoticeKind('Waiting for the provider balance to cover the payout')).toBe('delayed');
    expect(cashNoticeKind('Waiting for the provider to credit the deposit')).toBe('waiting');
    expect(cashNoticeKind(null)).toBe('waiting');
  });

  it('drops the simulator tag from provider text', () => {
    expect(cleanProviderText('Refunded: Account closed (simulated)')).toBe('Refunded: Account closed');
  });

  it('shows fees exactly, never rounded away', () => {
    expect(exactUsd('0.1')).toBe('0.10');
    expect(exactUsd('0.105')).toBe('0.105');
    expect(exactUsd('12')).toBe('12.00');
  });
});
