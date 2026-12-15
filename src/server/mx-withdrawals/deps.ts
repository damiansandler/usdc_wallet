import 'server-only';
import { config } from '@/server/config';
import { transakProvider } from '@/server/providers/transak/api';
import {
  authorizationUsed,
  sendTestToken,
  submitTransferWithAuthorization,
  treasuryAddress,
  treasuryPolBalance,
  treasuryTestTokenBalance,
  txStatus,
  usdcBalanceOf,
} from '@/server/treasury';
import type { MxDeps } from './flow';

/** Real dependencies of the Mexico withdrawal (Transak + Polygon Amoy). */
export function mxWithdrawalDeps(): MxDeps {
  return {
    provider: transakProvider(),
    chain: {
      usdcBalanceOf,
      submitAuthorization: submitTransferWithAuthorization,
      txStatus,
      authorizationUsed,
      treasuryAddress,
      polBalance: treasuryPolBalance,
      testTokenBalance: treasuryTestTokenBalance,
      sendTestToken,
    },
    bridge: () => config.transakTestnetBridge(),
    limits: () => config.mxWithdrawals(),
    authorizationTtlSeconds: 15 * 60,
    // Time to sign up, verify identity and load the card in Transak.
    createdTtlMs: 60 * 60 * 1000,
    // Only with the testnet bridge: Transak staging does not detect the TRNSK (PM: 30 seconds).
    testnetAssumePaidMs: 30 * 1000,
    now: Date.now,
  };
}
