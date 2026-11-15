/**
 * Prueba EN VIVO contra Transak staging (no mueve plata). Solo corre con LIVE=1:
 *   LIVE=1 npx vitest run tests/live/transak.live.test.ts
 * Necesita TRANSAK_API_KEY y TRANSAK_API_SECRET de staging en .env.local.
 * Verifica que el adaptador real cotiza, crea el link del widget de venta y lee órdenes.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const live = process.env.LIVE === '1';

describe.skipIf(!live)('Transak staging (live)', () => {
  it('quotes, creates a sell widget URL and reports unknown orders as not found', { timeout: 60_000 }, async () => {
    // Carga .env.local sin imprimir valores.
    for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
    process.env.TRANSAK_ENV = 'staging';
    const { transakProvider } = await import('@/server/offramp/transak/api');
    const { MxProviderError } = await import('@/server/mx-withdrawals/types');
    const p = transakProvider();

    const q = await p.quote(20_000_000n);
    expect(q.amountUnits).toBe(20_000_000n);
    expect(q.receiveCents).toBeGreaterThan(0n);
    expect(Number(q.rateMxn)).toBeGreaterThan(5);

    const url = await p.createWidgetUrl({
      withdrawalId: '00000000-0000-4000-8000-000000000001',
      userId: 'did:privy:live-test',
      email: 'live-test@example.com',
      amountUnits: 20_000_000n,
      details: null,
      userIp: '203.0.113.10',
    });
    expect(url).toMatch(/^https:\/\/global-stg\.transak\.com\//);

    await expect(p.getOrder('00000000-0000-0000-0000-000000000000')).rejects.toBeInstanceOf(MxProviderError);
  });
});
