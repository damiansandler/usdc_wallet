/**
 * Montos como string decimal o bigint. Nunca floats.
 *
 * Hay dos escalas de USDC que no se pueden mezclar:
 *  - Centavos (2 decimales): monto de los payouts del proveedor. 5.67 USDC = "567".
 *  - Unidades on-chain (6 decimales): balances de cuentas/wallets. 5.67 USDC = 5670000n.
 */

export type Rounding = 'reject' | 'down' | 'half-up';

export class AmountError extends Error {}

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;

/** Convierte un decimal en string a entero escalado (bigint) con `decimals` decimales. */
export function toScaled(value: string, decimals: number, rounding: Rounding = 'reject'): bigint {
  const m = DECIMAL_RE.exec(value.trim());
  if (!m) throw new AmountError(`Invalid decimal amount: "${value}"`);
  const [, int, frac = ''] = m;
  const kept = frac.slice(0, decimals).padEnd(decimals, '0');
  const dropped = frac.slice(decimals);
  let scaled = BigInt(int + kept);
  if (dropped && /[1-9]/.test(dropped)) {
    if (rounding === 'reject') throw new AmountError(`"${value}" has more than ${decimals} decimals`);
    if (rounding === 'half-up' && dropped[0] >= '5') scaled += 1n;
  }
  return scaled;
}

/** Convierte un entero escalado a decimal en string, sin ceros finales innecesarios. */
export function fromScaled(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const s = abs.toString().padStart(decimals + 1, '0');
  const int = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, '');
  return `${negative ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** 5.67 → "567" (centavos de USDC, escala del payout de Mural). */
export function usdcToCentsString(usdc: string, rounding: Rounding = 'reject'): string {
  return toScaled(usdc, 2, rounding).toString();
}

/** "567" → "5.67". */
export function centsStringToUsdc(cents: string): string {
  if (!/^\d+$/.test(cents)) throw new AmountError(`Invalid cents value: "${cents}"`);
  return fromScaled(BigInt(cents), 2);
}

/** 5.67 → 5670000n (unidades on-chain, 6 decimales). */
export function usdcToOnchainUnits(usdc: string, rounding: Rounding = 'reject'): bigint {
  return toScaled(usdc, 6, rounding);
}

/** 5670000n → "5.67". */
export function onchainUnitsToUsdc(units: bigint | string): string {
  const v = typeof units === 'bigint' ? units : BigInt(units);
  return fromScaled(v, 6);
}

/** Multiplica dos decimales en string y devuelve el resultado con `decimals` decimales (redondeo hacia abajo). */
export function mulDecimal(a: string, b: string, decimals: number): string {
  const SCALE = 18;
  const product = toScaled(a, SCALE, 'down') * toScaled(b, SCALE, 'down');
  const shift = 10n ** BigInt(SCALE * 2 - decimals);
  return fromScaled(product / shift, decimals);
}

/**
 * Solo para la frontera con APIs que usan `number` (ej. montos en cotizaciones del proveedor).
 * Convierte un number a decimal en string sin notación científica.
 */
export function numberToDecimalString(n: number): string {
  if (!Number.isFinite(n)) throw new AmountError(`Invalid number: ${n}`);
  return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}

/** Solo para la frontera con APIs que exigen `number`. */
export function decimalStringToNumber(s: string): number {
  toScaled(s, 18, 'down'); // valida el formato
  return Number(s);
}
