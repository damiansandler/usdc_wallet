/** Card screen logic, no React (tested in tests/ui.card-polish.test.ts). */
import { formatMoney, type CardPayment } from '@/components/card/types';
import type { TicketRow } from '@/components/ui/outcome';
import { sentence } from './format';

/**
 * In its test environment, Immersve replaces the document name with an invented one ("test_…").
 * That name means nothing to the user: it isn't shown (spec 006, no test notices).
 */
export function isPlaceholderHolder(name: string | null | undefined) {
  return !name?.trim() || /^test_/i.test(name.trim());
}

/**
 * Name printed on the card when showing the details. The issuer returns it uppercase and without the "_"
 * ("TESTRXHLJZWCJJ …"), so checking it alone isn't enough: if the holder is the invented one, it isn't printed either.
 */
export function embossedLabel(embossed: string | null | undefined, holderName: string | null | undefined): string | null {
  if (!embossed?.trim()) return null;
  if (isPlaceholderHolder(holderName) || /^test_/i.test(embossed.trim())) return null;
  return embossed.trim();
}

/**
 * The line below "Show card details": that button's error, that the details hide themselves, or that the card is
 * frozen. Empty at rest and while loading (the button already says it).
 */
export function cardHint(s: { loading: boolean; shown: boolean; frozen: boolean; revealError: string | null }): { text: string; error: boolean } {
  if (s.loading) return { text: '', error: false };
  if (s.revealError) return { text: s.revealError, error: true };
  if (s.shown) return { text: 'Details come straight from the card issuer and hide on their own.', error: false };
  if (s.frozen) return { text: 'Frozen: payments are declined until you unfreeze it.', error: false };
  return { text: '', error: false };
}

/** Text of the "Show card details" error: the server's if there is one, without repeating "Try again" if it already says so. */
export function revealErrorText(serverMessage: string | null): string {
  if (!serverMessage?.trim()) return "Couldn't load your card details. Try again.";
  const text = sentence(serverMessage.trim());
  return /try again/i.test(text) ? text : `${text} Try again.`;
}

/** Receipt of an approved purchase: the same ticket as the other money transactions. */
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
        // "Collecting": the network approved and the USDC is still being charged from the wallet.
        { label: 'Status', value: p.status === 'collected' ? 'Approved' : 'Approved · collecting' },
        { label: 'Network fee', value: 'Free', tone: 'positive' },
        { label: 'Date', value: new Date(p.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) },
      ],
    },
  };
}

/**
 * What to tell the user about a test purchase. Approved only when the card network said so: `signed` means it
 * hasn't answered yet, so nothing is asserted and trying again must be the same payment.
 */
export function purchaseOutcome(p: CardPayment): { kind: 'approved' } | { kind: 'checking' | 'failed'; text: string } {
  switch (p.status) {
    case 'approved':
    case 'collecting':
    case 'collected':
      return { kind: 'approved' };
    case 'declined':
      return { kind: 'failed', text: `Declined at ${p.merchant}: ${p.declineReason ?? 'declined'}. No money was moved.` };
    case 'expired':
      return { kind: 'failed', text: 'This payment expired before it was sent. Nothing was charged. Start a new one.' };
    case 'not_collected':
      return { kind: 'failed', text: "Not collected: the USDC couldn't be taken from your wallet." };
    default:
      return { kind: 'checking', text: "The card network hasn't confirmed this payment yet. Check Card transactions before trying again." };
  }
}
