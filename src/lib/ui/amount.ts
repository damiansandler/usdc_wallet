/**
 * Limpia lo que el usuario escribe en un campo de monto (spec 006, AmountInput).
 * - La coma cuenta como separador decimal: teclados en español (es-CO, es-UY) la usan,
 *   y borrarla convertiría "12,50" en "1250" sin aviso.
 * - Solo se acepta el primer separador: "1.2.3" queda "1.23".
 * - Se cortan los decimales de más (USDC tiene 6) para que nunca se escriba algo que no se puede enviar.
 * No valida mínimos ni máximos: eso lo decide cada flujo con los límites de la API.
 */
export function sanitizeAmount(raw: string, maxDecimals = 6): string {
  const cleaned = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const dot = cleaned.indexOf('.');
  if (dot === -1) return cleaned;
  const whole = cleaned.slice(0, dot);
  const frac = cleaned.slice(dot + 1).replace(/\./g, '').slice(0, maxDecimals);
  return maxDecimals === 0 ? whole : `${whole || '0'}.${frac}`;
}
