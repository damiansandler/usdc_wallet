/** Rutas de la tarjeta (specs/004-virtual-card-immersve): sesión de Privy, Immersve y red falsos; base de tests real. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { CardDeps } from '@/server/cards/session';
import { fakeChain, fakeProvider, TREASURY } from './cards.fakes';

vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', 'd'.repeat(64));

const session = vi.hoisted(() => ({
  key: '' as `0x${string}`,
  user: { id: '', email: 'juan@example.com' as string | null, walletAddress: null as Address | null, isAdmin: false },
}));
vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return { ...actual, requireUser: async () => session.user };
});

const holder = vi.hoisted(() => ({ deps: null as unknown as CardDeps, state: null as unknown as ReturnType<typeof fakeProvider>['state'], chain: null as unknown as ReturnType<typeof fakeChain>['chain'] }));
vi.mock('@/server/cards/deps', () => ({ cardDeps: () => holder.deps }));

const card = await import('@/app/api/card/route');
const login = await import('@/app/api/card/login/route');
const loginComplete = await import('@/app/api/card/login/complete/route');
const create = await import('@/app/api/card/create/route');
const details = await import('@/app/api/card/details-token/route');
const pin = await import('@/app/api/card/pin/route');
const freeze = await import('@/app/api/card/freeze/route');
const billing = await import('@/app/api/card/billing-address/route');
const payments = await import('@/app/api/card/payments/route');
const onePayment = await import('@/app/api/card/payments/[id]/route');
const submit = await import('@/app/api/card/payments/[id]/submit/route');
const refund = await import('@/app/api/card/payments/[id]/refund/route');

const req = (method: string, body?: unknown) =>
  new Request('http://localhost/api', { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  const clock = { now: Date.now };
  const p = fakeProvider(clock);
  const c = fakeChain();
  holder.state = p.state;
  holder.chain = c.chain;
  holder.deps = { provider: p.provider, chain: c.deps, mirrorEnabled: () => true, authorizationTtlSeconds: 900, now: clock.now };
  session.key = generatePrivateKey();
  const address = privateKeyToAccount(session.key).address;
  session.user = { id: `did:privy:${randomUUID()}`, email: 'juan@example.com', walletAddress: address, isAdmin: false };
  c.chain.set(address, 42_500_000n);
  c.chain.set(TREASURY, 1_000_000_000n);
});

async function activeCard() {
  const started = (await (await login.POST(req('POST'))).json()) as { requestId: string; message: string };
  const signature = await privateKeyToAccount(session.key).signMessage({ message: started.message });
  const done = await loginComplete.POST(req('POST', { ...started, signature }));
  expect(done.status).toBe(200);
  holder.state.kyc = 'approved';
  const created = await create.POST(req('POST', { phone: '+64211234567', nickname: 'Online' }));
  expect(created.status).toBe(200);
  return (await created.json()) as { state: { stage: string } };
}

describe('access (criterion 1)', () => {
  it('rejects the admin (treasury) on every card route', async () => {
    session.user = { ...session.user, isAdmin: true };
    const id = randomUUID();
    const responses = await Promise.all([
      card.GET(req('GET')),
      card.PATCH(req('PATCH', { nickname: 'x' })),
      login.POST(req('POST')),
      loginComplete.POST(req('POST', { requestId: 'r', message: 'm', signature: '0x00' })),
      create.POST(req('POST', { phone: '+64211234567' })),
      details.POST(req('POST')),
      pin.POST(req('POST', { pin: '2580' })),
      freeze.POST(req('POST', { frozen: true })),
      billing.GET(req('GET')),
      payments.GET(req('GET')),
      payments.POST(req('POST', { merchant: 'X', amountUsdc: '1', idempotencyKey: 'k' })),
      onePayment.GET(req('GET'), ctx(id)),
      submit.POST(req('POST', { signature: '0x00' }), ctx(id)),
      refund.POST(req('POST'), ctx(id)),
    ]);
    expect(responses.map((r) => r.status)).toEqual(Array(14).fill(403));
  });

  it('a user whose Privy wallet is not ready gets 409', async () => {
    session.user = { ...session.user, walletAddress: null };
    expect((await card.GET(req('GET'))).status).toBe(409);
  });
});

describe('getting the card (criteria 2, 3, 17)', () => {
  it('goes from not started to an active card with its nickname', async () => {
    expect((await (await card.GET(req('GET'))).json()).state.stage).toBe('not_started');
    const { state } = await activeCard();
    expect(state).toMatchObject({ stage: 'active', card: { last4: '3768', nickname: 'Online' }, availableUsdc: '42.5', mirror: 'synced' });
    const edited = await card.PATCH(req('PATCH', { nickname: 'Groceries' }));
    expect((await edited.json()).state.card.nickname).toBe('Groceries');
  });

  it('returns the KYC link while identity is required', async () => {
    const started = (await (await login.POST(req('POST'))).json()) as { requestId: string; message: string };
    const signature = await privateKeyToAccount(session.key).signMessage({ message: started.message });
    const { state } = await (await loginComplete.POST(req('POST', { ...started, signature }))).json();
    expect(state.stage).toBe('kyc_required');
    expect(state.kycUrl).toMatch(/^https:\/\//);
  });

  it('validates bodies', async () => {
    expect((await loginComplete.POST(req('POST', { requestId: 'r' }))).status).toBe(400);
    expect((await create.POST(req('POST', {}))).status).toBe(400);
    expect((await pin.POST(req('POST', {}))).status).toBe(400);
    expect((await freeze.POST(req('POST', { frozen: 'yes' }))).status).toBe(400);
    expect((await card.PATCH(req('PATCH', {}))).status).toBe(400);
    const r = await loginComplete.POST(req('POST', { requestId: 'r', message: 'hello', signature: '0x1234' }));
    expect(r.status).toBe(400);
    expect((await r.json()).code).toBe('invalid_signature');
  });
});

describe('card management routes (criteria 7, 8, 9)', () => {
  it('details link is not cacheable; PIN rules come back with a reason; freeze toggles', async () => {
    await activeCard();
    const d = await details.POST(req('POST'));
    expect(d.headers.get('cache-control')).toBe('no-store');
    expect((await d.json()).url).toMatch(/^https:\/\/test-sec\.immersve\.com\//);
    const badPin = await pin.POST(req('POST', { pin: '1111' }));
    expect(badPin.status).toBe(400);
    expect(await badPin.json()).toMatchObject({ code: 'invalid_pin', error: expect.any(String) });
    expect((await (await pin.POST(req('POST', { pin: '2580' }))).json()).state.card.pinSet).toBe(true);
    expect((await (await freeze.POST(req('POST', { frozen: true }))).json()).state.card.frozen).toBe(true);
    expect((await (await billing.GET(req('GET'))).json()).address).toContain('Auckland');
  });

  it('without a card, card actions answer 409 no_card', async () => {
    const started = (await (await login.POST(req('POST'))).json()) as { requestId: string; message: string };
    const signature = await privateKeyToAccount(session.key).signMessage({ message: started.message });
    await loginComplete.POST(req('POST', { ...started, signature }));
    const r = await pin.POST(req('POST', { pin: '2580' }));
    expect(r.status).toBe(409);
    expect((await r.json()).code).toBe('no_card');
  });

  it('Immersve down answers 503 card_unavailable (criterion 14)', async () => {
    await activeCard();
    holder.state.down = true;
    const nick = await card.PATCH(req('PATCH', { nickname: 'Changed' }));
    expect(nick.status).toBe(503);
    holder.state.down = false;
    expect((await (await card.GET(req('GET'))).json()).state.card.nickname).toBe('Online');
    holder.state.down = true;
    const r = await card.GET(req('GET'));
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ code: 'card_unavailable', error: expect.stringContaining('Nothing was charged or moved') });
  });
});

describe('test payments (criteria 10, 12, 13)', () => {
  it('start → sign → submit → refund, with public views that hide the wallet and the authorization', async () => {
    await activeCard();
    const started = await payments.POST(req('POST', { merchant: 'Test Store', amountUsdc: '2.00', idempotencyKey: 'k1', to: '0x0000000000000000000000000000000000000001' }));
    expect(started.status).toBe(201);
    const { payment, typedData } = await started.json();
    expect(payment).toEqual({ id: expect.any(String), merchant: 'Test Store', amountUsdc: '2', status: 'created', declineReason: null, refundStatus: null, txHash: null, refundTxHash: null, createdAt: expect.any(Number) });
    // El destino lo decide el servidor: la tesorería, aunque el cliente mande otro.
    expect(typedData.message.to).toBe(TREASURY);

    const m = typedData.message;
    const signature = await privateKeyToAccount(session.key).signTypedData({ ...typedData, message: { ...m, value: BigInt(m.value), validAfter: BigInt(m.validAfter), validBefore: BigInt(m.validBefore) } });
    const sent = await submit.POST(req('POST', { signature }), ctx(payment.id));
    expect((await sent.json()).payment.status).toBe('collected');
    expect(holder.chain.balanceOf(session.user.walletAddress!)).toBe(40_500_000n);

    const list = await (await payments.GET(req('GET'))).json();
    expect(list.payments).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(session.user.walletAddress!.slice(2, 12));

    const r1 = await refund.POST(req('POST'), ctx(payment.id));
    const r2 = await refund.POST(req('POST'), ctx(payment.id));
    expect((await r1.json()).payment.refundStatus).toBe('refunded');
    expect((await r2.json()).payment.refundStatus).toBe('refunded');
    expect(holder.chain.sent).toHaveLength(1);
    expect((await (await onePayment.GET(req('GET'), ctx(payment.id))).json()).payment.refundStatus).toBe('refunded');
  });

  it('maps payment errors to HTTP codes', async () => {
    await activeCard();
    expect((await payments.POST(req('POST', { merchant: 'X', amountUsdc: '50', idempotencyKey: 'big' }))).status).toBe(422);
    expect((await payments.POST(req('POST', { merchant: 'X', amountUsdc: '0', idempotencyKey: 'zero' }))).status).toBe(400);
    expect((await payments.POST(req('POST', { merchant: 'X' }))).status).toBe(400);
    expect((await submit.POST(req('POST', { signature: 'nope' }), ctx(randomUUID()))).status).toBe(400);
    expect((await submit.POST(req('POST', { signature: '0x1234' }), ctx(randomUUID()))).status).toBe(404);
    expect((await refund.POST(req('POST'), ctx('not-a-uuid'))).status).toBe(404);
    expect((await refund.POST(req('POST'), ctx('-'.repeat(36)))).status).toBe(404);
    holder.deps.mirrorEnabled = () => false;
    expect((await payments.POST(req('POST', { merchant: 'X', amountUsdc: '1', idempotencyKey: 'off' }))).status).toBe(404);
  });
});
