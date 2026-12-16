import 'server-only';
import type { Address, Hash, Hex } from 'viem';
import { withAdvisoryLock } from '@/server/db';
import type { SendResult } from '@/server/treasury';
import type { TransferAuthorization } from '@/server/eip3009';
import { openToken, sealToken } from './crypto';
import { forgetSession, getAccount, updateAccount, type CardAccount } from './store';
import { CardProviderError, type CardProvider } from './types';

/**
 * Shared card pieces (specs/004-virtual-card-immersve): dependencies, errors and the
 * provider session (tokens encrypted in the database, refreshed under a per-user lock).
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
    /** true if the treasury has POL to pay the gas for test payments and refunds. */
    treasuryHasGas(): Promise<boolean>;
  };
  /** Mirror of balance and test payments (ADR 0013, testnet only). */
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
      | 'daily_limit'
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

/** Turns a provider error into "service unavailable" (other errors stay as they are). */
export async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CardProviderError) throw new CardError('card_unavailable', UNAVAILABLE, 503);
    throw e;
  }
}

// Refreshed a little before expiry so a token does not expire in the middle of a request.
const RENEW_MARGIN_MS = 60 * 1000;
const FALLBACK_TTL_MS = 10 * 60 * 1000;

/** Expiry (ms) read from the access JWT; if it cannot be read, a short expiry. */
export function tokenExpiry(accessToken: string, now: number): number {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown };
    if (typeof payload.exp === 'number' && payload.exp > 0) return payload.exp * 1000;
  } catch {
    // unknown format: short expiry
  }
  return now + FALLBACK_TTL_MS;
}

export function sealSession(s: { accessToken: string; refreshToken: string }, now: number) {
  return { accessTokenSealed: sealToken(s.accessToken), refreshTokenSealed: sealToken(s.refreshToken), accessExpiresAt: tokenExpiry(s.accessToken, now) };
}

/**
 * The user's valid access token, refreshing it if expired. `null` if there is no session or the provider
 * no longer accepts the refresh token: the user must sign the login again.
 * The refresh token is single-use: the refresh runs under a per-user lock.
 */
export async function accessToken(user: CardUser, deps: CardDeps): Promise<{ token: string; account: CardAccount } | null> {
  const account = await getAccount(user.id);
  if (!account || !account.refreshTokenSealed) return null;
  if (account.accessExpiresAt - RENEW_MARGIN_MS > deps.now()) return { token: openToken(account.accessTokenSealed), account };

  return withAdvisoryLock(`card-session:${user.id}`, async () => {
    const current = await getAccount(user.id);
    if (!current || !current.refreshTokenSealed) return null;
    // Another request already refreshed it while we waited for the lock.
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
