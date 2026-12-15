import 'server-only';
import { HttpCoinflowApi } from '@/server/providers/coinflow/api';
import { sendUsdc, treasuryAddress, txStatus, usdcTransferTo } from '@/server/treasury';
import type { PurchaseDeps } from './flow';

let coinflow: HttpCoinflowApi | null = null;

/** Real dependencies of the purchase flow. */
export function purchaseDeps(): PurchaseDeps {
  coinflow ??= new HttpCoinflowApi();
  return {
    coinflow,
    chain: { treasuryAddress, usdcTransferTo, sendUsdc, txStatus },
    now: Date.now,
  };
}
