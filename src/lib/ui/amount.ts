/**
 * Limpia lo que el usuario escribe en un campo de monto (spec 006, AmountInput) sin cambiar su valor.
 * Teclados en español escriben "12,50"; en EE. UU. se escribe "1,000" o se pega "$1,234.56". Reglas:
 * - Con punto y coma a la vez, el último que aparece es el decimal y el otro separa miles
 *   (si arma grupos de 3; si no, vale el primer separador).
 * - Con solo comas: separan miles si el primer grupo tiene 1–3 cifras sin 0 adelante y todos los demás
 *   tienen 3 ("1,000", "12,345,678"); si no, la primera coma es la decimal ("12,50", "0,500").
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
    // Una coma suelta al final ("1,000," mientras se escribe "1,000,000") no cuenta como grupo.
    if (groups.length > 2 && groups[groups.length - 1] === '') groups.pop();
    // Miles solo con un primer grupo de 1–3 cifras que no empieza en 0 y grupos de 3 detrás:
    // "0,500" y ",500" son decimales (0.5), "1,000,5" no arma miles (vale la primera coma).
    const isThousands = /^[1-9]\d{0,2}$/.test(groups[0]) && groups.slice(1).every((g) => g.length === 3);
    s = isThousands ? groups.join('') : `${groups[0]}.${groups.slice(1).join('')}`;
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

/**
 * Lo que el campo de monto acepta al escribir: el valor interpretado, o `null` si la tecla agrega
 * más decimales de los permitidos (se ignora la tecla). Así lo que se ve y lo que se envía coinciden.
 */
export function acceptAmount(text: string, maxDecimals: number): string | null {
  const full = sanitizeAmount(text, 18);
  const decimals = full.includes('.') ? full.split('.')[1].length : 0;
  return decimals > maxDecimals ? null : full;
}
