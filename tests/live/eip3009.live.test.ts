/**
 * LIVE test against Polygon Amoy (spends treasury gas). Only runs with LIVE=1:
 *   LIVE=1 npx vitest run tests/live
 * Funds a throwaway wallet with 0.01 USDC, signs an EIP-3009 authorization from it
 * and the treasury submits it. The USDC goes back to the treasury.
 */
import { readFileSync } from 'node:fs';
import { createPublicClient } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { polygonAmoy } from 'viem/chains';
import { describe, expect, it } from 'vitest';
import { amoyTransport } from '@/lib/rpc';

const live = process.env.LIVE === '1';

describe.skipIf(!live)('EIP-3009 deposit on Amoy (live)', () => {
  it('a signed authorization moves USDC with gas paid by the treasury', { timeout: 180_000 }, async () => {
    // Loads .env.local without printing values.
    for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
    }
    const { sendUsdc, submitTransferWithAuthorization, treasuryAddress, usdcBalanceOf } = await import('@/server/treasury');
    const { newAuthorization, typedDataFor } = await import('@/server/withdrawals/deposit');
    const client = createPublicClient({ chain: polygonAmoy, transport: amoyTransport(), pollingInterval: 1500 });

    const tmpKey = generatePrivateKey();
    const tmp = privateKeyToAccount(tmpKey);

    const fund = await sendUsdc(tmp.address, 10_000n, () => undefined);
    expect(fund.state).not.toBe('rejected');
    expect((await client.waitForTransactionReceipt({ hash: fund.hash! })).status).toBe('success');
    expect(await usdcBalanceOf(tmp.address)).toBe(10_000n);

    const auth = newAuthorization({ from: tmp.address, to: treasuryAddress(), valueUnits: 10_000n, ttlSeconds: 600, nowMs: Date.now() });
    const td = typedDataFor(auth);
    const signature = await tmp.signTypedData({
      ...td,
      message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
    });

    const sent = await submitTransferWithAuthorization(auth, signature, () => undefined);
    expect(sent.state).not.toBe('rejected');
    expect((await client.waitForTransactionReceipt({ hash: sent.hash! })).status).toBe('success');
    expect(await usdcBalanceOf(tmp.address)).toBe(0n);

    // Reusing the same authorization must fail (nonce consumed).
    const replay = await submitTransferWithAuthorization(auth, signature, () => undefined);
    expect(replay.state).toBe('rejected');
  });
});
