import 'server-only';
import { findUserByEmail } from '@/server/auth';
import { config } from '@/server/config';
import { authorizationUsed, submitTransferWithAuthorization, txStatus, usdcBalanceOf } from '@/server/treasury';
import type { TransferDeps } from './flow';

/** Dependencias reales del envío de USDC entre usuarios. */
export function transferDeps(): TransferDeps {
  return {
    directory: { findByEmail: findUserByEmail },
    chain: { usdcBalanceOf, submitAuthorization: submitTransferWithAuthorization, txStatus, authorizationUsed },
    limits: () => config.transfers(),
    authorizationTtlSeconds: 15 * 60,
    now: Date.now,
  };
}
