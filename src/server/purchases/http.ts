import 'server-only';
import { AuthError, requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { fmtUsd, fmtUsdc, publicFees, PurchaseError, type SessionUser } from './flow';
import type { Purchase } from './store';

/** Usuario logueado que puede comprar (no admin: la cuenta admin es la tesorería). */
export async function requirePurchaseUser(request: Request): Promise<SessionUser> {
  const user = await requireUser(request);
  if (user.isAdmin) throw new AuthError(403, 'The treasury account cannot add funds');
  if (!user.walletAddress) throw new PurchaseError('invalid_state', 'Your Privy wallet is not ready yet', 409);
  return { id: user.id, email: user.email, walletAddress: user.walletAddress };
}

export function handleError(e: unknown): Response {
  if (e instanceof PurchaseError) return Response.json({ error: e.message, code: e.code }, { status: e.httpStatus });
  return baseHandleError(e);
}

/** Vista pública de una compra (sin datos internos). */
export function toPublic(p: Purchase) {
  return {
    id: p.id,
    status: p.status,
    amountUsdc: fmtUsdc(p.amount),
    totalUsd: fmtUsd(p.totalCents),
    fees: publicFees(p.fees),
    coinflowPaymentId: p.coinflowPaymentId,
    forwardTxHash: p.forwardStatus === 'none' ? null : p.forwardTxHash,
    failure: p.failureCategory ? { category: p.failureCategory, message: p.failureMessage } : null,
    // Las diferencias internas ("Mismatch…") no se muestran tal cual.
    notice: p.notice?.startsWith('Mismatch') ? 'We are checking this purchase. Your funds are safe.' : p.notice,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    depositedAt: p.depositedAt,
  };
}

export type PublicPurchase = ReturnType<typeof toPublic>;
