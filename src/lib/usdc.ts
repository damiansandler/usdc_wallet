import { createPublicClient, erc20Abi, formatUnits, type Address } from 'viem';
import { polygonAmoy } from 'viem/chains';
import { amoyTransport } from './rpc';

// USDC de Circle en Polygon Amoy (testnet). Fuente: developers.circle.com
export const USDC_AMOY: Address = '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582';
export const USDC_DECIMALS = 6;

const client = createPublicClient({
  chain: polygonAmoy,
  transport: amoyTransport(),
  pollingInterval: 1_500,
});

export async function getUsdcBalance(owner: Address): Promise<string> {
  const raw = await client.readContract({
    address: USDC_AMOY,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [owner],
  });
  return formatUnits(raw, USDC_DECIMALS);
}

/** Espera a que una transacción se confirme en Amoy. */
export async function waitForTx(hash: `0x${string}`, timeoutMs = 120_000) {
  return client.waitForTransactionReceipt({ hash, timeout: timeoutMs });
}
