/**
 * Retiro a México (spec 003, rediseño 006): qué pantalla toca a cada estado y los textos del servidor
 * (src/server/mx-withdrawals/flow.ts) en palabras simples. Sin React, para probarlo.
 */
import type { Pattern } from './steps';

export type MxStatus = 'created' | 'awaiting_signature' | 'sending' | 'processing' | 'on_hold' | 'completed' | 'refunded' | 'failed' | 'cancelled';
export type MxCancelReason = 'closed' | 'not_signed' | 'expired' | null;

/** Pasado este tiempo sin cambios, una espera se muestra como demora (nunca como falla). */
export const MX_SLOW_MS = 2 * 60 * 1000;

/**
 * Patrón de pantalla. Antes de la firma no sale plata de la wallet, así que cancelado y "no se pudo
 * retomar" (created / awaiting_signature) son el patrón cancelado.
 */
export function mxPattern(status: MxStatus, sinceUpdateMs: number, notice: string | null): Pattern {
  if (status === 'completed') return 'done';
  if (status === 'cancelled' || status === 'created' || status === 'awaiting_signature') return 'cancelled';
  if (status === 'failed' || status === 'refunded') return 'failed';
  if (status === 'on_hold' || notice || sinceUpdateMs > MX_SLOW_MS) return 'delayed';
  return 'waiting';
}

/** Título y motivo de la pantalla de cancelado. */
export function mxCancelCopy(status: MxStatus, reason: MxCancelReason, failureReason: string | null): [string, string] {
  if (status !== 'cancelled') return ['Withdrawal not completed', "We couldn't resume it. Try again in a moment. If you don't sign it, it expires on its own in a few minutes."];
  if (reason === 'closed') return ['Withdrawal cancelled', 'You closed Transak before confirming.'];
  // También cuando el usuario toca Cancel en la confirmación: no siempre se le venció el tiempo.
  if (reason === 'not_signed') return ['Withdrawal not completed', "You didn't sign the withdrawal."];
  if (reason === 'expired') return ['Withdrawal expired', "It wasn't confirmed within a few minutes, so it was cancelled."];
  return ['Withdrawal cancelled', failureReason ?? 'The withdrawal was cancelled.'];
}

/** Motivo de una falla en palabras simples; `moved` solo cuando el texto del servidor lo dice con certeza. */
export function mxFailure(reason: string | null): { text: string; moved?: boolean } {
  if (!reason) return { text: 'The withdrawal could not be completed.' };
  if (/rejected the transfer|dropped by the network/i.test(reason)) return { text: "The transfer didn't go through.", moved: false };
  if (/couldn't complete the order\. Your USDC was delivered/i.test(reason))
    return { text: "Transak couldn't complete the order. Your dollars already reached Transak; if they don't come back to your wallet, contact support with the order number.", moved: true };
  if (/closed the order after receiving/i.test(reason)) return { text: 'Transak closed the order after receiving your dollars. Contact support with the order number.', moved: true };
  // Los dólares ya salieron de la wallet (quedaron en la tesorería, flow.ts): se dice con todas las letras.
  if (/closed the order before/i.test(reason))
    return { text: 'Transak closed the order before your dollars reached it. Your dollars left your wallet; contact support to get them back.', moved: true };
  return { text: reason.replace(/\bUSDC\b/g, 'dollars') };
}

/** Aviso de una espera larga en palabras simples (el título ya dice "Taking longer than usual"). */
export function mxNotice(notice: string | null): string {
  if (!notice || /taking longer than usual/i.test(notice)) return "It's still on its way. No need to do anything.";
  if (/reviewing the payout/i.test(notice)) return 'Transak is reviewing the payout to your card. This can take a while.';
  return notice;
}
