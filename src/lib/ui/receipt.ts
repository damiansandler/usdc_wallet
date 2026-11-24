/** Lógica de la pantalla de éxito, sin React (probada en tests/ui.card-polish.test.ts). */
import type { TicketRow } from '@/components/ui/outcome';

/**
 * Separa las filas del comprobante: las que el usuario lee (montos, tasa, fecha) quedan a la vista y las técnicas
 * (lo que se copia o se abre: orden del proveedor, transacción) van plegadas en "Technical details" (spec 006, regla 7).
 */
export function splitReceiptRows(rows: TicketRow[]): { main: TicketRow[]; technical: TicketRow[] } {
  const technical = rows.filter((r) => r.copy || r.href);
  return { main: rows.filter((r) => !(r.copy || r.href)), technical };
}
