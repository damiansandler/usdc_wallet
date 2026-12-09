import { describe, expect, it, vi } from 'vitest';
import { DEMO_TIMEOUT_MS, DEMO_UNAVAILABLE, demoCredentials, demoIsAdmin, demoStatus, isDemoAccount, runDemoLogin, shouldStartDemo, stripDemoParam, wantsDemo } from '@/lib/demo';

// Spec 007: el enlace "Launch demo" entra solo con la cuenta de prueba de Privy.

const env = (over: Record<string, string | undefined> = {}) => ({
  NEXT_PUBLIC_DEMO_EMAIL: 'test-1234@privy.io',
  NEXT_PUBLIC_DEMO_CODE: '123456',
  NEXT_PUBLIC_DEMO_IS_ADMIN: 'false',
  ...over,
});

describe('demo: is it on? (criteria 2, 3)', () => {
  it('gives the credentials when both variables are set', () => {
    expect(demoCredentials(env())).toEqual({ email: 'test-1234@privy.io', code: '123456' });
  });

  it('is off when either variable is missing or blank', () => {
    expect(demoCredentials(env({ NEXT_PUBLIC_DEMO_EMAIL: undefined }))).toBeNull();
    expect(demoCredentials(env({ NEXT_PUBLIC_DEMO_CODE: undefined }))).toBeNull();
    expect(demoCredentials(env({ NEXT_PUBLIC_DEMO_EMAIL: '  ' }))).toBeNull();
    expect(demoCredentials(env({ NEXT_PUBLIC_DEMO_CODE: '' }))).toBeNull();
  });

  it('is off when the demo account is an admin', () => {
    expect(demoCredentials(env({ NEXT_PUBLIC_DEMO_IS_ADMIN: 'true' }))).toBeNull();
  });

  it('detects the demo email in the admin list like the server does (trim, any case)', () => {
    expect(demoIsAdmin('test-1234@privy.io', 'boss@x.com, TEST-1234@privy.io ')).toBe(true);
    expect(demoIsAdmin(' Test-1234@Privy.io', 'test-1234@privy.io')).toBe(true);
    expect(demoIsAdmin('test-1234@privy.io', 'boss@x.com')).toBe(false);
    expect(demoIsAdmin('test-1234@privy.io', undefined)).toBe(false);
    expect(demoIsAdmin(undefined, 'boss@x.com')).toBe(false);
  });

  it('only runs with ?demo in the address', () => {
    expect(wantsDemo('?demo')).toBe(true);
    expect(wantsDemo('?demo=1')).toBe(true);
    expect(wantsDemo('?a=1&demo')).toBe(true);
    expect(wantsDemo('')).toBe(false);
    expect(wantsDemo('?demonstration=1')).toBe(false);
  });
});

