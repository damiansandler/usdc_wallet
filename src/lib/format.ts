/**
 * Colombian pesos for display in the UI and receipts: "39,105.00".
 * The UI is in English, so we use "," for thousands and "." for decimals
 * (with es-CO it came out "39.105", which is mistaken for a decimal).
 * Works on the decimal string with bigint so floats don't lose precision.
 */
export function formatCop(v: string): string {
  const neg = v.trim().startsWith('-');
  const [intPart, fracPart = ''] = v.trim().replace(/^[-+]/, '').split('.');
  // Rounded to cents by looking at the third decimal (half up).
  let cents = BigInt((intPart || '0') + (fracPart + '00').slice(0, 2));
  if (Number(fracPart[2] ?? '0') >= 5) cents += 1n;
  const whole = (cents / 100n).toLocaleString('en-US');
  const frac = (cents % 100n).toString().padStart(2, '0');
  return `${neg && cents > 0n ? '-' : ''}${whole}.${frac}`;
}
