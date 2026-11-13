import 'server-only';
import { HttpCoinflowApi } from '@/server/onramp/coinflow/api';
import { sendUsdc, treasuryAddress, txStatus, usdcTransferTo } from '@/server/treasury';
import type { PurchaseDeps } from './flow';

let coinflow: HttpCoinflowApi | null = null;

/** Dependencias reales del flujo de compra. */
export function purchaseDeps(): PurchaseDeps {
  coinflow ??= new HttpCoinflowApi();
  return {
    coinflow,
    chain: { treasuryAddress, usdcTransferTo, sendUsdc, txStatus },
    now: Date.now,
  };
}
