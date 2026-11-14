/** /admin muestra el TRNSK de la tesorería cuando el puente de testnet está prendido (ADR 0011). */
import { afterEach, describe, expect, it, vi } from 'vitest';

const bal = vi.hoisted(() => ({ testToken: 0n as bigint | Error }));
vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return { ...actual, requireAdmin: async () => ({ id: 'did:privy:admin', email: 'admin@example.com', walletAddress: null, isAdmin: true }) };
});
vi.mock('@/server/treasury', () => ({
  TRANSAK_TEST_TOKEN_DECIMALS: 18,
  treasuryAddress: () => '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5',
  treasuryBalances: async () => ({ address: '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5', usdc: 0n, pol: 0n }),
  treasuryTestTokenBalance: async () => {
    if (bal.testToken instanceof Error) throw bal.testToken;
    return bal.testToken;
  },
}));
vi.mock('@/server/reconcile', () => ({ reconcilePending: async () => undefined }));
vi.mock('@/server/transfers/deps', () => ({ transferDeps: () => ({}) }));
vi.mock('@/server/transfers/flow', () => ({ reconcileTransfers: async () => undefined }));

const { GET } = await import('@/app/api/admin/route');
const saved = { bridge: process.env.TRANSAK_TESTNET_BRIDGE, env: process.env.TRANSAK_ENV, min: process.env.WITHDRAW_MIN_USDC };
afterEach(() => {
  for (const [k, v] of [['TRANSAK_TESTNET_BRIDGE', saved.bridge], ['TRANSAK_ENV', saved.env], ['WITHDRAW_MIN_USDC', saved.min]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
const get = async () => (await GET(new Request('http://localhost/api/admin'))).json();

describe('/api/admin · TRNSK (testnet bridge)', () => {
  it('shows the balance and how many minimum withdrawals it covers', async () => {
    process.env.TRANSAK_TESTNET_BRIDGE = 'true';
    delete process.env.TRANSAK_ENV;
    delete process.env.WITHDRAW_MIN_USDC; // mínimo 20
    bal.testToken = 98_010_000_000_000_000_000n; // 98.01 TRNSK
    expect((await get()).testToken).toEqual({ balance: '98.01', minWithdrawalUsdc: '20', withdrawalsLeft: 4, low: false });
    bal.testToken = 8_010_000_000_000_000_000n;
    expect((await get()).testToken).toEqual({ balance: '8.01', minWithdrawalUsdc: '20', withdrawalsLeft: 0, low: true });
  });

  it('is absent without the bridge, and an RPC error does not break the page', async () => {
    delete process.env.TRANSAK_TESTNET_BRIDGE;
    expect((await get()).testToken).toBeNull();
    process.env.TRANSAK_TESTNET_BRIDGE = 'true';
    bal.testToken = new Error('RPC down');
    const r = await GET(new Request('http://localhost/api/admin'));
    expect(r.status).toBe(200);
    expect((await r.json()).testToken).toEqual({ error: 'Could not read the TRNSK balance' });
  });
});
