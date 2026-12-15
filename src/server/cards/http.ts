import 'server-only';
import { formatUnits } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { AuthError, requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { CardError, type CardUser } from './session';
import type { CardPayment } from './store';

/** Logged-in user who can have a card (not admin: the admin account is the treasury). */
export async function requireCardUser(request: Request): Promise<CardUser> {
  const user = await requireUser(request);
  if (user.isAdmin) throw new AuthError(403, 'The treasury account cannot have a card');
  if (!user.walletAddress) throw new CardError('invalid_request', 'Your Privy wallet is not ready yet', 409);
  return { id: user.id, email: user.email, walletAddress: user.walletAddress };
}

export function handleError(e: unknown): Response {
  if (e instanceof CardError) return Response.json({ error: e.message, code: e.code, ...e.details }, { status: e.httpStatus });
  return baseHandleError(e);
}

/** Public view of a test payment: no wallet, authorization or signature. */
export function toPublicPayment(p: CardPayment) {
  return {
    id: p.id,
    merchant: p.merchant,
    amountUsdc: formatUnits(p.amount, USDC_DECIMALS),
    status: p.status,
    declineReason: p.declineReason,
    refundStatus: p.refundStatus,
    txHash: p.txHash,
    refundTxHash: p.refundTxHash,
    createdAt: p.createdAt,
  };
}

/** JSON body as an object (empty if it is not valid JSON). */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

export const bad = (error: string) => Response.json({ error, code: 'invalid_request' }, { status: 400 });
