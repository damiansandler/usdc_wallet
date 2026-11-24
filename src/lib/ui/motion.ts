/**
 * Números que suben hasta su valor (delight, solo para mostrar: no son montos de la lógica de plata).
 * El último cuadro es siempre el texto original exacto, así nunca queda un redondeo a la vista.
 * Probado en tests/ui.motion.test.ts.
 */

/** Rápido al principio y suave al final: el número llega y se asienta. */
export function easeOutExpo(t: number): number {
  if (t <= 0) return 0;
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

/**
 * El texto de un monto ("≈ 78,210.00", "$1.00") con su número al `progress` del recorrido desde `from`,
 * conservando el prefijo, los decimales y las comas de miles.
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

/** Saldo durante la subida: del valor anterior al nuevo; al final, el texto nuevo exacto. */
export function tweenBalance(from: string, to: string, progress: number): string {
  if (progress >= 1) return to;
  const a = Number(from);
  return (a + (Number(to) - a) * easeOutExpo(progress)).toFixed(2);
}
