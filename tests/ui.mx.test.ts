import { describe, expect, it } from 'vitest';
import { mxCancelCopy, mxFailure, mxNotice, mxPattern } from '@/lib/ui/mx';

// Spec 006, criterion 7: each state of the cash-out to Mexico uses one of the four patterns, without jargon.
describe('withdraw to Mexico: state → pattern', () => {
  it('maps every state', () => {
    expect(mxPattern('completed', 0, null)).toBe('done');
    for (const s of ['cancelled', 'created', 'awaiting_signature'] as const) expect(mxPattern(s, 0, null)).toBe('cancelled');
    expect(mxPattern('failed', 0, null)).toBe('failed');
    expect(mxPattern('refunded', 0, null)).toBe('failed');
    expect(mxPattern('on_hold', 0, null)).toBe('delayed');
    expect(mxPattern('processing', 0, 'Transak is reviewing')).toBe('delayed');
    expect(mxPattern('processing', 3 * 60 * 1000, null)).toBe('delayed');
    expect(mxPattern('sending', 10_000, null)).toBe('waiting');
  });
});

describe('withdraw to Mexico: words', () => {
  it('a cancel by the user is not called a timeout', () => {
    expect(mxCancelCopy('cancelled', 'not_signed', null)[1]).toBe("You didn't sign the withdrawal.");
    expect(mxCancelCopy('cancelled', 'closed', null)[0]).toBe('Withdrawal cancelled');
    expect(mxCancelCopy('awaiting_signature', null, null)[0]).toBe('Withdrawal not completed');
  });

  it('turns network failures into plain words and says no money moved', () => {
    expect(mxFailure('The network rejected the transfer. No money moved.')).toEqual({ text: "The transfer didn't go through.", moved: false });
    expect(mxFailure('The transfer was dropped by the network. No money moved.').moved).toBe(false);
  });

  it('says the dollars reached Transak only when the server says so', () => {
    const r = mxFailure("Transak couldn't complete the order. Your USDC was delivered to Transak; if it doesn't come back to your wallet, contact support with the order number.");
    expect(r.moved).toBe(true);
    expect(r.text).not.toMatch(/USDC/);
    // Closed before reaching Transak: the dollars stayed in the treasury, no longer in the wallet.
    expect(mxFailure('Transak closed the order before your USDC reached it. Your USDC is safe; contact support to get it back.').moved).toBe(true);
  });

  it('does not repeat the title in a long wait', () => {
    expect(mxNotice('Your withdrawal is taking longer than usual. It is still on its way — no need to do anything.')).toBe("It's still on its way. No need to do anything.");
    expect(mxNotice(null)).toBe("It's still on its way. No need to do anything.");
  });
});
