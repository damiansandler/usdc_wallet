import 'server-only';
import { config } from '@/server/config';
import { logEvent } from '@/server/logs';

/**
 * Único punto de salida HTTP hacia Coinflow: timeout, reintentos y registro en `logs/coinflow.jsonl`.
 *
 * Solo se reintentan pedidos seguros de repetir (`retry: true`): lecturas y pedidos con clave de
 * idempotencia. Nunca se registran cuerpos completos: las respuestas de error de Coinflow pueden
 * repetir datos de facturación del usuario. Se registra el estado, el código y las claves.
 */

export class CoinflowHttpError extends Error {
  constructor(
    public status: number,
    public details: string | null,
  ) {
    // El detalle de Coinflow puede repetir datos de facturación: no va en el mensaje (que se registra).
    super(`Coinflow responded ${status}`);
  }
}

type Req = {
  /** Nombre corto para el registro (ej. "totals"). */
  name: string;
  method: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  retry?: boolean;
};

const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

export async function coinflowRequest<T>(req: Req): Promise<T> {
  const { apiUrl, apiKey } = config.coinflow();
  const attempts = req.retry ? MAX_ATTEMPTS : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(apiUrl + req.path, {
        method: req.method,
        headers: {
          Authorization: apiKey,
          accept: 'application/json',
          ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...req.headers,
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
      const details = !res.ok && data && typeof data === 'object' && typeof (data as { details?: unknown }).details === 'string'
        ? ((data as { details: string }).details.slice(0, 160))
        : null;
      await logEvent('coinflow', {
        call: req.name,
        method: req.method,
        path: redactPath(req.path),
        status: res.status,
        ms: Date.now() - started,
        attempt,
        // Solo las claves de la respuesta, nunca los valores.
        keys: data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data).slice(0, 20) : Array.isArray(data) ? `array(${data.length})` : null,
      });
      if (res.ok) return data as T;
      lastError = new CoinflowHttpError(res.status, details);
      if (!(res.status >= 500 || res.status === 429)) break;
    } catch (e) {
      lastError = e;
      await logEvent('coinflow', {
        call: req.name,
        method: req.method,
        path: redactPath(req.path),
        status: null,
        ms: Date.now() - started,
        attempt,
        error: e instanceof Error ? e.name : 'unknown',
      });
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 300 * attempt));
  }
  throw lastError instanceof CoinflowHttpError ? lastError : new CoinflowHttpError(0, 'Coinflow is unreachable');
}

/** Los ids de pago en la ruta no son secretos, pero se acortan para que el log sea legible. */
function redactPath(p: string) {
  return p.replace(/\?.*$/, '?…');
}
