/**
 * PIN de la tarjeta en dos pasos (spec 006): elegir 4 dígitos y repetirlos. Sin React, para probarlo.
 * - `choose`: faltan dígitos en el primero.
 * - `confirm`: el primero está completo; falta el segundo.
 * - `mismatch`: el segundo no coincide (se vuelve a pedir).
 * - `ok`: coinciden; se puede guardar.
 */
export type PinStep = 'choose' | 'confirm' | 'mismatch' | 'ok';

export function pinCheck(first: string, second: string): PinStep {
  if (first.length < 4) return 'choose';
  if (second.length < 4) return 'confirm';
  return first === second ? 'ok' : 'mismatch';
}
