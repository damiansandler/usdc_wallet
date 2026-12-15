import 'server-only';
import { requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { AuthError } from '@/server/auth';
import { isSharedAccount } from '@/server/shared-account';
import { WithdrawalError, type SessionUser } from './flow';
import type { Withdrawal } from './store';

/** Signed-in user who can withdraw (not admin: the admin account is the treasury). */
export async function requireWithdrawalUser(request: Request): Promise<SessionUser> {
  const user = await requireUser(request);
  if (user.isAdmin) throw new AuthError(403, 'The treasury account cannot cash out');
  if (!user.walletAddress) throw new WithdrawalError('invalid_state', 'Your Privy wallet is not ready yet', 409);
  return { id: user.id, email: user.email, walletAddress: user.walletAddress };
}

export function handleError(e: unknown): Response {
  if (e instanceof WithdrawalError) return Response.json({ error: e.message, code: e.code }, { status: e.httpStatus });
  return baseHandleError(e);
}

/** Which timeline step a withdrawal failed at. */
function failedStep(w: Withdrawal): 'payout' | 'deposit' | 'confirmed' | 'executed' | 'sent' {
  if (!w.providerPayoutId) return 'payout';
  if (!w.depositTxHash) return 'deposit';
  if (!w.depositCredited && !w.fiatStatus) return 'confirmed';
  if (!w.fiatStatus) return 'executed';
  return 'sent';
}

/** Public view of a withdrawal (without internal data such as the authorization). */
export function toPublic(w: Withdrawal, viewer: SessionUser) {
  const hideCounterparty = isSharedAccount(viewer);
  return {
    id: w.id,
    status: w.status,
    amountUsdc: w.amountUsdc,
    rail: w.rail,
    keyValue: hideCounterparty ? null : w.keyValue,
    holderName: hideCounterparty ? null : w.holderName,
    quote: {
      exchangeRate: w.quote.exchangeRate,
      feeTotalUsdc: w.quote.feeTotalUsdc,
      estimatedCop: w.quote.estimatedCop,
    },
    copAmount: w.copAmount,
    exchangeRate: w.exchangeRate,
    depositTxHash: w.depositTxHash,
    sandbox: w.sandbox,
    notice: w.notice,
    failureReason: w.failureReason,
    failedStep: w.status === 'failed' ? failedStep(w) : null,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}
