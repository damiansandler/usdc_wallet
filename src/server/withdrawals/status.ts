import type { PayoutRequest } from '@/server/offramp/types';

/**
 * Máquina de estados de un retiro (propia de la app; el adaptador no la conoce).
 *
 *   quoted → payout_created → awaiting_deposit → deposit_confirmed → executed_pending → completed | failed
 *
 * El payout se crea ANTES del depósito: así los rechazos del proveedor (términos, documentación,
 * monto mínimo, datos del destinatario) ocurren antes de mover los USDC del usuario.
 */
export type WithdrawalStatus =
  | 'quoted'
  | 'payout_created'
  | 'awaiting_deposit'
  | 'deposit_confirmed'
  | 'executed_pending'
  | 'completed'
  | 'failed';

export const TERMINAL: WithdrawalStatus[] = ['completed', 'failed'];

export type PayoutOutcome = {
  status: 'executed_pending' | 'completed' | 'failed';
  /** true cuando "completed" es solo porque estamos en sandbox (PENDING_IS_SUCCESS). */
  sandbox: boolean;
  notice: string | null;
  failureReason: string | null;
};

/** Traduce el estado del payout del proveedor al estado del retiro. */
export function outcomeFromPayout(p: PayoutRequest, opts: { pendingIsSuccess: boolean }): PayoutOutcome {
  const base = { sandbox: false, notice: null, failureReason: null };
  if (p.status === 'failed' || p.status === 'canceled') {
    return { ...base, status: 'failed', failureReason: p.failureReason ?? `Payout ${p.status}` };
  }
  const fiat = p.payouts[0];
  if (!fiat) return { ...base, status: 'executed_pending' };

  switch (fiat.status) {
    case 'completed':
      return { ...base, status: 'completed' };
    case 'failed':
    case 'canceled':
      return { ...base, status: 'failed', failureReason: fiat.failureReason ?? `Payout ${fiat.status}` };
    case 'refunded':
      return { ...base, status: 'failed', failureReason: `Refunded: ${fiat.failureReason ?? 'payout failed'}` };
    case 'refund_in_progress':
      return { ...base, status: 'executed_pending', notice: `Refund in progress: ${fiat.failureReason ?? 'payout failed'}` };
    case 'on_hold':
      return { ...base, status: 'executed_pending', notice: 'On hold for review by the provider' };
    case 'pending':
      // El sandbox de Mural nunca completa: en testnet tratamos "pending" como enviado.
      return opts.pendingIsSuccess ? { ...base, status: 'completed', sandbox: true } : { ...base, status: 'executed_pending' };
    default:
      return { ...base, status: 'executed_pending' };
  }
}
