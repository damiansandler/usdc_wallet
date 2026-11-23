/**
 * Limpia lo que el usuario escribe en un campo de monto (spec 006, AmountInput) sin cambiar su valor.
 * Teclados en español escriben "12,50"; en EE. UU. se escribe "1,000" o se pega "$1,234.56". Reglas:
 * - Con punto y coma a la vez, el último que aparece es el decimal y el otro separa miles
 *   (si arma grupos de 3; si no, vale el primer separador).
 * - Con solo comas: separan miles si hay más de una o si la única tiene exactamente 3 dígitos detrás
 *   ("1,000"); si no, es la coma decimal ("12,50").
 * - Con solo puntos: separan miles si hay más de uno y todos los grupos tienen 3 dígitos ("1.000.000");
 *   si no, vale el primero ("1.2.3" → "1.23").
 * - Se cortan los decimales de más (USDC tiene 6).
 * No valida mínimos ni máximos: eso lo decide cada flujo con los límites de la API.
 * El campo debe aplicar esto al texto completo (no tecla por tecla), si no "1," se volvería "1." antes del "000".
 */
export function sanitizeAmount(raw: string, maxDecimals = 6): string {
  let s = raw.replace(/[^0-9.,]/g, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? '.' : ',';
    const thousands = dec === '.' ? ',' : '.';
    const [intPart] = s.split(dec);
    // Solo es separador de miles si arma grupos de 3 ("1,234.5"); si no ("1,2.3") vale el primer separador.
    const validThousands = intPart.split(thousands).slice(1).every((g) => g.length === 3);
    s = validThousands ? s.split(thousands).join('').replace(',', '.') : s.replace(/,/g, '.');
  } else if (lastComma !== -1) {
    const groups = s.split(',');
    const isThousands = groups.length > 2 || groups[1].length === 3;
    s = isThousands ? groups.join('') : groups.join('.');
  } else if (lastDot !== -1) {
    const groups = s.split('.');
    if (groups.length > 2 && groups.slice(1).every((g) => g.length === 3)) s = groups.join('');
  }
  const dot = s.indexOf('.');
  if (dot === -1) return s;
  const whole = s.slice(0, dot);
  const frac = s.slice(dot + 1).replace(/\./g, '').slice(0, maxDecimals);
  return maxDecimals === 0 ? whole : `${whole || '0'}.${frac}`;
}

/** Código de N dígitos: solo números, cortado al largo (sirve al pegar "123 456"). */
export function sanitizeCode(raw: string, length: number) {
  return raw.replace(/\D/g, '').slice(0, length);
}

/** Casilla resaltada de un CodeInput: sigue al foco real; con todas llenas, la última. */
export function activeCodeBox(filled: number, length: number, focused: boolean): number | null {
  return focused ? Math.min(filled, length - 1) : null;
}
