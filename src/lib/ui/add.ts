/**
 * Server notices of a card purchase (src/server/purchases/flow.ts) in plain words
 * (spec 006, rule 7). The original text goes only inside "Technical details". No React, so it can be tested.
 */

export type AddNotice = {
  /** Plain line for the screen. */
  line: string;
  /** false if the purchase won't advance on its own (don't promise "it keeps going"). */
  progressing: boolean;
};

export function addNotice(notice: string | null, held = false): AddNotice | null {
  if (!notice) return null;
  // Mismatched amounts: the forward is held until someone reviews it.
  if (held) return { line: "We found a problem with this payment and we're looking into it. Contact support if it isn't solved soon.", progressing: false };
  if (/retrying/i.test(notice)) return { line: "We're retrying the transfer to your wallet.", progressing: true };
  if (/not visible on the network/i.test(notice)) return { line: "We're confirming the transfer to your wallet.", progressing: true };
  return { line: "We're still checking your payment.", progressing: true };
}
