import 'server-only';
import { getOffRampProvider } from '@/server/offramp';
import { authorizationUsed, submitTransferWithAuthorization, txStatus, usdcBalanceOf } from '@/server/treasury';
import type { WithdrawalDeps } from './flow';

/** Real dependencies of the withdrawal flow. */
export async function withdrawalDeps(): Promise<WithdrawalDeps> {
  return {
    provider: await getOffRampProvider(),
    chain: { usdcBalanceOf, submitAuthorization: submitTransferWithAuthorization, txStatus, authorizationUsed },
    pendingIsSuccess: (process.env.PENDING_IS_SUCCESS ?? 'true') === 'true',
    authorizationTtlSeconds: 15 * 60,
    now: Date.now,
  };
}
