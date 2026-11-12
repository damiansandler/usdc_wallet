/**
 * Prueba EN VIVO contra Polygon Amoy (gasta gas de la tesorería). Solo corre con LIVE=1:
 *   LIVE=1 npx vitest run tests/live
 * Fondea una wallet descartable con 0.01 USDC, firma una autorización EIP-3009 desde ella
 * y la tesorería la envía. Los USDC vuelven a la tesorería.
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
    // Carga .env.local sin imprimir valores.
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

    // Reusar la misma autorización tiene que fallar (nonce consumido).
    const replay = await submitTransferWithAuthorization(auth, signature, () => undefined);
    expect(replay.state).toBe('rejected');
  });
});
