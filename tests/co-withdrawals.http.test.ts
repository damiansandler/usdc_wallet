/** Send → Cash → Colombia routes: fake Privy session and provider. */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecipientKeyValidation } from '@/server/offramp/types';
import { insertWithdrawal } from '@/server/co-withdrawals/store';
import { RULES } from '@/server/rate-limit';
import { breBWithdrawal } from './helpers';

const session = vi.hoisted(() => ({
  user: { id: 'did:privy:carlos', email: 'carlos@example.com', walletAddress: '0x1111111111111111111111111111111111111111', isAdmin: false },
}));

vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return { ...actual, requireUser: async () => session.user };
});

const validation = vi.hoisted(() => ({
  result: { valid: true, holderName: 'Juan Pérez', holderIdNumber: '1020304050' } as RecipientKeyValidation,
}));
vi.mock('@/server/offramp', async (orig) => {
  const actual = await orig<typeof import('@/server/offramp')>();
  return { ...actual, getOffRampProvider: async () => ({ validateRecipientKey: async () => validation.result }) };
});

const buildReceipt = vi.hoisted(() => vi.fn());
vi.mock('@/server/co-withdrawals/receipt', async (orig) => {
  const actual = await orig<typeof import('@/server/co-withdrawals/receipt')>();
  buildReceipt.mockImplementation(actual.buildReceiptPdf);
  return { ...actual, buildReceiptPdf: buildReceipt };
});

const { POST: validateKey } = await import('@/app/api/withdrawals/validate-key/route');
const { GET: list, POST: start } = await import('@/app/api/withdrawals/route');
const { GET: getOne } = await import('@/app/api/withdrawals/[id]/route');
const { GET: receipt } = await import('@/app/api/withdrawals/[id]/receipt/route');

const post = (body: unknown) =>
  new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('POST /api/withdrawals/validate-key', () => {
  it('returns the holder but never their ID number (personal data of a third party)', async () => {
    validation.result = { valid: true, holderName: 'Juan Pérez', holderIdNumber: '1020304050' };
    const res = await validateKey(post({ keyValue: '3001234567' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ valid: true, holderName: 'Juan Pérez' });
    expect(JSON.stringify(body)).not.toContain('1020304050');
  });

  it('a nonexistent key returns valid: false with the reason', async () => {
    validation.result = { valid: false, reason: 'Key not found' };
    const res = await validateKey(post({ keyValue: '3009999999' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ valid: false, reason: 'Key not found' });
  });

  it('is limited, because it returns the name of a third party; starting a cash-out counts too', async () => {
    const before = session.user;
    session.user = { ...before, id: `did:privy:${randomUUID()}` };
    validation.result = { valid: true, holderName: 'Juan Pérez' } as RecipientKeyValidation;
    for (let i = 0; i < RULES.lookup.max; i++) expect((await validateKey(post({ keyValue: `300${i}` }))).status).toBe(200);
    const blocked = await validateKey(post({ keyValue: '3001234567' }));
    expect(blocked.status).toBe(429);
    expect(JSON.stringify(await blocked.json())).not.toContain('Juan');
    expect((await start(post({ amountUsdc: '10', keyValue: '3001234567', idempotencyKey: randomUUID() }))).status).toBe(429);
    session.user = before;
  });
});

describe('POST /api/withdrawals', () => {
  it('requires an idempotency key: without it, a retry could send the money twice', async () => {
    const res = await start(post({ amountUsdc: '10', keyValue: '3001234567' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'invalid_request' });
  });
});

// Spec 007: all visitors share the demo account; the key and holder one visitor entered are not seen by the next.
describe('demo account: the key and holder never come back in any response', () => {
  afterEach(() => vi.unstubAllEnvs());

  async function everything(email: string) {
    vi.stubEnv('NEXT_PUBLIC_DEMO_EMAIL', 'demo@example.com');
    session.user = { ...session.user, id: `did:privy:${randomUUID()}`, email };
    const w = breBWithdrawal(session.user.id);
    await insertWithdrawal(w);
    const get = () => new Request('http://localhost/api');
    const ctx = { params: Promise.resolve({ id: w.id }) };
    const { withdrawals } = await (await list(get())).json();
    const { withdrawal } = await (await getOne(get(), ctx)).json();
    expect((await receipt(get(), ctx)).status).toBe(200);
    return [...withdrawals, withdrawal];
  }

  it('not in the list, not in the detail, not in the receipt', async () => {
    const views = await everything('demo@example.com');
    expect(views).toHaveLength(2);
    for (const v of views) expect(v).toMatchObject({ status: 'completed', amountUsdc: '5.00', keyValue: null, holderName: null });
    expect(buildReceipt).toHaveBeenLastCalledWith(expect.anything(), { hideCounterparty: true });
  });

  it('a regular account still sees them', async () => {
    const views = await everything('carlos@example.com');
    expect(views).toHaveLength(2);
    for (const v of views) expect(v).toMatchObject({ keyValue: '@mama-medellin', holderName: 'Rosa Pérez' });
    expect(buildReceipt).toHaveBeenLastCalledWith(expect.anything(), { hideCounterparty: false });
  });
});
