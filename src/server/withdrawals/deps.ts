import 'server-only';
import { getOffRampProvider } from '@/server/offramp';
import { submitTransferWithAuthorization, txStatus, usdcBalanceOf } from '@/server/treasury';
import type { WithdrawalDeps } from './flow';

/** Dependencias reales del flujo de retiro. */
export async function withdrawalDeps(): Promise<WithdrawalDeps> {
  return {
    provider: await getOffRampProvider(),
    chain: { usdcBalanceOf, submitAuthorization: submitTransferWithAuthorization, txStatus },
    pendingIsSuccess: (process.env.PENDING_IS_SUCCESS ?? 'true') === 'true',
    authorizationTtlSeconds: 15 * 60,
    now: Date.now,
  };
}
