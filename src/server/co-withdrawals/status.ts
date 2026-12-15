import type { PayoutRequest } from '@/server/offramp/types';

/**
 * Withdrawal state machine (the app's own; the adapter doesn't know it).
 *
 *   quoted → payout_created → awaiting_deposit → deposit_confirmed → executed_pending → completed | failed
 *
 * The payout is created BEFORE the deposit: that way provider rejections (terms, documentation,
 * minimum amount, recipient details) happen before the user's USDC moves.
 */
export type WithdrawalStatus =
  | 'quoted'
  | 'payout_created'
  | 'awaiting_deposit'
  | 'deposit_confirmed'
  | 'executed_pending'
  | 'completed'
  | 'failed';

export const TERMINAL: WithdrawalStatus[] = ['completed', 'failed'];

export type PayoutOutcome = {
  status: 'executed_pending' | 'completed' | 'failed';
  /** true when "completed" is only because we are in the sandbox (PENDING_IS_SUCCESS). */
  sandbox: boolean;
  notice: string | null;
  failureReason: string | null;
};

/** Translates the provider's payout status into the withdrawal status. */
export function outcomeFromPayout(p: PayoutRequest, opts: { pendingIsSuccess: boolean }): PayoutOutcome {
  const base = { sandbox: false, notice: null, failureReason: null };
  if (p.status === 'failed' || p.status === 'canceled') {
    return { ...base, status: 'failed', failureReason: p.failureReason ?? `Payout ${p.status}` };
  }
  const fiat = p.payouts[0];
  if (!fiat) return { ...base, status: 'executed_pending' };

  switch (fiat.status) {
    case 'completed':
      return { ...base, status: 'completed' };
    case 'failed':
    case 'canceled':
      return { ...base, status: 'failed', failureReason: fiat.failureReason ?? `Payout ${fiat.status}` };
    case 'refunded':
      return { ...base, status: 'failed', failureReason: `Refunded: ${fiat.failureReason ?? 'payout failed'}` };
    case 'refund_in_progress':
      return { ...base, status: 'executed_pending', notice: `Refund in progress: ${fiat.failureReason ?? 'payout failed'}` };
    case 'on_hold':
      return { ...base, status: 'executed_pending', notice: 'On hold for review by the provider' };
    case 'pending':
      // Mural's sandbox never completes: on testnet we treat "pending" as sent.
      return opts.pendingIsSuccess ? { ...base, status: 'completed', sandbox: true } : { ...base, status: 'executed_pending' };
    default:
      return { ...base, status: 'executed_pending' };
  }
}
