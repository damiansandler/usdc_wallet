import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from '@/server/config';

/**
 * Los tokens de sesión de Immersve son credenciales del usuario: se guardan cifrados (AES-256-GCM)
 * para que una copia de la base sola no alcance para operar su tarjeta.
 * Formato: base64(iv[12] | tag[16] | texto cifrado).
 */
export function sealToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', config.cardTokenKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function openToken(sealed: string): string {
  const raw = Buffer.from(sealed, 'base64');
  if (raw.length < 29) throw new Error('Invalid sealed token');
  const decipher = createDecipheriv('aes-256-gcm', config.cardTokenKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
