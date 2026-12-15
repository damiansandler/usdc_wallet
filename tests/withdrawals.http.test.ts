/** Rutas de Send → Cash → Colombia: sesión de Privy y proveedor falsos. */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecipientKeyValidation } from '@/server/offramp/types';
import { insertWithdrawal } from '@/server/withdrawals/store';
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
vi.mock('@/server/withdrawals/receipt', async (orig) => {
  const actual = await orig<typeof import('@/server/withdrawals/receipt')>();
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
  it('devuelve el titular pero nunca su número de documento (dato personal de un tercero)', async () => {
    validation.result = { valid: true, holderName: 'Juan Pérez', holderIdNumber: '1020304050' };
    const res = await validateKey(post({ keyValue: '3001234567' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ valid: true, holderName: 'Juan Pérez' });
    expect(JSON.stringify(body)).not.toContain('1020304050');
  });

  it('una llave inexistente devuelve valid: false con el motivo', async () => {
    validation.result = { valid: false, reason: 'Key not found' };
    const res = await validateKey(post({ keyValue: '3009999999' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ valid: false, reason: 'Key not found' });
  });
});

describe('POST /api/withdrawals', () => {
  it('requires an idempotency key: without it, a retry could send the money twice', async () => {
    const res = await start(post({ amountUsdc: '10', keyValue: '3001234567' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'invalid_request' });
  });
});

// Spec 007: la cuenta demo la comparten todos los visitantes; la llave y el titular que cargó uno no los ve el siguiente.
describe('cuenta demo: la llave y el titular no vuelven en ninguna respuesta', () => {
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

  it('ni en la lista, ni en el detalle, ni en el comprobante', async () => {
    const views = await everything('demo@example.com');
    expect(views).toHaveLength(2);
    for (const v of views) expect(v).toMatchObject({ status: 'completed', amountUsdc: '5.00', keyValue: null, holderName: null });
    expect(buildReceipt).toHaveBeenLastCalledWith(expect.anything(), { hideCounterparty: true });
  });

  it('una cuenta común los sigue viendo', async () => {
    const views = await everything('carlos@example.com');
    expect(views).toHaveLength(2);
    for (const v of views) expect(v).toMatchObject({ keyValue: '@mama-medellin', holderName: 'Rosa Pérez' });
    expect(buildReceipt).toHaveBeenLastCalledWith(expect.anything(), { hideCounterparty: false });
  });
});
