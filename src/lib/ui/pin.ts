/**
 * Card PIN in two steps (spec 006): choose 4 digits and repeat them. No React, so it can be tested.
 * - `choose`: digits missing in the first one.
 * - `confirm`: the first is complete; the second is missing.
 * - `mismatch`: the second doesn't match (it is asked for again).
 * - `ok`: they match; it can be saved.
 */
export type PinStep = 'choose' | 'confirm' | 'mismatch' | 'ok';

export function pinCheck(first: string, second: string): PinStep {
  if (first.length < 4) return 'choose';
  if (second.length < 4) return 'confirm';
  return first === second ? 'ok' : 'mismatch';
}
