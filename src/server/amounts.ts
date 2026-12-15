/**
 * Amounts as decimal strings or bigint. Never floats.
 *
 * There are two USDC scales that must not be mixed:
 *  - Cents (2 decimals): the provider's payout amount. 5.67 USDC = "567".
 *  - On-chain units (6 decimals): account/wallet balances. 5.67 USDC = 5670000n.
 */

export type Rounding = 'reject' | 'down' | 'half-up';

export class AmountError extends Error {}

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;

/** Converts a decimal string to a scaled integer (bigint) with `decimals` decimals. */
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

/** Converts a scaled integer to a decimal string, without unnecessary trailing zeros. */
export function fromScaled(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const s = abs.toString().padStart(decimals + 1, '0');
  const int = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, '');
  return `${negative ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** 5.67 → "567" (USDC cents, the scale of Mural's payout). */
export function usdcToCentsString(usdc: string, rounding: Rounding = 'reject'): string {
  return toScaled(usdc, 2, rounding).toString();
}

/** "567" → "5.67". */
export function centsStringToUsdc(cents: string): string {
  if (!/^\d+$/.test(cents)) throw new AmountError(`Invalid cents value: "${cents}"`);
  return fromScaled(BigInt(cents), 2);
}

/** 5.67 → 5670000n (on-chain units, 6 decimals). */
export function usdcToOnchainUnits(usdc: string, rounding: Rounding = 'reject'): bigint {
  return toScaled(usdc, 6, rounding);
}

/** 5670000n → "5.67". */
export function onchainUnitsToUsdc(units: bigint | string): string {
  const v = typeof units === 'bigint' ? units : BigInt(units);
  return fromScaled(v, 6);
}

/** Multiplies two decimal strings and returns the result with `decimals` decimals (rounded down). */
export function mulDecimal(a: string, b: string, decimals: number): string {
  const SCALE = 18;
  const product = toScaled(a, SCALE, 'down') * toScaled(b, SCALE, 'down');
  const shift = 10n ** BigInt(SCALE * 2 - decimals);
  return fromScaled(product / shift, decimals);
}

/**
 * Only for the boundary with APIs that use `number` (e.g. amounts in provider quotes).
 * Converts a number to a decimal string without scientific notation.
 */
export function numberToDecimalString(n: number): string {
  if (!Number.isFinite(n)) throw new AmountError(`Invalid number: ${n}`);
  return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}

/** Only for the boundary with APIs that require `number`. */
export function decimalStringToNumber(s: string): number {
  toScaled(s, 18, 'down'); // validates the format
  return Number(s);
}
