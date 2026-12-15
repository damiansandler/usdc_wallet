import 'server-only';
import { config } from '@/server/config';
import { logEvent } from '@/server/logs';

/**
 * Single HTTP exit point to Coinflow: timeout, retries and logging to `logs/coinflow.jsonl`.
 *
 * Only requests that are safe to repeat are retried (`retry: true`): reads and requests with an
 * idempotency key. Full bodies are never logged: Coinflow error responses may
 * echo the user's billing data. The status, code and keys are logged.
 */

export class CoinflowHttpError extends Error {
  constructor(
    public status: number,
    public details: string | null,
  ) {
    // Coinflow's detail may echo billing data: it does not go in the message (which is logged).
    super(`Coinflow responded ${status}`);
  }
}

type Req = {
  /** Short name for the log (e.g. "totals"). */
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
        // Only the response keys, never the values.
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

/** Payment ids in the path are not secret, but they are shortened so the log is readable. */
function redactPath(p: string) {
  return p.replace(/\?.*$/, '?…');
}
