/** Display formats of direction B (spec 006). */

/** "1250.5" → { whole: "1,250", cents: ".50" }: the cents are shown dimmed. */
export function balanceParts(value: string) {
  const [whole, cents] = Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split('.');
  return { whole, cents: `.${cents}` };
}

/** "0x3bEf550F…" → "3bEf 550F …": in groups of 4, easier to read and compare. */
export function groupAddress(address: string) {
  return address.replace(/^0x/, '').match(/.{1,4}/g)?.join(' ') ?? address;
}

/** Seconds left until the code can be resent (0 if it can already be). */
export function secondsLeft(until: number, now: number) {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Adds the final period if missing (server messages don't always bring one). */
export function sentence(text: string) {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** 7 → "0:07", 75 → "1:15". */
export function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** "1250.5" → "1,250.50". */
export const usd = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
