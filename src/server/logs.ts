import 'server-only';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * Registro de llamadas a proveedores y webhooks (regla del template: todo queda en `logs/`).
 * Una línea JSON por evento, en `logs/<canal>.jsonl`. Quien llama es responsable de no pasar
 * secretos ni datos personales: acá no se filtra nada.
 *
 * En tests no escribe (para no ensuciar el disco). Un error de disco nunca rompe el flujo.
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
    // El disco puede ser de solo lectura (por ejemplo en algunos hosts): queda solo en la consola.
  }
  console.log(`[${channel}]`, line);
}
