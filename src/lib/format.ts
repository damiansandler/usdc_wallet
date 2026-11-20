/**
 * Pesos colombianos para mostrar en la UI y en los comprobantes: "39,105.00".
 * La UI está en inglés, así que usamos "," para miles y "." para decimales
 * (con es-CO salía "39.105", que se confunde con un decimal).
 * Trabaja sobre el string decimal con bigint para no perder precisión con floats.
 */
export function formatCop(v: string): string {
  const neg = v.trim().startsWith('-');
  const [intPart, fracPart = ''] = v.trim().replace(/^[-+]/, '').split('.');
  // Redondeo a centavos mirando el tercer decimal (mitad hacia arriba).
  let cents = BigInt((intPart || '0') + (fracPart + '00').slice(0, 2));
  if (Number(fracPart[2] ?? '0') >= 5) cents += 1n;
  const whole = (cents / 100n).toLocaleString('en-US');
  const frac = (cents % 100n).toString().padStart(2, '0');
  return `${neg && cents > 0n ? '-' : ''}${whole}.${frac}`;
}
