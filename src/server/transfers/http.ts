import 'server-only';
import { AuthError, requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { isSharedAccount } from '@/server/shared-account';
import { fmtUsdc, TransferError, type Sender } from './flow';
import type { Transfer } from './store';

/** Signed-in user who can send USDC (not admin: the admin account is the treasury). */
export async function requireTransferUser(request: Request): Promise<Sender> {
  const user = await requireUser(request);
  if (user.isAdmin) throw new AuthError(403, 'The treasury account cannot send transfers');
  if (!user.walletAddress) throw new TransferError('invalid_request', 'Your Privy wallet is not ready yet', 409);
  return { id: user.id, email: user.email, walletAddress: user.walletAddress };
}

export function handleError(e: unknown): Response {
  if (e instanceof TransferError) return Response.json({ error: e.message, code: e.code, ...e.details }, { status: e.httpStatus });
  return baseHandleError(e);
}

/** Public view of a transfer for its sender: no wallet addresses and no authorization. */
export function toPublic(t: Transfer, viewer: Sender) {
  return {
    id: t.id,
    status: t.status,
    amountUsdc: fmtUsdc(t.amount),
    recipientEmail: isSharedAccount(viewer) ? null : t.recipientEmail,
    txHash: t.txHash,
    failureReason: t.failureReason,
    submittedAt: t.submittedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

/** JSON body as an object (empty if it is not valid JSON). */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}
