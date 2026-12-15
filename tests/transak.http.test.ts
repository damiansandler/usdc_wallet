/**
 * Transak HTTP wrapper and real provider with a mocked `fetch` (no network): retries, token,
 * errors without Transak detail and logging without bodies.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const logged = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('@/server/logs', () => ({ logEvent: async (_c: string, e: Record<string, unknown>) => void logged.push(e) }));

const { transakProvider, isTransakUrl } = await import('@/server/providers/transak/api');
const { resetTransakToken } = await import('@/server/providers/transak/http');
const { MxProviderError } = await import('@/server/mx-withdrawals/types');

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
let calls: Call[] = [];
let routes: Record<string, (c: Call) => { status: number; body: unknown } | Error>;

const json = (status: number, body: unknown) => ({ status, body });

beforeEach(() => {
  process.env.TRANSAK_API_KEY = 'test-key';
  process.env.TRANSAK_API_SECRET = 'test-secret';
  process.env.TRANSAK_ENV = 'staging';
  resetTransakToken();
  logged.length = 0;
  calls = [];
  routes = {
    'POST /partners/api/v2/refresh-token': () => json(200, { data: { accessToken: 'tok-1', expiresAt: Math.floor(Date.now() / 1000) + 7 * 86400 } }),
  };
  vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const call: Call = { url: String(input), method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const handler = routes[`${call.method} ${url.pathname}`];
    const r = handler ? handler(call) : json(404, {});
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
});
afterEach(() => vi.unstubAllGlobals());

const DETAILS = { firstName: 'Juan', lastName: 'Pérez', mobile: '3312345678', dob: '1990-05-17', addressLine1: 'Av. Chapultepec 123', city: 'Guadalajara', state: 'Jalisco', postCode: '44160' };
const widgetReq = { withdrawalId: 'w-1', userId: 'u-1', email: 'juan@example.com', amountUnits: 20_000_000n, details: DETAILS, userIp: '203.0.113.10' };

describe('quote', () => {
  it('retries a read after a 5xx and sends the API key header', async () => {
    let n = 0;
    routes['GET /api/v1/pricing/public/quotes'] = () => (++n === 1 ? json(502, {}) : json(200, { response: { fiatAmount: 287.15, totalFee: 83.65 } }));
    const q = await transakProvider().quote(20_000_000n);
    expect(q.receiveCents).toBe(28715n);
    expect(n).toBe(2);
    expect(calls[0].headers['x-api-key']).toBe('test-key');
    expect(new URL(calls[0].url).searchParams.get('isBuyOrSell')).toBe('SELL');
    expect(new URL(calls[0].url).searchParams.get('cryptoAmount')).toBe('20');
  });

  it('a network failure becomes "unavailable"', async () => {
    routes['GET /api/v1/pricing/public/quotes'] = () => new TypeError('fetch failed');
    const e = await transakProvider().quote(20_000_000n).catch((x) => x);
    expect(e).toBeInstanceOf(MxProviderError);
    expect(e.kind).toBe('unavailable');
  });
});

describe('widget session', () => {
  it('is never retried (single use) and carries the user IP and the access token', async () => {
    let n = 0;
    routes['POST /api/v2/auth/session'] = () => (n++, json(500, {}));
    await expect(transakProvider().createWidgetUrl(widgetReq)).rejects.toBeInstanceOf(MxProviderError);
    expect(n).toBe(1);
    const session = calls.find((c) => c.url.includes('/auth/session'))!;
    expect(session.headers['x-user-ip']).toBe('203.0.113.10');
    expect(session.headers['access-token']).toBe('tok-1');
  });

  it('refreshes the token once on 401 and repeats', async () => {
    let refreshes = 0;
    routes['POST /partners/api/v2/refresh-token'] = () => json(200, { data: { accessToken: `tok-${++refreshes}`, expiresAt: Math.floor(Date.now() / 1000) + 86400 } });
    routes['POST /api/v2/auth/session'] = (c) =>
      c.headers['access-token'] === 'tok-1' ? json(401, {}) : json(200, { data: { widgetUrl: 'https://global-stg.transak.com/?apiKey=test-key&sessionId=abc' } });
    expect(await transakProvider().createWidgetUrl(widgetReq)).toMatch(/^https:\/\/global-stg\.transak\.com\//);
    expect(refreshes).toBe(2);
  });

  it('rejects a widget URL outside transak.com', async () => {
    routes['POST /api/v2/auth/session'] = () => json(200, { data: { widgetUrl: 'https://evil.example/?x=transak.com/' } });
    await expect(transakProvider().createWidgetUrl(widgetReq)).rejects.toBeInstanceOf(MxProviderError);
    expect(isTransakUrl('https://evil.com?x=transak.com/')).toBe(false);
    expect(isTransakUrl('http://global.transak.com/')).toBe(false);
    expect(isTransakUrl('https://global.transak.com/?a=1')).toBe(true);
  });

  it("doesn't pass on Transak's error text (it may repeat the user's details)", async () => {
    routes['POST /api/v2/auth/session'] = () => json(400, { error: { message: 'Invalid mobileNumber +523312345678 for Juan Pérez' } });
    const e = await transakProvider().createWidgetUrl(widgetReq).catch((x) => x);
    expect(e.kind).toBe('rejected');
    expect(e.message).not.toContain('Juan');
    expect(e.message).not.toContain('3312345678');
  });

  it('logs only call, status and response keys: no bodies, details, secrets or URLs', async () => {
    routes['POST /api/v2/auth/session'] = () => json(200, { data: { widgetUrl: 'https://global-stg.transak.com/?apiKey=test-key&sessionId=abc' } });
    await transakProvider().createWidgetUrl(widgetReq);
    const text = JSON.stringify(logged);
    for (const secret of ['Juan', '3312345678', 'Chapultepec', 'test-secret', 'tok-1', 'sessionId', 'juan@example.com']) expect(text).not.toContain(secret);
    expect(logged.map((l) => l.call)).toEqual(['refresh-token', 'widget-session']);
  });
});

describe('orders', () => {
  it('an unknown order is "not_found"; the order id is shortened in the log', async () => {
    routes['GET /partners/api/v2/order/abc123'] = () => json(400, { error: { message: 'Invalid order' } });
    const e = await transakProvider().getOrder('abc123').catch((x) => x);
    expect(e.kind).toBe('not_found');
    expect(JSON.stringify(logged)).not.toContain('abc123');
  });

  it('reads an order', async () => {
    routes['GET /partners/api/v2/order/abc123'] = () =>
      json(200, { data: { id: 'abc123', status: 'COMPLETED', isBuyOrSell: 'SELL', cryptoAmount: 20, fiatAmount: 287.15, totalFeeInFiat: 83.65 } });
    const o = await transakProvider().getOrder('abc123');
    expect(o).toMatchObject({ id: 'abc123', status: 'completed', isSell: true, cryptoUnits: 20_000_000n });
  });
});
