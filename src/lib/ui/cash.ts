/**
 * Texts of the send to Colombia that depend on the status (spec 006, criterion 7). No React, so they can be tested.
 */

import type { CashFailedStep } from './steps';

const usd2 = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * What happened to the money in a failed send, only when certain:
 * - No deposit hash: it never left the wallet.
 * - Failed while converting or delivering (`executed` / `sent`): the deposit was already confirmed, the money left.
 * - With a hash but failed before confirming: it may have reverted; the server's reason explains it.
 */
export function cashFailureMoney(w: { amountUsdc: string; depositTxHash: string | null; failedStep: CashFailedStep }): { moved: boolean; text: string } | null {
  if (!w.depositTxHash) return { moved: false, text: 'No money was moved.' };
  if (w.failedStep === 'executed' || w.failedStep === 'sent') {
    return { moved: true, text: `Your $${usd2(w.amountUsdc)} already left your wallet. Contact support to get it back.` };
  }
  return null;
}

/** Kind of server notice while the send is still open (src/server/co-withdrawals/status.ts, flow.ts). */
export function cashNoticeKind(notice: string | null): 'refund' | 'delayed' | 'waiting' {
  if (!notice) return 'waiting';
  if (/^Refund in progress/i.test(notice)) return 'refund';
  // Under review, or the provider has no balance to pay (it can last): delay pattern.
  if (/^On hold/i.test(notice) || /balance to cover/i.test(notice)) return 'delayed';
  return 'waiting'; // esperas normales ("Waiting for the provider…")
}

/** The simulator marks its texts with "(simulated)": it's a test notice, it isn't shown (spec 006, rule 2). */
export function cleanProviderText(text: string) {
  return text.replace(/\s*\(simulated\)/gi, '').trim();
}

/** Dollar amount with at least 2 decimals and without losing those coming from the API ("0.105"). */
export function exactUsd(v: string) {
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}
