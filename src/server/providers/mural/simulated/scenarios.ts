/**
 * "Magic" Bre-B keys to force outcomes in the simulator.
 * They only exist here: with real Mural they are nonexistent keys.
 */
export const MAGIC_KEYS = {
  /** validateRecipientKey returns `valid: false`. */
  invalid: '@sim-invalid',
  /** The fiat payout ends in `failed` (status deprecated by Mural, but still documented). */
  fail: '@sim-fail',
  /** The fiat payout moves to `refundInProgress` and then `refunded`; the USDC returns to the account. */
  refund: '@sim-refund',
  /** The fiat payout stays `on-hold`. */
  hold: '@sim-hold',
  /**
   * The fiat payout reaches `completed`.
   * This is NOT real sandbox behavior (there it stays `pending` forever): it is only for testing the UI.
   */
  complete: '@sim-complete',
} as const;

/** Final outcome of the fiat payout by key. Default: `pending` forever, like the real sandbox. */
export type FiatOutcome = 'pending' | 'fail' | 'refund' | 'hold' | 'complete';

export function outcomeForKey(keyValue: string | undefined): FiatOutcome {
  switch (keyValue?.trim().toLowerCase()) {
    case MAGIC_KEYS.fail:
      return 'fail';
    case MAGIC_KEYS.refund:
      return 'refund';
    case MAGIC_KEYS.hold:
      return 'hold';
    case MAGIC_KEYS.complete:
      return 'complete';
    default:
      return 'pending';
  }
}
