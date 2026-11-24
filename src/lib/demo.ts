/**
 * Ingreso automático al demo (spec 007, ADR 0016).
 * Sin React ni dependencias: lo usan la app en el navegador y `next.config.ts` al compilar.
 * El email y el código del demo son públicos a propósito: es una cuenta de prueba de Privy sin plata real.
 */

export type DemoCredentials = { email: string; code: string };

export const DEMO_UNAVAILABLE = 'The demo is not available right now. Try again in a moment.';

/** Misma normalización que `config.adminEmails()` en el servidor, para no discrepar en mayúsculas o espacios. */
export function demoIsAdmin(demoEmail: string | undefined, adminEmailsCsv: string | undefined): boolean {
  const email = demoEmail?.trim().toLowerCase();
  if (!email) return false;
  return (adminEmailsCsv ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .includes(email);
}

/**
 * Las credenciales solo si el demo está prendido (las dos variables cargadas) y la cuenta no es admin:
 * un visitante nunca debe llegar a la tesorería.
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
 * ¿La sesión es la cuenta demo? Sirve para apagar lo que el visitante no puede terminar,
 * por ejemplo el retiro a México: Transak manda un código al email de prueba, que nadie lee.
 */
export function isDemoAccount(email: string | undefined, demoEmail: string | undefined): boolean {
  const demo = demoEmail?.trim().toLowerCase();
  return !!demo && email?.trim().toLowerCase() === demo;
}

export function wantsDemo(search: string): boolean {
  return new URLSearchParams(search).has('demo');
}

/**
 * Se borra `?demo` para que recargar la página no vuelva a intentar entrar.
 * Se filtra el texto tal cual (sin `URLSearchParams`) para no reescribir los demás parámetros.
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
 * Qué muestra la pantalla de ingreso: `running` = pantalla de carga, `failed` = formulario con el aviso,
 * `idle` = lo de siempre. Una sesión abierta gana siempre: el demo nunca la reemplaza.
 */
export function demoStatus(s: { authenticated: boolean; creds: DemoCredentials | null; result: DemoResult | null }): DemoStatus {
  if (!s.creds || s.authenticated) return 'idle';
  if (s.result === 'failed') return 'failed';
  return s.result === null ? 'running' : 'idle';
}

/** El intento arranca una sola vez, con Privy listo, sin sesión y con credenciales. */
export function shouldStartDemo(s: { ready: boolean; authenticated: boolean; started: boolean; creds: DemoCredentials | null }): boolean {
  return s.ready && !s.authenticated && !s.started && s.creds !== null;
}

type EmailLogin = {
  sendCode: (args: { email: string }) => Promise<unknown>;
  loginWithCode: (args: { code: string }) => Promise<unknown>;
};

/** Si Privy no contesta en este tiempo, el visitante ve el aviso en vez de una carga eterna. */
export const DEMO_TIMEOUT_MS = 15_000;

/** Los mismos dos pasos que la pantalla de ingreso, sin que nadie escriba. Nunca lanza: la pantalla decide qué mostrar. */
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
