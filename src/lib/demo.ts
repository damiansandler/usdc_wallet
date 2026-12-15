/**
 * Automatic demo sign-in (spec 007, ADR 0016).
 * No React or dependencies: used by the app in the browser and by `next.config.ts` at build time.
 * The demo email and code are public on purpose: it is a Privy test account with no real money.
 */

export type DemoCredentials = { email: string; code: string };

export const DEMO_UNAVAILABLE = 'The demo is not available right now. Try again in a moment.';

/** Same normalization as `config.adminEmails()` on the server, so case or whitespace never makes them disagree. */
export function demoIsAdmin(demoEmail: string | undefined, adminEmailsCsv: string | undefined): boolean {
  const email = demoEmail?.trim().toLowerCase();
  if (!email) return false;
  return (adminEmailsCsv ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .includes(email);
}

/**
 * Credentials only if the demo is on (both variables loaded) and the account isn't admin:
 * a visitor must never reach the treasury.
 */
export function demoCredentials(env: {
  NEXT_PUBLIC_DEMO_EMAIL?: string;
  NEXT_PUBLIC_DEMO_CODE?: string;
  NEXT_PUBLIC_DEMO_IS_ADMIN?: string;
}): DemoCredentials | null {
  const email = env.NEXT_PUBLIC_DEMO_EMAIL?.trim();
  const code = env.NEXT_PUBLIC_DEMO_CODE?.trim();
  if (!email || !code || env.NEXT_PUBLIC_DEMO_IS_ADMIN === 'true') return null;
  return { email, code };
}

/**
 * Is the session the demo account? Used to turn off what the visitor can't finish,
 * for example the withdrawal to Mexico: Transak sends a code to the test email, which nobody reads.
 */
export function isDemoAccount(email: string | undefined, demoEmail: string | undefined): boolean {
  const demo = demoEmail?.trim().toLowerCase();
  return !!demo && email?.trim().toLowerCase() === demo;
}

export function wantsDemo(search: string): boolean {
  return new URLSearchParams(search).has('demo');
}

/**
 * `?demo` is removed so reloading the page doesn't try to sign in again.
 * The text is filtered as is (without `URLSearchParams`) so the other parameters aren't rewritten.
 */
export function stripDemoParam(href: string): string {
  const url = new URL(href);
  const rest = url.search
    .slice(1)
    .split('&')
    .filter((p) => p && p.split('=')[0] !== 'demo');
  url.search = rest.length ? `?${rest.join('&')}` : '';
  return url.toString();
}

export type DemoResult = 'ok' | 'failed';
export type DemoStatus = 'idle' | 'running' | 'failed';

/**
 * What the sign-in screen shows: `running` = loading screen, `failed` = form with the notice,
 * `idle` = business as usual. An open session always wins: the demo never replaces it.
 */
export function demoStatus(s: { authenticated: boolean; creds: DemoCredentials | null; result: DemoResult | null }): DemoStatus {
  if (!s.creds || s.authenticated) return 'idle';
  if (s.result === 'failed') return 'failed';
  return s.result === null ? 'running' : 'idle';
}

/** The attempt starts only once, with Privy ready, no session and with credentials. */
export function shouldStartDemo(s: { ready: boolean; authenticated: boolean; started: boolean; creds: DemoCredentials | null }): boolean {
  return s.ready && !s.authenticated && !s.started && s.creds !== null;
}

type EmailLogin = {
  sendCode: (args: { email: string }) => Promise<unknown>;
  loginWithCode: (args: { code: string }) => Promise<unknown>;
};

/** If Privy doesn't answer within this time, the visitor sees the notice instead of an endless load. */
export const DEMO_TIMEOUT_MS = 15_000;

/** The same two steps as the sign-in screen, with nobody typing. Never throws: the screen decides what to show. */
export async function runDemoLogin(privy: EmailLogin, creds: DemoCredentials, timeoutMs = DEMO_TIMEOUT_MS): Promise<DemoResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<DemoResult>((resolve) => {
    timer = setTimeout(() => resolve('failed'), timeoutMs);
  });
  const login = (async (): Promise<DemoResult> => {
    try {
      await privy.sendCode({ email: creds.email });
      await privy.loginWithCode({ code: creds.code });
      return 'ok';
    } catch {
      return 'failed';
    }
  })();
  try {
    return await Promise.race([login, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
