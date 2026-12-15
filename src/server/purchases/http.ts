import 'server-only';
import { AuthError, requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { fmtUsd, fmtUsdc, isHeld, publicFees, PurchaseError, type SessionUser } from './flow';
import type { Purchase } from './store';

/** Signed-in user who can buy (not admin: the admin account is the treasury). */
export async function requirePurchaseUser(request: Request): Promise<SessionUser> {
  const user = await requireUser(request);
  if (user.isAdmin) throw new AuthError(403, 'The treasury account cannot add funds');
  if (!user.walletAddress) throw new PurchaseError('invalid_state', 'Your Privy wallet is not ready yet', 409);
  return { id: user.id, email: user.email, walletAddress: user.walletAddress };
}

export function handleError(e: unknown): Response {
  if (e instanceof PurchaseError) {
    return Response.json({ error: e.message, code: e.code, ...(e.purchase ? { purchase: toPublic(e.purchase) } : {}) }, { status: e.httpStatus });
  }
  return baseHandleError(e);
}

/** Public view of a purchase (without internal data). */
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
    // Internal mismatches ("Mismatch…") are not shown as-is.
    held: isHeld(p),
    notice: isHeld(p) ? 'We are checking this purchase. Your funds are safe.' : p.notice,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    depositedAt: p.depositedAt,
  };
}
