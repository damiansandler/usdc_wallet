/**
 * Numbers that count up to their value (delight, display only: they are not amounts in the money logic).
 * The last frame is always the exact original text, so a rounding is never left on screen.
 * Tested in tests/ui.motion.test.ts.
 */

/** Fast at the start and soft at the end: the number arrives and settles. */
export function easeOutExpo(t: number): number {
  if (t <= 0) return 0;
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

/**
 * The text of an amount ("≈ 78,210.00", "$1.00") with its number at the given `progress` of the run from `from`,
 * keeping the prefix, the decimals and the thousands commas.
 */
export function animatedAmount(text: string, progress: number, from = 0): string {
  if (progress >= 1) return text;
  const m = /\d[\d,]*(?:\.(\d+))?/.exec(text);
  if (!m) return text;
  const target = Number(m[0].replace(/,/g, ''));
  const decimals = m[1]?.length ?? 0;
  const value = from + (target - from) * easeOutExpo(progress);
  const shown = value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: m[0].includes(',') });
  return text.slice(0, m.index) + shown + text.slice(m.index + m[0].length);
}

/** Balance during the climb: from the previous value to the new one; at the end, the exact new text. */
export function tweenBalance(from: string, to: string, progress: number): string {
  if (progress >= 1) return to;
  const a = Number(from);
  return (a + (Number(to) - a) * easeOutExpo(progress)).toFixed(2);
}
