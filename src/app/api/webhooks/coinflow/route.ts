import { after } from 'next/server';
import { config } from '@/server/config';
import { logEvent } from '@/server/logs';
import { purchaseDeps } from '@/server/purchases/deps';
import { applyWebhook, webhookAuthorized } from '@/server/purchases/flow';

/**
 * Webhook de Coinflow (versión 3). Coinflow manda la clave de validación en `Authorization`.
 * Responde 200 enseguida (Coinflow corta a los 5 s y reintenta hasta 36 h) y procesa después.
 */
export async function POST(request: Request) {
  const key = config.coinflowWebhookKey();
  if (!key) {
    await logEvent('coinflow-webhook', { result: 'rejected', reason: 'COINFLOW_WEBHOOK_KEY not configured' });
    return Response.json({ error: 'Webhooks are not configured' }, { status: 503 });
  }
  if (!webhookAuthorized(request.headers.get('authorization'), key)) {
    await logEvent('coinflow-webhook', { result: 'rejected', reason: 'invalid validation key' });
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  after(async () => {
    try {
      const result = await applyWebhook(body, purchaseDeps());
      if (result !== 'processed') await logEvent('coinflow-webhook', { result });
    } catch (e) {
      await logEvent('coinflow-webhook', { result: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  });
  return Response.json({ ok: true });
}
