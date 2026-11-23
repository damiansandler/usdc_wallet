/** Formatos de pantalla de la dirección B (spec 006). */

/** "1250.5" → { whole: "1,250", cents: ".50" }: los centavos se muestran atenuados. */
export function balanceParts(value: string) {
  const [whole, cents] = Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split('.');
  return { whole, cents: `.${cents}` };
}

/** "0x3bEf550F…" → "3bEf 550F …": en grupos de 4, más fácil de leer y comparar. */
export function groupAddress(address: string) {
  return address.replace(/^0x/, '').match(/.{1,4}/g)?.join(' ') ?? address;
}
