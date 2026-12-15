import 'server-only';
import { config } from '@/server/config';
import { logEvent } from '@/server/logs';

/**
 * Only HTTP exit point to Immersve: timeout, retries and logging to `logs/immersve.jsonl`.
 *
 * Bodies are never logged (they can carry the card number, CVV, PIN or personal data), nor tokens,
 * nor the URL query (the secure-details link carries a token). Only path, status, duration,
 * error code and the response keys.
 * Only requests that are safe to repeat are retried (`retry: true`): reads and idempotent requests.
 */

export class ImmersveHttpError extends Error {
  constructor(
    public status: number,
    public code: string | null,
    /**
     * true if the request may have arrived and we do not know the outcome (timeout or a cut midway).
     * A request that moves balance with an uncertain outcome is never treated as failed or blindly repeated.
     */
    public uncertain = false,
  ) {
    super(status ? `Immersve responded ${status}${code ? ` ${code}` : ''}` : uncertain ? 'Immersve did not answer in time' : 'Immersve is unreachable');
  }
}

type Req = {
  /** Short name for the log (e.g. "create-card"). */
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  /** Path relative to the API, or an absolute URL (secure-details link). */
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
          // The sandbox "client application" only accepts this origin; we set it from the server.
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
      // No connection (DNS, connection refused): the request did not go out. Timeout or another cut: we do not know.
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
 * For the log: from a relative path the query is dropped; from an absolute URL (the secure-details link,
 * which is a secret in itself) only the origin is kept.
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
