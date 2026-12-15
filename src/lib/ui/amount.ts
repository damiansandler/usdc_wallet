/**
 * Cleans what the user types in an amount field (spec 006, AmountInput) without changing its value.
 * Spanish-locale keyboards type "12,50"; in the US one types "1,000" or pastes "$1,234.56". Rules:
 * - With both a dot and a comma, the last one to appear is the decimal and the other separates thousands
 *   (if it forms groups of 3; otherwise the first separator counts).
 * - With commas only: they separate thousands if the first group has 1–3 digits with no leading 0 and all the others
 *   have 3 ("1,000", "12,345,678"); otherwise the first comma is the decimal ("12,50", "0,500").
 * - With dots only: they separate thousands if there is more than one and all groups have 3 digits ("1.000.000");
 *   otherwise the first one counts ("1.2.3" → "1.23").
 * - Extra decimals are cut off (USDC has 6).
 * It doesn't validate minimums or maximums: each flow decides that with the API limits.
 * The field must apply this to the full text (not key by key), otherwise "1," would become "1." before the "000".
 */
export function sanitizeAmount(raw: string, maxDecimals = 6): string {
  let s = raw.replace(/[^0-9.,]/g, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? '.' : ',';
    const thousands = dec === '.' ? ',' : '.';
    const [intPart] = s.split(dec);
    // Only a thousands separator if it forms groups of 3 ("1,234.5"); otherwise ("1,2.3") the first separator counts.
    const validThousands = intPart.split(thousands).slice(1).every((g) => g.length === 3);
    s = validThousands ? s.split(thousands).join('').replace(',', '.') : s.replace(/,/g, '.');
  } else if (lastComma !== -1) {
    const groups = s.split(',');
    // A stray trailing comma ("1,000," while typing "1,000,000") doesn't count as a group.
    if (groups.length > 2 && groups[groups.length - 1] === '') groups.pop();
    // Thousands only with a first group of 1–3 digits not starting with 0 and groups of 3 after it:
    // "0,500" and ",500" are decimals (0.5), "1,000,5" doesn't form thousands (the first comma counts).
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

/** N-digit code: digits only, cut to length (works when pasting "123 456"). */
export function sanitizeCode(raw: string, length: number) {
  return raw.replace(/\D/g, '').slice(0, length);
}

/** Highlighted box of a CodeInput: follows the real focus; with all filled, the last one. */
export function activeCodeBox(filled: number, length: number, focused: boolean): number | null {
  return focused ? Math.min(filled, length - 1) : null;
}

/**
 * What the amount field accepts while typing: the interpreted value, or `null` if the key adds
 * more decimals than allowed (the key is ignored). That way what is seen and what is sent match.
 */
export function acceptAmount(text: string, maxDecimals: number): string | null {
  const full = sanitizeAmount(text, 18);
  const decimals = full.includes('.') ? full.split('.')[1].length : 0;
  return decimals > maxDecimals ? null : full;
}
