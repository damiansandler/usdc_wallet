/**
 * Withdrawal to Mexico (spec 003, redesign 006): which screen applies to each state and the server's texts
 * (src/server/mx-withdrawals/flow.ts) in plain words. No React, so it can be tested.
 */
import type { Pattern } from './steps';

export type MxStatus = 'created' | 'awaiting_signature' | 'sending' | 'processing' | 'on_hold' | 'completed' | 'refunded' | 'failed' | 'cancelled';
export type MxCancelReason = 'closed' | 'not_signed' | 'expired' | null;

/** After this time without changes, a wait is shown as a delay (never as a failure). */
export const MX_SLOW_MS = 2 * 60 * 1000;

/**
 * Screen pattern. Before signing no money leaves the wallet, so canceled and "couldn't
 * resume" (created / awaiting_signature) are the canceled pattern.
 */
export function mxPattern(status: MxStatus, sinceUpdateMs: number, notice: string | null): Pattern {
  if (status === 'completed') return 'done';
  if (status === 'cancelled' || status === 'created' || status === 'awaiting_signature') return 'cancelled';
  if (status === 'failed' || status === 'refunded') return 'failed';
  if (status === 'on_hold' || notice || sinceUpdateMs > MX_SLOW_MS) return 'delayed';
  return 'waiting';
}

/** Title and reason of the canceled screen. */
export function mxCancelCopy(status: MxStatus, reason: MxCancelReason, failureReason: string | null): [string, string] {
  if (status !== 'cancelled') return ['Withdrawal not completed', "We couldn't resume it. Try again in a moment. If you don't sign it, it expires on its own in a few minutes."];
  if (reason === 'closed') return ['Withdrawal cancelled', 'You closed Transak before confirming.'];
  // Also when the user taps Cancel on the confirmation: it didn't always time out.
  if (reason === 'not_signed') return ['Withdrawal not completed', "You didn't sign the withdrawal."];
  if (reason === 'expired') return ['Withdrawal expired', "It wasn't confirmed within a few minutes, so it was cancelled."];
  return ['Withdrawal cancelled', failureReason ?? 'The withdrawal was cancelled.'];
}

/** Reason for a failure in plain words; `moved` only when the server's text says it with certainty. */
export function mxFailure(reason: string | null): { text: string; moved?: boolean } {
  if (!reason) return { text: 'The withdrawal could not be completed.' };
  if (/rejected the transfer|dropped by the network/i.test(reason)) return { text: "The transfer didn't go through.", moved: false };
  if (/couldn't complete the order\. Your USDC was delivered/i.test(reason))
    return { text: "Transak couldn't complete the order. Your dollars already reached Transak; if they don't come back to your wallet, contact support with the order number.", moved: true };
  if (/closed the order after receiving/i.test(reason)) return { text: 'Transak closed the order after receiving your dollars. Contact support with the order number.', moved: true };
  // The dollars already left the wallet (they ended up in the treasury, flow.ts): it is said in so many words.
  if (/closed the order before/i.test(reason))
    return { text: 'Transak closed the order before your dollars reached it. Your dollars left your wallet; contact support to get them back.', moved: true };
  return { text: reason.replace(/\bUSDC\b/g, 'dollars') };
}

/** Notice of a long wait in plain words (the title already says "Taking longer than usual"). */
export function mxNotice(notice: string | null): string {
  if (!notice || /taking longer than usual/i.test(notice)) return "It's still on its way. No need to do anything.";
  if (/reviewing the payout/i.test(notice)) return 'Transak is reviewing the payout to your card. This can take a while.';
  return notice;
}
