/** Rutas de Withdraw → México: sesión de Privy, Transak y red falsos; base de tests real. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex, type Address, type Hash, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { MxDeps } from '@/server/mx-withdrawals/flow';
import type { MxOrder, WidgetRequest } from '@/server/mx-withdrawals/types';
import { typedDataFor, type TransferAuthorization } from '@/server/withdrawals/deposit';

const keys = vi.hoisted(() => ({ user: '' as `0x${string}` }));
const session = vi.hoisted(() => ({
  user: { id: '', email: 'juan.perez@example.com' as string | null, walletAddress: null as Address | null, isAdmin: false },
}));
vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return { ...actual, requireUser: async () => session.user, requireAdmin: async () => ({ ...session.user, isAdmin: true }) };
});

const TREASURY: Address = '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5';
const DEPOSIT: Address = '0x1111111111111111111111111111111111111111';
const orders = new Map<string, MxOrder>();
const widgetRequests: WidgetRequest[] = [];
const txs = new Map<string, 'confirmed' | 'pending' | 'reverted' | 'not_found'>();
const deps: MxDeps = {
  provider: {
    quote: async (amountUnits) => ({ amountUnits, rateMxn: '18.54', feeCents: 8365n, receiveCents: 28715n }),
    createWidgetUrl: async (req) => (widgetRequests.push(req), `https://global-stg.transak.com/?sessionId=${randomUUID()}`),
    getOrder: async (id) => orders.get(id)!,
  },
  chain: {
    usdcBalanceOf: async () => 100_000_000n,
    submitAuthorization: async (auth: TransferAuthorization, signature: Hex, onSigned: (h: Hash) => void | Promise<void>) => {
      const hash = keccak256(toHex(`${auth.nonce}${signature}`));
      await onSigned(hash);
      txs.set(hash, 'pending');
      return { state: 'broadcast' as const, hash };
    },
    txStatus: async (h) => txs.get(h) ?? 'not_found',
    authorizationUsed: async () => false,
    treasuryAddress: () => TREASURY,
    polBalance: async () => 10n ** 18n,
    testTokenBalance: async () => 10n ** 21n,
    sendTestToken: async (_to, _amount, onSigned) => {
      const hash = keccak256(toHex(randomUUID()));
      await onSigned(hash);
      txs.set(hash, 'pending');
      return { state: 'broadcast' as const, hash };
    },
  },
  bridge: () => true,
  limits: () => ({ min: 10_000_000n, maxPerDay: 200_000_000n }),
  authorizationTtlSeconds: 900,
  createdTtlMs: 3_600_000,
  now: Date.now,
};
vi.mock('@/server/mx-withdrawals/deps', () => ({ mxWithdrawalDeps: () => deps }));
// Movimientos: el faucet no se reconcilia contra la red en este test; clave de tesorería descartable.
vi.mock('@/server/reconcile', () => ({ reconcilePending: async () => undefined }));
process.env.TREASURY_PRIVATE_KEY ||= generatePrivateKey();

const { GET: limits } = await import('@/app/api/mx-withdrawals/limits/route');
const { GET: quote } = await import('@/app/api/mx-withdrawals/quote/route');
const { POST: create } = await import('@/app/api/mx-withdrawals/route');
const { GET: getOne } = await import('@/app/api/mx-withdrawals/[id]/route');
const { POST: attach } = await import('@/app/api/mx-withdrawals/[id]/order/route');
const { POST: submit } = await import('@/app/api/mx-withdrawals/[id]/submit/route');
const { POST: cancel } = await import('@/app/api/mx-withdrawals/[id]/cancel/route');
const { GET: activity } = await import('@/app/api/activity/route');
const { GET: receipt } = await import('@/app/api/mx-withdrawals/[id]/receipt/route');

const DETAILS = { firstName: 'Juan', lastName: 'Pérez', mobile: '3312345678', dob: '1990-05-17', addressLine1: 'Av. Chapultepec 123', city: 'Guadalajara', state: 'Jalisco', postCode: '44160' };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = (qs = '') => new Request(`http://localhost/api${qs}`);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const sign = (auth: TransferAuthorization) =>
  privateKeyToAccount(keys.user).signTypedData({
    ...typedDataFor(auth),
    message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
  });

beforeEach(() => {
  keys.user = generatePrivateKey();
  session.user = { id: `did:privy:${randomUUID()}`, email: 'juan.perez@example.com', walletAddress: privateKeyToAccount(keys.user).address, isAdmin: false };
  widgetRequests.length = 0;
});

describe('AC14: admins cannot withdraw', () => {
  it('every route answers 403 for the admin', async () => {
    session.user.isAdmin = true;
    const id = randomUUID();
    const responses = await Promise.all([
      limits(get()),
      quote(get('?amountUsdc=20')),
      create(post({ amountUsdc: '20', idempotencyKey: 'k', details: DETAILS })),
      getOne(get(), ctx(id)),
      attach(post({ orderId: 'x' }), ctx(id)),
      submit(post({ signature: '0x00' }), ctx(id)),
      cancel(post({ reason: 'closed' }), ctx(id)),
    ]);
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403, 403]);
  });
});

describe('happy path over HTTP', () => {
  it('limits → quote → create → order → submit → status, without wallets or personal data in responses', async () => {
    const l = await (await limits(get())).json();
    expect(l).toMatchObject({ minUsdc: '10.00', maxPerDayUsdc: '200.00', remainingUsdc: '200.00', needsDetails: true, active: null });

    const q = await quote(get('?amountUsdc=20'));
    expect(q.status).toBe(200);
    expect((await q.json()).quote).toEqual({ amountUsdc: '20.00', rateMxn: '18.54', feeMxn: '83.65', receiveMxn: '287.15' });

    const c = await create(post({ amountUsdc: '20', idempotencyKey: randomUUID(), details: DETAILS }, { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }));
    expect(c.status).toBe(201);
    const { withdrawal, widgetUrl } = await c.json();
    expect(widgetUrl).toMatch(/^https:\/\/global-stg\.transak\.com\//);
    expect(widgetRequests[0].userIp).toBe('198.51.100.7');

    const order: MxOrder = { id: `TK-${randomUUID()}`, status: 'awaiting_payment', isSell: true, reference: withdrawal.id, cryptoUnits: 20_000_000n, crypto: 'USDC', network: 'polygon', fiat: 'MXN', depositAddress: DEPOSIT, receiveCents: 28715n, feeCents: 8365n, rateMxn: '18.54', cardLast4: null };
    orders.set(order.id, order);
    const a = await attach(post({ orderId: order.id }), ctx(withdrawal.id));
    expect(a.status).toBe(200);
    const { typedData, withdrawal: w2 } = await a.json();
    expect(w2).toMatchObject({ status: 'awaiting_signature', transakOrderId: order.id, quote: { receiveMxn: '287.15' } });
    expect(typedData.message.to).toBe(TREASURY);

    const s = await submit(post({ signature: await sign(typedData.message) }), ctx(withdrawal.id));
    expect(s.status).toBe(200);
    const sent = (await s.json()).withdrawal;
    expect(sent.status).toBe('sending');
    expect(sent.depositTxHash).toMatch(/^0x/);

    const g = await (await getOne(get(), ctx(withdrawal.id))).json();
    const text = JSON.stringify([l, withdrawal, w2, sent, g]);
    for (const v of [session.user.walletAddress!, DEPOSIT, TREASURY, 'Juan', '3312345678', 'Chapultepec']) expect(text).not.toContain(v);

    // AC: aparece en movimientos como retiro a México
    const act = await (await activity(get('?limit=10'))).json();
    const item = act.items.find((i: { id: string }) => i.id === `mx_${withdrawal.id}`);
    expect(item).toMatchObject({ type: 'transfer', amountUsdc: '20.00', status: 'processing', description: 'Withdrawal · Mexico' });

    // AC9: comprobante PDF solo cuando está completado
    expect((await receipt(get(), ctx(withdrawal.id))).status).toBe(409);
    for (const [h, st] of txs) if (st === 'pending') txs.set(h, 'confirmed');
    await getOne(get(), ctx(withdrawal.id)); // manda el TRNSK
    for (const [h, st] of txs) if (st === 'pending') txs.set(h, 'confirmed');
    Object.assign(order, { status: 'completed', cardLast4: '1519' });
    const done = (await (await getOne(get(), ctx(withdrawal.id))).json()).withdrawal;
    expect(done).toMatchObject({ status: 'completed', cardLast4: '1519', final: { receiveMxn: '287.15' }, testnetAssumed: false });
    const pdf = await receipt(get(), ctx(withdrawal.id));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
  });
});

describe('validation', () => {
  it('body and amount errors carry a code', async () => {
    expect((await create(post({ amountUsdc: '20' }))).status).toBe(400);
    const r = await quote(get('?amountUsdc=5'));
    expect(r.status).toBe(400);
    expect((await r.json()).code).toBe('below_minimum');
    const d = await create(post({ amountUsdc: '20', idempotencyKey: randomUUID(), details: { ...DETAILS, postCode: '1' } }));
    expect(d.status).toBe(400);
    expect(await d.json()).toMatchObject({ code: 'invalid_details', fields: { postCode: expect.any(String) } });
    expect((await attach(post({}), ctx(randomUUID()))).status).toBe(400);
    expect((await submit(post({ signature: 'nope' }), ctx(randomUUID()))).status).toBe(400);
  });

  it("another user's withdrawal or a bad id is 404", async () => {
    const c = await (await create(post({ amountUsdc: '20', idempotencyKey: randomUUID(), details: DETAILS }))).json();
    session.user = { ...session.user, id: `did:privy:${randomUUID()}` };
    expect((await getOne(get(), ctx(c.withdrawal.id))).status).toBe(404);
    expect((await getOne(get(), ctx('not-a-uuid'))).status).toBe(404);
  });

  it('cancel: closed Transak → cancelled with the reason', async () => {
    const c = await (await create(post({ amountUsdc: '20', idempotencyKey: randomUUID(), details: DETAILS }))).json();
    const r = await cancel(post({ reason: 'closed' }), ctx(c.withdrawal.id));
    expect((await r.json()).withdrawal).toMatchObject({ status: 'cancelled', cancelReason: 'closed' });
    expect((await cancel(post({ reason: 'whatever' }), ctx(c.withdrawal.id))).status).toBe(400);
  });
});
