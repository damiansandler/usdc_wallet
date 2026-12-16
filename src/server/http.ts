import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { AuthError } from './auth';
import { ConfigError } from './config';
import { RateLimitError } from './rate-limit';

/** Turns known errors into JSON responses with the right status. */
export function handleError(e: unknown): Response {
  // Next's internal errors (e.g. "this route is dynamic" during the build) are not caught.
  unstable_rethrow(e);
  if (e instanceof AuthError) return Response.json({ error: e.message }, { status: e.status });
  if (e instanceof RateLimitError) {
    const seconds = Math.max(1, Math.ceil((e.retryAt - Date.now()) / 1000));
    return Response.json({ error: e.message, code: 'rate_limited', retryAt: e.retryAt }, { status: 429, headers: { 'retry-after': String(seconds) } });
  }
  if (e instanceof ConfigError) return Response.json({ error: e.message }, { status: 500 });
  console.error(e);
  return Response.json({ error: 'Unexpected server error' }, { status: 500 });
}

/** JSON body as an object (empty if it is not valid JSON). */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}
