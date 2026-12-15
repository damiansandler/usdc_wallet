import 'server-only';
import { isDemoAccount } from '@/lib/demo';

/**
 * ¿Es la cuenta demo, que comparten todos los visitantes (ADR 0016)? A quién le mandó plata uno (email,
 * llave Bre-B, titular) lo vería el siguiente, así que para esa cuenta no se devuelve. Se omite en el
 * servidor y no en la pantalla: sus credenciales son públicas y cualquiera puede leer las respuestas.
 */
export function isSharedAccount(user: { email: string | null }): boolean {
  return isDemoAccount(user.email ?? undefined, process.env.NEXT_PUBLIC_DEMO_EMAIL);
}

/** Cómo se nombra a la otra parte cuando no se puede decir quién es. */
export const SOMEONE = 'a USDC Wallet user';
export const SOME_BANK = 'a bank account';
