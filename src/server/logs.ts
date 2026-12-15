import 'server-only';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * Log of provider calls and webhooks (template rule: everything goes to `logs/`).
 * One JSON line per event, in `logs/<channel>.jsonl`. The caller is responsible for not passing
 * secrets or personal data: nothing is filtered here.
 *
 * It does not write in tests (to keep the disk clean). A disk error never breaks the flow.
 */
export async function logEvent(
  channel: 'coinflow' | 'coinflow-webhook' | 'purchases' | 'immersve' | 'cards' | 'transak' | 'mx-withdrawals' | 'withdrawals',
  event: Record<string, unknown>,
) {
  if (process.env.VITEST) return;
  const line = JSON.stringify({ at: new Date().toISOString(), ...event });
  try {
    const dir = path.join(process.cwd(), 'logs');
    await mkdir(dir, { recursive: true });
    await appendFile(path.join(dir, `${channel}.jsonl`), `${line}\n`);
  } catch {
    // The disk may be read-only (on some hosts, for example): then it only goes to the console.
  }
  console.log(`[${channel}]`, line);
}
