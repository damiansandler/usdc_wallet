import 'server-only';
import { parseEther } from 'viem';
import { config } from '@/server/config';
import { authorizationUsed, sendUsdc, submitTransferWithAuthorization, treasuryAddress, treasuryBalances, txStatus, usdcBalanceOf } from '@/server/treasury';
import { immersveProvider } from '@/server/providers/immersve/provider';
import type { CardDeps } from './session';

// Minimum treasury gas to accept a test payment or a refund (each one is a transaction).
const MIN_TREASURY_POL = parseEther('0.005');

/** Real dependencies of the virtual card. */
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
