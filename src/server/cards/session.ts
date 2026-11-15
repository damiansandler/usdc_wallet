import 'server-only';
import type { Address, Hash, Hex } from 'viem';
import { withAdvisoryLock } from '@/server/db';
import type { SendResult } from '@/server/treasury';
import type { TransferAuthorization } from '@/server/withdrawals/deposit';
import { openToken, sealToken } from './crypto';
import { forgetSession, getAccount, updateAccount, type CardAccount } from './store';
import { CardProviderError, type CardProvider } from './types';

/**
 * Piezas compartidas de la tarjeta (specs/004-virtual-card-immersve): dependencias, errores y la
 * sesión con el proveedor (tokens cifrados en la base, renovados bajo un lock por usuario).
 */

export type CardUser = { id: string; email: string | null; walletAddress: Address };

export type CardDeps = {
  provider: CardProvider;
  chain: {
    usdcBalanceOf(address: Address): Promise<bigint>;
    submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    sendUsdc(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
    authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean>;
    treasuryAddress(): Address;
    /** true si la tesorería tiene POL para pagar el gas de pagos de prueba y devoluciones. */
    treasuryHasGas(): Promise<boolean>;
  };
  /** Espejo de saldo y pagos de prueba (ADR 0013, solo testnet). */
  mirrorEnabled: () => boolean;
  authorizationTtlSeconds: number;
  now: () => number;
};

export class CardError extends Error {
  constructor(
    public readonly code:
      | 'card_unavailable'
      | 'invalid_signature'
      | 'login_required'
      | 'kyc_not_approved'
      | 'invalid_phone'
      | 'invalid_nickname'
      | 'invalid_pin'
      | 'no_card'
      | 'not_available'
      | 'invalid_request'
      | 'invalid_amount'
      | 'insufficient_balance'
      | 'payment_in_progress'
      | 'idempotency_conflict'
      | 'not_found'
      | 'authorization_expired'
      | 'not_refundable'
      | 'refund_declined'
      | 'treasury_unavailable',
    message: string,
    public readonly httpStatus = 400,
    public readonly details?: Record<string, string | number | null>,
  ) {
    super(message);
  }
}

export const UNAVAILABLE = 'The card service is unavailable. Nothing was charged or moved. Try again later.';

/** Convierte un error del proveedor en "servicio no disponible" (los demás errores siguen igual). */
export async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CardProviderError) throw new CardError('card_unavailable', UNAVAILABLE, 503);
    throw e;
  }
}

// Se renueva un poco antes de que venza para no usar un token que expira en medio del pedido.
const RENEW_MARGIN_MS = 60 * 1000;
const FALLBACK_TTL_MS = 10 * 60 * 1000;

/** Vencimiento (ms) leído del JWT de acceso; si no se puede leer, un vencimiento corto. */
export function tokenExpiry(accessToken: string, now: number): number {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown };
    if (typeof payload.exp === 'number' && payload.exp > 0) return payload.exp * 1000;
  } catch {
    // formato desconocido: vencimiento corto
  }
  return now + FALLBACK_TTL_MS;
}

export function sealSession(s: { accessToken: string; refreshToken: string }, now: number) {
  return { accessTokenSealed: sealToken(s.accessToken), refreshTokenSealed: sealToken(s.refreshToken), accessExpiresAt: tokenExpiry(s.accessToken, now) };
}

/**
 * Token de acceso vigente del usuario, renovándolo si venció. `null` si no hay sesión o el proveedor
 * ya no acepta el refresh token: el usuario tiene que volver a firmar el login.
 * El refresh token es de un solo uso: la renovación va bajo un lock por usuario.
 */
export async function accessToken(user: CardUser, deps: CardDeps): Promise<{ token: string; account: CardAccount } | null> {
  const account = await getAccount(user.id);
  if (!account || !account.refreshTokenSealed) return null;
  if (account.accessExpiresAt - RENEW_MARGIN_MS > deps.now()) return { token: openToken(account.accessTokenSealed), account };

  return withAdvisoryLock(`card-session:${user.id}`, async () => {
    const current = await getAccount(user.id);
    if (!current || !current.refreshTokenSealed) return null;
    // Otro pedido ya la renovó mientras esperábamos el lock.
    if (current.accessExpiresAt - RENEW_MARGIN_MS > deps.now()) return { token: openToken(current.accessTokenSealed), account: current };
    let renewed: { accessToken: string; refreshToken: string };
    try {
      renewed = await deps.provider.refresh(openToken(current.refreshTokenSealed));
    } catch (e) {
      if (e instanceof CardProviderError && (e.status === 401 || e.status === 403)) {
        await forgetSession(user.id, deps.now());
        return null;
      }
      throw e;
    }
    const saved = await updateAccount(user.id, sealSession(renewed, deps.now()), deps.now());
    return { token: renewed.accessToken, account: saved };
  });
}
