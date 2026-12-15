import 'server-only';
import { config } from '@/server/config';
import { logEvent } from '@/server/logs';
import { summarizeForLog } from './mapping';

/**
 * Only HTTP exit point to Transak: timeout, retries and logging to `logs/transak.jsonl`.
 *
 * - Only requests that are safe to repeat are retried (`retry: true`): reads. Creating the widget
 *   session is not retried (each session is single-use).
 * - Bodies are never logged: requests carry personal data (`userData`) and responses carry
 *   session links. What is logged is the call, status, duration and the response keys.
 * - The partner access token lasts 7 days and Transak limits renewals (10 per 10 min): it is
 *   kept in memory until it expires and renewed once if Transak answers 401. It is a
 *   cache, not a lock: with several instances, each has its own.
 */

export class TransakHttpError extends Error {
  constructor(public status: number) {
    super(`Transak responded ${status}`);
  }
}

type Req = {
  name: string;
  host: 'api' | 'gateway';
  method: 'GET' | 'POST';
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
  /** Needs the partner access token. */
  auth?: boolean;
  retry?: boolean;
};

const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

let token: { value: string; expiresAt: number } | null = null;
// Renewal in progress: simultaneous requests share a single one (Transak limits renewals).
let refreshing: Promise<string> | null = null;

/** Tests only: forgets the in-memory token. */
export function resetTransakToken() {
  token = null;
  refreshing = null;
}

function accessToken(force = false): Promise<string> {
  if (!force && token && token.expiresAt - 60_000 > Date.now()) return Promise.resolve(token.value);
  if (!refreshing) refreshing = refreshToken().finally(() => (refreshing = null));
  return refreshing;
}

async function refreshToken(): Promise<string> {
  const { apiKey, apiSecret } = config.transak();
  const data = await send<{ data?: { accessToken?: string; expiresAt?: number } }>({
    name: 'refresh-token',
    host: 'api',
    method: 'POST',
    path: '/partners/api/v2/refresh-token',
    headers: { 'api-secret': apiSecret },
    body: { apiKey },
  });
  const value = data?.data?.accessToken;
  if (!value) throw new TransakHttpError(0);
  // expiresAt is in seconds.
  token = { value, expiresAt: (data.data?.expiresAt ?? Date.now() / 1000 + 6 * 24 * 3600) * 1000 };
  return value;
}

export async function transakRequest<T>(req: Req): Promise<T> {
  if (!req.auth) return send<T>(req);
  try {
    return await send<T>({ ...req, headers: { ...req.headers, 'access-token': await accessToken() } });
  } catch (e) {
    if (!(e instanceof TransakHttpError) || e.status !== 401) throw e;
    // Expired or revoked token: renewed once and the request repeated.
    return send<T>({ ...req, headers: { ...req.headers, 'access-token': await accessToken(true) } });
  }
}

async function send<T>(req: Req): Promise<T> {
  const t = config.transak();
  const base = req.host === 'gateway' ? t.gatewayUrl : t.apiUrl;
  const url = new URL(base + req.path);
  for (const [k, v] of Object.entries(req.query ?? {})) url.searchParams.set(k, v);
  const attempts = req.retry ? MAX_ATTEMPTS : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method: req.method,
        headers: {
          accept: 'application/json',
          'x-api-key': t.apiKey,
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
      await logEvent('transak', { call: req.name, method: req.method, path: logPath(req.path), status: res.status, ms: Date.now() - started, attempt, keys: summarizeForLog(data) });
      if (res.ok) return data as T;
      // Transak's error message is not stored: it can repeat user data.
      lastError = new TransakHttpError(res.status);
      if (!(res.status >= 500 || res.status === 429)) break;
    } catch (e) {
      lastError = e;
      await logEvent('transak', { call: req.name, method: req.method, path: logPath(req.path), status: null, ms: Date.now() - started, attempt, error: e instanceof Error ? e.name : 'unknown' });
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 300 * attempt));
  }
  throw lastError instanceof TransakHttpError ? lastError : new TransakHttpError(0);
}

/** Path for the log, with the order id shortened. */
function logPath(p: string) {
  return p.replace(/\/order\/[^/?]+/, '/order/…');
}