describe('demo: signing in (criteria 1, 4)', () => {
  it('sends the code to the demo email, then logs in with the demo code', async () => {
    const calls: string[] = [];
    const privy = {
      sendCode: vi.fn(async ({ email }: { email: string }) => void calls.push(`send:${email}`)),
      loginWithCode: vi.fn(async ({ code }: { code: string }) => void calls.push(`login:${code}`)),
    };
    await expect(runDemoLogin(privy, { email: 'test-1234@privy.io', code: '123456' })).resolves.toBe('ok');
    expect(calls).toEqual(['send:test-1234@privy.io', 'login:123456']);
  });

  it('reports a failure (without throwing) when Privy rejects either step', async () => {
    const creds = { email: 'test-1234@privy.io', code: '123456' };
    const sendFails = { sendCode: vi.fn().mockRejectedValue(new Error('rate limited')), loginWithCode: vi.fn() };
    await expect(runDemoLogin(sendFails, creds)).resolves.toBe('failed');
    expect(sendFails.loginWithCode).not.toHaveBeenCalled();

    const loginFails = { sendCode: vi.fn().mockResolvedValue(undefined), loginWithCode: vi.fn().mockRejectedValue(new Error('invalid code')) };
    await expect(runDemoLogin(loginFails, creds)).resolves.toBe('failed');
  });

  it('gives up after a while if Privy never answers (edge case 1)', async () => {
    vi.useFakeTimers();
    try {
      const hung = { sendCode: vi.fn(() => new Promise<void>(() => {})), loginWithCode: vi.fn() };
      const r = runDemoLogin(hung, { email: 'test-1234@privy.io', code: '123456' });
      await vi.advanceTimersByTimeAsync(DEMO_TIMEOUT_MS);
      await expect(r).resolves.toBe('failed');
      expect(DEMO_TIMEOUT_MS).toBeLessThanOrEqual(20_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells the visitor the demo is not available', () => {
    expect(DEMO_UNAVAILABLE).toBe('The demo is not available right now. Try again in a moment.');
  });
});

describe('demo: the address bar (criterion 6)', () => {
  it('removes ?demo and keeps everything else', () => {
    expect(stripDemoParam('https://app.example/?demo')).toBe('https://app.example/');
    expect(stripDemoParam('https://app.example/?demo=1')).toBe('https://app.example/');
    expect(stripDemoParam('https://app.example/card?a=1&demo&b=2#x')).toBe('https://app.example/card?a=1&b=2#x');
    // Los demás parámetros quedan escritos igual que antes.
    expect(stripDemoParam('https://app.example/?q=a%20b&flag&demo')).toBe('https://app.example/?q=a%20b&flag');

  });
});

const creds = { email: 'test-1234@privy.io', code: '123456' };

describe('demo: what the sign-in gate shows (criteria 1, 2, 4, 5)', () => {
  it('starts once, only when Privy is ready, nobody is signed in and the demo is on', () => {
    expect(shouldStartDemo({ ready: true, authenticated: false, started: false, creds })).toBe(true);
    expect(shouldStartDemo({ ready: false, authenticated: false, started: false, creds })).toBe(false);
    expect(shouldStartDemo({ ready: true, authenticated: true, started: false, creds })).toBe(false);
    expect(shouldStartDemo({ ready: true, authenticated: false, started: true, creds })).toBe(false);
    expect(shouldStartDemo({ ready: true, authenticated: false, started: false, creds: null })).toBe(false);
  });

  it('shows the loading screen while signing in, then the app', () => {
    expect(demoStatus({ authenticated: false, creds, result: null })).toBe('running');
    expect(demoStatus({ authenticated: true, creds, result: 'ok' })).toBe('idle');
  });

  it('shows the sign-in form with the notice when it failed', () => {
    expect(demoStatus({ authenticated: false, creds, result: 'failed' })).toBe('failed');
  });

  it('shows the normal sign-in when the demo is off or not asked for', () => {
    expect(demoStatus({ authenticated: false, creds: null, result: null })).toBe('idle');
  });

  it('never replaces a session that is already open (criterion 5)', () => {
    expect(demoStatus({ authenticated: true, creds, result: null })).toBe('idle');
    expect(shouldStartDemo({ ready: true, authenticated: true, started: false, creds })).toBe(false);
  });

  it('after signing out, the normal sign-in comes back (no endless loading)', () => {
    expect(demoStatus({ authenticated: false, creds, result: 'ok' })).toBe('idle');
  });
});

describe('demo: is this the demo account? (Withdraw → Mexico is off in the demo)', () => {
  it('matches the signed-in email with the demo email, ignoring case and spaces', () => {
    expect(isDemoAccount('test-1234@privy.io', 'test-1234@privy.io')).toBe(true);
    expect(isDemoAccount('Test-1234@Privy.io', ' test-1234@privy.io ')).toBe(true);
  });

  it('is false for anyone else, or when the demo is off', () => {
    expect(isDemoAccount('someone@x.com', 'test-1234@privy.io')).toBe(false);
    expect(isDemoAccount('test-1234@privy.io', undefined)).toBe(false);
    expect(isDemoAccount('test-1234@privy.io', '')).toBe(false);
    expect(isDemoAccount('', '')).toBe(false);
  });
});
