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

/** Segundos que faltan para poder reenviar el código (0 si ya se puede). */
export function secondsLeft(until: number, now: number) {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Agrega el punto final si falta (los mensajes del servidor no siempre lo traen). */
export function sentence(text: string) {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** 7 → "0:07", 75 → "1:15". */
export function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
