/** C14: /admin muestra los límites de envío vigentes (solo lectura). */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return { ...actual, requireAdmin: async () => ({ id: 'did:privy:admin', email: 'admin@example.com', walletAddress: null, isAdmin: true }) };
});
vi.mock('@/server/treasury', () => ({
  treasuryAddress: () => '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5',
  treasuryBalances: async () => ({ address: '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5', usdc: 0n, pol: 0n }),
}));
vi.mock('@/server/reconcile', () => ({ reconcilePending: async () => undefined }));
vi.mock('@/server/transfers/deps', () => ({ transferDeps: () => ({}) }));
vi.mock('@/server/transfers/flow', () => ({ reconcileTransfers: async () => undefined }));

const { GET } = await import('@/app/api/admin/route');
const saved = { ...process.env };

afterEach(() => {
  process.env.TRANSFER_MIN_USDC = saved.TRANSFER_MIN_USDC;
  process.env.TRANSFER_MAX_USDC_PER_DAY = saved.TRANSFER_MAX_USDC_PER_DAY;
  if (saved.TRANSFER_MIN_USDC === undefined) delete process.env.TRANSFER_MIN_USDC;
  if (saved.TRANSFER_MAX_USDC_PER_DAY === undefined) delete process.env.TRANSFER_MAX_USDC_PER_DAY;
});

describe('/api/admin · límites de envío', () => {
  it('muestra los valores de las variables de entorno', async () => {
    process.env.TRANSFER_MIN_USDC = '2';
    process.env.TRANSFER_MAX_USDC_PER_DAY = '750';
    const body = await (await GET(new Request('http://localhost/api/admin'))).json();
    expect(body.transfers).toEqual({ minUsdc: '2', maxPerDayUsdc: '750' });
  });

  it('una variable inválida no rompe la vista de tesorería', async () => {
    process.env.TRANSFER_MIN_USDC = 'abc';
    const res = await GET(new Request('http://localhost/api/admin'));
    expect(res.status).toBe(200);
    expect((await res.json()).transfers.error).toMatch(/TRANSFER_MIN_USDC/);
  });
});
