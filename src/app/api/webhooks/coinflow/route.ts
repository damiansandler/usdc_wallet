import { after } from 'next/server';
import { config } from '@/server/config';
import { logEvent } from '@/server/logs';
import { purchaseDeps } from '@/server/purchases/deps';
import { applyWebhook, webhookAuthorized } from '@/server/purchases/flow';

/**
 * Coinflow webhook (version 3). Coinflow sends the validation key in `Authorization`.
 * Responds 200 right away (Coinflow times out at 5 s and retries for up to 36 h) and processes afterwards.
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
