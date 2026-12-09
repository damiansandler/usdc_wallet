/** Rutas de Send → Cash → Colombia: sesión de Privy y proveedor falsos. */
import { describe, expect, it, vi } from 'vitest';
import type { RecipientKeyValidation } from '@/server/offramp/types';

vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return {
    ...actual,
    requireUser: async () => ({
      id: 'did:privy:carlos',
      email: 'carlos@example.com',
      walletAddress: '0x1111111111111111111111111111111111111111',
      isAdmin: false,
    }),
  };
});

const validation = vi.hoisted(() => ({
  result: { valid: true, holderName: 'Juan Pérez', holderIdNumber: '1020304050' } as RecipientKeyValidation,
}));
vi.mock('@/server/offramp', async (orig) => {
  const actual = await orig<typeof import('@/server/offramp')>();
  return { ...actual, getOffRampProvider: async () => ({ validateRecipientKey: async () => validation.result }) };
});

const { POST: validateKey } = await import('@/app/api/withdrawals/validate-key/route');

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
