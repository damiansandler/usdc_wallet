/** Success screen logic, no React (tested in tests/ui.card-polish.test.ts). */
import type { TicketRow } from '@/components/ui/outcome';

/**
 * Splits the receipt rows: the ones the user reads (amounts, rate, date) stay visible and the technical ones
 * (what is copied or opened: provider order, transaction) are collapsed under "Technical details" (spec 006, rule 7).
 */
export function splitReceiptRows(rows: TicketRow[]): { main: TicketRow[]; technical: TicketRow[] } {
  const technical = rows.filter((r) => r.copy || r.href);
  return { main: rows.filter((r) => !(r.copy || r.href)), technical };
}
