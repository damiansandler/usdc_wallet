/**
 * Textos del envío a Colombia que dependen del estado (spec 006, criterio 7). Sin React, para probarlos.
 */

import type { CashFailedStep } from './steps';

const usd2 = (v: string) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Qué pasó con la plata en un envío fallido, solo con certeza:
 * - Sin hash de depósito: nunca salió de la wallet.
 * - Falló al convertir o entregar (`executed` / `sent`): el depósito ya estaba confirmado, la plata salió.
 * - Con hash pero falló antes de confirmarse: pudo revertir; lo explica el motivo del servidor.
 */
export function cashFailureMoney(w: { amountUsdc: string; depositTxHash: string | null; failedStep: CashFailedStep }): { moved: boolean; text: string } | null {
  if (!w.depositTxHash) return { moved: false, text: 'No money was moved.' };
  if (w.failedStep === 'executed' || w.failedStep === 'sent') {
    return { moved: true, text: `Your $${usd2(w.amountUsdc)} already left your wallet. Contact support to get it back.` };
  }
  return null;
}

/** Tipo de aviso del servidor mientras el envío sigue abierto (src/server/withdrawals/status.ts, flow.ts). */
export function cashNoticeKind(notice: string | null): 'refund' | 'delayed' | 'waiting' {
  if (!notice) return 'waiting';
  if (/^Refund in progress/i.test(notice)) return 'refund';
  // En revisión, o el proveedor sin saldo para pagar (puede durar): patrón de demora.
  if (/^On hold/i.test(notice) || /balance to cover/i.test(notice)) return 'delayed';
  return 'waiting'; // esperas normales ("Waiting for the provider…")
}

/** El simulador marca sus textos con "(simulated)": es un aviso de prueba, no se muestra (spec 006, regla 2). */
export function cleanProviderText(text: string) {
  return text.replace(/\s*\(simulated\)/gi, '').trim();
}

/** Monto en dólares con al menos 2 decimales y sin perder los que vengan de la API ("0.105"). */
export function exactUsd(v: string) {
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}
