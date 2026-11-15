import 'server-only';
import { parseEther } from 'viem';
import { config } from '@/server/config';
import { authorizationUsed, sendUsdc, submitTransferWithAuthorization, treasuryAddress, treasuryBalances, txStatus, usdcBalanceOf } from '@/server/treasury';
import { immersveProvider } from './immersve/provider';
import type { CardDeps } from './session';

// Gas mínimo de la tesorería para aceptar un pago de prueba o una devolución (cada uno es una transacción).
const MIN_TREASURY_POL = parseEther('0.005');

/** Dependencias reales de la tarjeta virtual. */
export function cardDeps(): CardDeps {
  return {
    provider: immersveProvider,
    chain: {
      usdcBalanceOf,
      submitAuthorization: submitTransferWithAuthorization,
      sendUsdc,
      txStatus,
      authorizationUsed,
      treasuryAddress,
      treasuryHasGas: async () => (await treasuryBalances()).pol >= MIN_TREASURY_POL,
    },
    mirrorEnabled: () => config.cardMirrorEnabled(),
    authorizationTtlSeconds: 15 * 60,
    now: Date.now,
  };
}
