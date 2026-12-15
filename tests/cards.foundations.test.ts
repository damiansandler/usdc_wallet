/**
 * Virtual card (specs/004-virtual-card-immersve): building blocks. Token encryption, configuration,
 * translation of Immersve's responses and the HTTP client (no network: fake `fetch`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openToken, sealToken } from '@/server/cards/crypto';
import { config, ConfigError } from '@/server/config';
import { centsToUnits, unitsToCents, expiryLabel, simulatorExpiry, kycFromPrerequisites } from '@/server/providers/immersve/mapping';
import { immersveRequest, ImmersveHttpError, redactUrl } from '@/server/providers/immersve/http';
import { immersveProvider } from '@/server/providers/immersve/provider';

const KEY = 'a'.repeat(64);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('token sealing', () => {
  it('round-trips and never contains the plain token', () => {
    vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', KEY);
    const sealed = sealToken('refresh-secret-123');
    expect(sealed).not.toContain('refresh-secret-123');
    expect(openToken(sealed)).toBe('refresh-secret-123');
    // Mismo texto, distinto resultado (IV aleatorio).
    expect(sealToken('refresh-secret-123')).not.toBe(sealed);
  });

  it('rejects a tampered value', () => {
    vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', KEY);
    const raw = Buffer.from(sealToken('some refresh token'), 'base64');
    // One bit of the ciphertext is flipped and, separately, one of the tag: both must fail.
    for (const at of [raw.length - 1, 20]) {
      const copy = Buffer.from(raw);
      copy[at] ^= 0x01;
      expect(() => openToken(copy.toString('base64'))).toThrow();
    }
  });

  it('requires a 32-byte key', () => {
    vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', 'short');
    expect(() => config.cardTokenKey()).toThrow(ConfigError);
    vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', '');
    expect(() => config.cardTokenKey()).toThrow(ConfigError);
    vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    expect(config.cardTokenKey()).toHaveLength(32);
  });
});

describe('config', () => {
  it('defaults to the public sandbox and every value can be overridden (criterion 16)', () => {
    const def = config.immersve();
    expect(def.apiUrl).toBe('https://test.immersve.com');
    expect(def.clientAppId).toBe('d0b05d44204810fc61991a49e289dda3');
    expect(def.loginOrigin).toBe('http://localhost:3000');
    vi.stubEnv('IMMERSVE_API_URL', 'https://private.example');
    vi.stubEnv('IMMERSVE_CLIENT_APP_ID', 'app1');
    vi.stubEnv('IMMERSVE_LOGIN_ORIGIN', 'https://wallet.example');
    vi.stubEnv('IMMERSVE_LOGIN_NETWORK', 'base-sepolia');
    vi.stubEnv('IMMERSVE_CARD_PROGRAM_ID', 'prog1');
    vi.stubEnv('IMMERSVE_FUNDING_CHANNEL_ID', 'chan1');
    expect(config.immersve()).toEqual({
      apiUrl: 'https://private.example',
      clientAppId: 'app1',
      loginOrigin: 'https://wallet.example',
      loginNetwork: 'base-sepolia',
      cardProgramId: 'prog1',
      fundingChannelId: 'chan1',
    });
  });

  it('card mirror is on only when explicitly enabled', () => {
    vi.stubEnv('CARD_MIRROR_ENABLED', '');
    expect(config.cardMirrorEnabled()).toBe(false);
    vi.stubEnv('CARD_MIRROR_ENABLED', 'true');
    expect(config.cardMirrorEnabled()).toBe(true);
  });
});

describe('amount conversions', () => {
  it('converts USDC units (6 decimals) to USD cents and back without floats', () => {
    expect(unitsToCents(2_000_000n)).toBe(200n);
    expect(unitsToCents(10_000n)).toBe(1n);
    expect(centsToUnits(4250n)).toBe(42_500_000n);
    expect(() => unitsToCents(1n)).toThrow();
  });

  it('formats the expiry for people and for the simulator', () => {
    expect(expiryLabel('203110')).toBe('10/31');
    expect(expiryLabel('2031-10-31T00:00:00Z')).toBe('10/31');
    expect(simulatorExpiry('2031-10')).toBe('203110');
  });
});

describe('KYC from spending prerequisites', () => {
  const p = (items: unknown[]) => ({ prerequisites: items });
  it('maps every state', () => {
    expect(
      kycFromPrerequisites(p([{ stage: 'kyc', type: 'kyc', status: 'action-required', actionType: 'follow_kyc_url', params: { kycUrl: 'https://verify/x' } }])),
    ).toMatchObject({ kyc: 'required', kycUrl: 'https://verify/x' });
    expect(kycFromPrerequisites(p([{ stage: 'kyc', type: 'kyc', status: 'pending', params: { status: 'check_in_progress' } }])).kyc).toBe('pending');
    expect(kycFromPrerequisites(p([{ stage: 'kyc', type: 'kyc', status: 'blocked' }])).kyc).toBe('rejected');
    expect(
      kycFromPrerequisites(p([{ stage: 'kyc', type: 'kyc', status: 'action-required', actionType: 'follow_kyc_url', params: { status: 'kyc_check_failed', kycUrl: 'https://v/2' } }])),
    ).toMatchObject({ kyc: 'rejected', kycUrl: 'https://v/2' });
    // No KYC item and AML ok: approved. AML pending: still under review.
    expect(kycFromPrerequisites(p([{ stage: 'aml', status: 'ok' }])).kyc).toBe('approved');
    expect(kycFromPrerequisites(p([{ stage: 'aml', status: 'pending' }])).kyc).toBe('pending');
  });

  it('reports missing contact details', () => {
    const r = kycFromPrerequisites(
      p([
        { stage: 'kyc', type: 'contact_phone', status: 'action-required' },
        { stage: 'kyc', type: 'contact_email', status: 'ok' },
        { stage: 'kyc', type: 'expected_spend_amount', status: 'action-required' },
      ]),
    );
    expect(r).toMatchObject({ needsPhone: true, needsEmail: false, needsExpectedSpend: true });
  });
});

describe('Immersve HTTP client', () => {
  it('sends the origin and bearer token and returns the JSON body', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: 1 }), { status: 200 });
    });
    const out = await immersveRequest<{ ok: number }>({ name: 'x', method: 'GET', path: '/api/cards/c1', token: 'tok' });
    expect(out).toEqual({ ok: 1 });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(calls[0].url).toBe('https://test.immersve.com/api/cards/c1');
    expect(headers.authorization).toBe('Bearer tok');
    expect(headers.origin).toBe('http://localhost:3000');
  });

  it('retries only safe calls on 5xx and exposes the Immersve error code, never the body', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => {
      n++;
      return new Response(JSON.stringify({ errorCode: 'INSUFFICIENT_FUNDS', reason: 'pan 5288540000003768' }), { status: n < 2 ? 503 : 403 });
    });
    const err = (await immersveRequest({ name: 'x', method: 'POST', path: '/p', body: {}, retry: true }).catch((e: unknown) => e)) as ImmersveHttpError;
    expect(n).toBe(2);
    expect(err).toBeInstanceOf(ImmersveHttpError);
    expect(err.status).toBe(403);
    expect(err.code).toBe('INSUFFICIENT_FUNDS');
    expect(String(err.message)).not.toContain('5288540000003768');

    n = 0;
    vi.stubGlobal('fetch', async () => {
      n++;
      return new Response('{}', { status: 503 });
    });
    await immersveRequest({ name: 'x', method: 'POST', path: '/p', body: {} }).catch(() => undefined);
    expect(n).toBe(1); // without `retry`, a single attempt
  });

  it('tells "not sent" apart from "no answer in time" (unknown result)', async () => {
    vi.stubGlobal('fetch', async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    });
    const notSent = (await immersveRequest({ name: 'x', method: 'GET', path: '/p' }).catch((e: unknown) => e)) as ImmersveHttpError;
    expect(notSent).toBeInstanceOf(ImmersveHttpError);
    expect(notSent.status).toBe(0);
    expect(notSent.uncertain).toBe(false);

    vi.stubGlobal('fetch', async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    const timeout = (await immersveRequest({ name: 'x', method: 'POST', path: '/p', body: {} }).catch((e: unknown) => e)) as ImmersveHttpError;
    expect(timeout.uncertain).toBe(true);
  });

  it('logs only the origin of absolute URLs (the secure-details link is a secret) and no query', () => {
    expect(redactUrl('https://test-sec.immersve.com/api/cards/secure?tokenId=eyJsecret')).toBe('https://test-sec.immersve.com/…');
    expect(redactUrl('https://test-sec.immersve.com/secret-in-path/abc')).toBe('https://test-sec.immersve.com/…');
    expect(redactUrl('/api/cards/c1?x=1')).toBe('/api/cards/c1?…');
  });
});

describe('Immersve adapter', () => {
  const card = { pan: '5288540000003768', expiryYYYYMM: '203110', cvv: '417' };

  function fakeImmersve(routes: Record<string, (body: unknown) => [number, unknown]>) {
    const seen: { path: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      seen.push({ path, body });
      const handler = routes[`${init.method} ${path}`];
      if (!handler) return new Response('{}', { status: 404 });
      const [status, data] = handler(body);
      return new Response(JSON.stringify(data), { status });
    });
    return seen;
  }

  it('charges in USD cents, then clears with the authorization messages', async () => {
    const seen = fakeImmersve({
      'POST /api/simulator/authorize': () => [200, { requestMsg: 'req', responseMsg: 'res', transactionId: 99 }],
      'POST /api/simulator/clear': () => [200, {}],
    });
    const r = await immersveProvider.charge('t', 'purchase', 2_000_000n, card);
    expect(r).toEqual({ approved: true, reference: '99' });
    expect(seen[0].body).toMatchObject({ transactionType: 'purchase', transactionAmount: '200', cardExpiry: '203110' });
    expect(seen[1]).toMatchObject({ path: '/api/simulator/clear', body: { authorizationRequestMsg: 'req', authorizationResponseMsg: 'res', clearingMode: 'final' } });
  });

  it('maps a network decline to a reason and never clears it', async () => {
    const seen = fakeImmersve({ 'POST /api/simulator/authorize': () => [403, { errorCode: 'INSUFFICIENT_FUNDS' }] });
    expect(await immersveProvider.charge('t', 'purchase', 10_000_000n, card)).toEqual({ approved: false, reason: 'Insufficient funds' });
    expect(seen).toHaveLength(1);
  });

  it('treats other 403s as a service error, not as a decline', async () => {
    fakeImmersve({ 'POST /api/simulator/authorize': () => [403, { errorCode: 'TOKEN_EXPIRED' }] });
    await expect(immersveProvider.charge('t', 'purchase', 2_000_000n, card)).rejects.toMatchObject({ status: 403, code: 'TOKEN_EXPIRED' });
  });

  it('keeps an authorized payment approved when only the clearing step fails', async () => {
    fakeImmersve({
      'POST /api/simulator/authorize': () => [200, { requestMsg: 'req', responseMsg: 'res', transactionId: 7 }],
      'POST /api/simulator/clear': () => [500, {}],
    });
    expect(await immersveProvider.charge('t', 'purchase', 2_000_000n, card)).toEqual({ approved: true, reference: '7' });
  });

  it('withdraws in two steps, executing exactly the payload Immersve returned', async () => {
    const payload = { amount: '1500000', fundingSourceId: 'fs1', id: 'w1', expiresAt: '2026-11-14T23:59:00Z' };
    const seen = fakeImmersve({
      'POST /api/funding-sources/fs1/withdraw': () => [200, { id: 'intent', execution: { url: 'x', payload } }],
      'POST /api/simulator/execute-withdrawal': () => [200, { status: 'Confirmed' }],
    });
    await immersveProvider.withdraw('t', 'fs1', 1_500_000n);
    expect(seen[0].body).toEqual({ amount: 1500000 });
    expect(seen[1].body).toEqual(payload);
  });

  it('builds a billing address when Immersve has no full address', async () => {
    fakeImmersve({ 'GET /api/accounts/a1/residential-addresses': () => [200, [{ streetNumber: '12', streetName: 'Queen Street', town: 'Auckland', postalCode: '1010', country: 'NZ' }]] });
    expect(await immersveProvider.billingAddress('t', 'a1')).toBe('12 Queen Street, Auckland, 1010, NZ');
  });

  it('reads the card in our own format', async () => {
    fakeImmersve({ 'GET /api/cards/c1': () => [200, { id: 'c1', panLast4: '3768', expiry: '203110', cardholderName: 'JUAN PEREZ', isBlocked: true, status: 'active' }] });
    expect(await immersveProvider.getCard('t', 'c1')).toEqual({ id: 'c1', last4: '3768', expiry: '10/31', holderName: 'JUAN PEREZ', blocked: true, active: true });
  });
});
