/**
 * Avisos del servidor de una compra con tarjeta (src/server/purchases/flow.ts) en palabras simples
 * (spec 006, regla 7). El texto original va solo dentro de "Technical details". Sin React, para probarlo.
 */

export type AddNotice = {
  /** Línea simple para la pantalla. */
  line: string;
  /** false si la compra no va a avanzar sola (no prometer "sigue solo"). */
  progressing: boolean;
};

export function addNotice(notice: string | null): AddNotice | null {
  if (!notice) return null;
  // Montos que no coinciden: el reenvío se frena hasta que alguien lo revise.
  if (/^Mismatch/i.test(notice)) return { line: "We found a problem with this payment and we're looking into it. Contact support if it isn't solved soon.", progressing: false };
  if (/retrying/i.test(notice)) return { line: "We're retrying the transfer to your wallet.", progressing: true };
  if (/not visible on the network/i.test(notice)) return { line: "We're confirming the transfer to your wallet.", progressing: true };
  return { line: "We're still checking your payment.", progressing: true };
}
