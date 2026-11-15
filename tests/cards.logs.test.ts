/**
 * Criterio 15 (specs/004-virtual-card-immersve): cada llamada a Immersve queda registrada, sin tokens,
 * número de tarjeta, CVV, PIN, datos personales ni el enlace de datos seguros.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const logged = vi.hoisted(() => [] as { channel: string; event: Record<string, unknown> }[]);
vi.mock('@/server/logs', () => ({
  logEvent: async (channel: string, event: Record<string, unknown>) => {
    logged.push({ channel, event });
  },
}));

const { immersveProvider } = await import('@/server/cards/immersve/provider');

const PAN = '5288540000003768';
const SECRETS = [PAN, '417', '2580', 'access-token-xyz', 'juan@example.com', '+64211234567', 'tokenId=eyJsecret', 'JUAN PEREZ'];

afterEach(() => {
  vi.unstubAllGlobals();
  logged.length = 0;
});

describe('Immersve call log', () => {
  it('records every call and none of the sensitive values', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/api/cards/c1/pan-token') return new Response(JSON.stringify({ callbackUrl: 'https://test-sec.immersve.com/api/cards/secure?tokenId=eyJsecret' }), { status: 201 });
      if (path === '/api/cards/secure') return new Response(JSON.stringify({ pan: PAN, expiry: '203110', cvv2: '417', embossedName: 'JUAN PEREZ' }), { status: 200 });
      if (path === '/api/simulator/authorize') return new Response(JSON.stringify({ requestMsg: `<f id="2" value="${PAN}"/>`, responseMsg: 'r' }), { status: 200 });
      return new Response('{}', { status: 200 });
    });
    const token = 'access-token-xyz';
    await immersveProvider.setContact(token, 'a1', { email: 'juan@example.com', phone: '+64211234567' });
    await immersveProvider.setPin(token, 'c1', '2580');
    const card = await immersveProvider.readFullCard(token, 'c1');
    await immersveProvider.charge(token, 'purchase', 2_000_000n, card);

    const calls = logged.filter((l) => l.channel === 'immersve').map((l) => l.event.call);
    expect(calls).toEqual(['contact-details', 'set-pin', 'pan-token', 'secure-details', 'simulator-authorize-purchase', 'simulator-clear-purchase']);
    const text = JSON.stringify(logged);
    for (const s of SECRETS) expect(text).not.toContain(s);
  });

  it('logs failed calls too, still without secrets', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ errorCode: 'INVALID_REQUEST_INPUT', errors: [{ message: `bad pin 2580 for ${PAN}` }] }), { status: 400 }));
    await immersveProvider.setPin('access-token-xyz', 'c1', '2580').catch(() => undefined);
    expect(logged[0].event).toMatchObject({ call: 'set-pin', status: 400, code: 'INVALID_REQUEST_INPUT' });
    for (const s of SECRETS) expect(JSON.stringify(logged)).not.toContain(s);
  });
});
