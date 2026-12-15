import 'server-only';
import { AuthError, requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { isSharedAccount } from '@/server/shared-account';
import { fmtUsdc, TransferError, type Sender } from './flow';
import type { Transfer } from './store';

/** Usuario logueado que puede enviar USDC (no admin: la cuenta admin es la tesorería). */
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

/** Vista pública de un envío para quien lo envía: sin direcciones de wallet ni la autorización. */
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

/** Body JSON como objeto (vacío si no es JSON válido). */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}
