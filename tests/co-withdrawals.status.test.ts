import { describe, expect, it } from 'vitest';
import type { FiatPayoutStatus, PayoutRequest } from '@/server/offramp/types';
import { outcomeFromPayout } from '@/server/co-withdrawals/status';

const payout = (fiat: FiatPayoutStatus, status: PayoutRequest['status'] = 'executed', failureReason: string | null = null): PayoutRequest => ({
  id: 'p',
  reference: 'w',
  status,
  failureReason: status === 'failed' ? 'blockchain failed' : null,
  createdAt: '',
  payouts: [{ id: 'f', amountUsdc: '10', rail: 'bre-b', status: fiat, failureReason, copAmount: '1', exchangeRate: '1' }],
});

describe('outcomeFromPayout', () => {
  it('fiat pending → completed (sandbox) only with PENDING_IS_SUCCESS', () => {
    expect(outcomeFromPayout(payout('pending'), { pendingIsSuccess: true })).toMatchObject({ status: 'completed', sandbox: true });
    expect(outcomeFromPayout(payout('pending'), { pendingIsSuccess: false })).toMatchObject({ status: 'executed_pending', sandbox: false });
  });

  it('completed → completed (real)', () => {
    expect(outcomeFromPayout(payout('completed'), { pendingIsSuccess: true })).toMatchObject({ status: 'completed', sandbox: false });
  });

  it('failed / canceled / refunded → failed with reason', () => {
    expect(outcomeFromPayout(payout('failed', 'executed', 'Rejected'), { pendingIsSuccess: true })).toMatchObject({ status: 'failed', failureReason: 'Rejected' });
    expect(outcomeFromPayout(payout('canceled'), { pendingIsSuccess: true }).status).toBe('failed');
    expect(outcomeFromPayout(payout('refunded', 'executed', 'Account closed'), { pendingIsSuccess: true })).toMatchObject({
      status: 'failed',
      failureReason: 'Refunded: Account closed',
    });
  });

  it('on hold and refund in progress stay pending with a notice', () => {
    expect(outcomeFromPayout(payout('on_hold'), { pendingIsSuccess: true })).toMatchObject({ status: 'executed_pending', notice: expect.any(String) });
    expect(outcomeFromPayout(payout('refund_in_progress'), { pendingIsSuccess: true })).toMatchObject({ status: 'executed_pending', notice: expect.any(String) });
  });

  it('a failed payout request fails regardless of the fiat status', () => {
    expect(outcomeFromPayout(payout('created', 'failed'), { pendingIsSuccess: true })).toMatchObject({ status: 'failed', failureReason: 'blockchain failed' });
  });
});
