/** Lógica de pantalla de la tarjeta, sin React (probada en tests/ui.card-polish.test.ts). */
import { formatMoney, type CardPayment } from '@/components/card/types';
import type { TicketRow } from '@/components/ui/outcome';

/**
 * En su entorno de prueba, Immersve reemplaza el nombre del documento por uno inventado ("test_…").
 * Ese nombre no significa nada para el usuario: no se muestra (spec 006, sin avisos de prueba).
 */
export function isPlaceholderHolder(name: string | null | undefined) {
  return !name?.trim() || /^test_/i.test(name.trim());
}

/**
 * Nombre impreso en la tarjeta al mostrar los datos. El emisor lo devuelve en mayúsculas y sin el "_"
 * ("TESTRXHLJZWCJJ …"), así que no alcanza con mirarlo a él: si el titular es el inventado, tampoco se imprime.
 */
export function embossedLabel(embossed: string | null | undefined, holderName: string | null | undefined): string | null {
  if (!embossed?.trim()) return null;
  if (isPlaceholderHolder(holderName) || /^test_/i.test(embossed.trim())) return null;
  return embossed.trim();
}

/** La línea debajo de Details / Freeze / PIN: ahí, junto al botón, se ve también el error de Details. */
export function cardHint(s: { loading: boolean; shown: boolean; frozen: boolean; revealError: string | null }): { text: string; error: boolean } {
  if (s.loading) return { text: 'Loading card details…', error: false };
  if (s.revealError) return { text: s.revealError, error: true };
  if (s.shown) return { text: 'Details come straight from the card issuer and hide on their own.', error: false };
  if (s.frozen) return { text: 'Frozen: payments are declined until you unfreeze it.', error: false };
  return { text: 'Card details stay hidden until you tap Details.', error: false };
}

/** Comprobante de una compra aprobada: el mismo ticket que los demás movimientos de plata. */
export function purchaseDone(p: CardPayment, last4: string): { title: string; subtitle: string; ticket: { label: string; amount: string; unit: string; rows: TicketRow[] } } {
  return {
    title: 'Payment approved',
    subtitle: `at ${p.merchant}`,
    ticket: {
      label: 'You paid',
      amount: `$${formatMoney(p.amountUsdc)}`,
      unit: 'USD',
      rows: [
        { label: 'Store', value: p.merchant },
        { label: 'Card', value: `•••• ${last4}` },
        // "Collecting": la red aprobó y el USDC todavía se está cobrando de la wallet.
        { label: 'Status', value: p.status === 'collected' ? 'Approved' : 'Approved · collecting' },
        { label: 'Network fee', value: 'Free', tone: 'positive' },
        { label: 'Date', value: new Date(p.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) },
      ],
    },
  };
}
