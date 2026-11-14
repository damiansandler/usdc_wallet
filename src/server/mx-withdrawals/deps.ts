import 'server-only';
import { config } from '@/server/config';
import { transakProvider } from '@/server/offramp/transak/api';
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

/** Dependencias reales del retiro a México (Transak + Polygon Amoy). */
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
    // Tiempo para registrarse, verificar identidad y cargar la tarjeta en Transak.
    createdTtlMs: 60 * 60 * 1000,
    // Solo con el puente de testnet: Transak staging no detecta el TRNSK (PM: 30 segundos).
    testnetAssumePaidMs: 30 * 1000,
    now: Date.now,
  };
}
