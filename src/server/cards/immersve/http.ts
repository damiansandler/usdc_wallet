import 'server-only';
import { config } from '@/server/config';
import { logEvent } from '@/server/logs';

/**
 * Único punto de salida HTTP hacia Immersve: timeout, reintentos y registro en `logs/immersve.jsonl`.
 *
 * Nunca se registran cuerpos (pueden traer número de tarjeta, CVV, PIN o datos personales), ni tokens,
 * ni la query de las URLs (el enlace de datos seguros lleva un token). Solo ruta, estado, tiempo,
 * código de error y las claves de la respuesta.
 * Solo se reintentan pedidos seguros de repetir (`retry: true`): lecturas y pedidos idempotentes.
 */

export class ImmersveHttpError extends Error {
  constructor(
    public status: number,
    public code: string | null,
    /**
     * true si el pedido pudo haber llegado y no sabemos el resultado (timeout o corte a mitad de camino).
     * Un pedido que mueve saldo con resultado incierto nunca se da por fallido ni se repite a ciegas.
     */
    public uncertain = false,
  ) {
    super(status ? `Immersve responded ${status}${code ? ` ${code}` : ''}` : uncertain ? 'Immersve did not answer in time' : 'Immersve is unreachable');
  }
}

type Req = {
  /** Nombre corto para el registro (ej. "create-card"). */
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  /** Ruta relativa a la API, o URL absoluta (enlace de datos seguros). */
  path: string;
  token?: string;
  body?: unknown;
  retry?: boolean;
};

const TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;

export async function immersveRequest<T>(req: Req): Promise<T> {
  const { apiUrl, loginOrigin } = config.immersve();
  const url = /^https?:\/\//.test(req.path) ? req.path : apiUrl + req.path;
  const attempts = req.retry ? MAX_ATTEMPTS : 1;
  let lastError: ImmersveHttpError = new ImmersveHttpError(0, null);

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method: req.method,
        headers: {
          accept: 'application/json',
          // La "client application" del sandbox solo acepta este origen; lo fijamos desde el servidor.
          origin: loginOrigin,
          ...(req.token ? { authorization: `Bearer ${req.token}` } : {}),
          ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      const code = !res.ok && data && typeof data === 'object' && typeof (data as { errorCode?: unknown }).errorCode === 'string'
        ? (data as { errorCode: string }).errorCode
        : null;
      await logEvent('immersve', {
        call: req.name,
        method: req.method,
        path: redactUrl(req.path),
        status: res.status,
        ms: Date.now() - started,
        attempt,
        code,
        keys: data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data).slice(0, 20) : Array.isArray(data) ? `array(${data.length})` : null,
      });
      if (res.ok) return data as T;
      lastError = new ImmersveHttpError(res.status, code);
      if (!(res.status >= 500 || res.status === 429)) break;
    } catch (e) {
      // Sin conexión (DNS, conexión rechazada): el pedido no salió. Timeout u otro corte: no sabemos.
      const notSent = e instanceof TypeError && /fetch failed/i.test(e.message) && /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(String((e as { cause?: { code?: string } }).cause?.code ?? ''));
      lastError = new ImmersveHttpError(0, null, !notSent);
      await logEvent('immersve', {
        call: req.name,
        method: req.method,
        path: redactUrl(req.path),
        status: null,
        ms: Date.now() - started,
        attempt,
        error: e instanceof Error ? e.name : 'unknown',
      });
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 300 * attempt));
  }
  throw lastError;
}

/**
 * Para el registro: de una ruta relativa se saca la query; de una URL absoluta (el enlace de datos
 * seguros, que es un secreto en sí mismo) solo queda el origen.
 */
export function redactUrl(u: string): string {
  if (/^https?:\/\//.test(u)) {
    try {
      return `${new URL(u).origin}/…`;
    } catch {
      return '…';
    }
  }
  return u.replace(/\?.*$/, '?…');
}
