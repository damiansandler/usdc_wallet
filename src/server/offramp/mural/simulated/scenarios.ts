/**
 * Llaves Bre-B "mágicas" para forzar resultados en el simulador.
 * Solo existen acá: con Mural real son llaves inexistentes.
 */
export const MAGIC_KEYS = {
  /** validateRecipientKey devuelve `valid: false`. */
  invalid: '@sim-invalid',
  /** El payout fiat termina en `failed` (estado deprecado por Mural, pero todavía documentado). */
  fail: '@sim-fail',
  /** El payout fiat pasa a `refundInProgress` y luego `refunded`; los USDC vuelven a la cuenta. */
  refund: '@sim-refund',
  /** El payout fiat queda `on-hold`. */
  hold: '@sim-hold',
  /**
   * El payout fiat llega a `completed`.
   * NO es comportamiento real del sandbox (ahí queda en `pending` para siempre): solo sirve para probar la UI.
   */
  complete: '@sim-complete',
} as const;

/** Resultado final del payout fiat según la llave. Por defecto: `pending` para siempre, como el sandbox real. */
export type FiatOutcome = 'pending' | 'fail' | 'refund' | 'hold' | 'complete';

export function outcomeForKey(keyValue: string | undefined): FiatOutcome {
  switch (keyValue?.trim().toLowerCase()) {
    case MAGIC_KEYS.fail:
      return 'fail';
    case MAGIC_KEYS.refund:
      return 'refund';
    case MAGIC_KEYS.hold:
      return 'hold';
    case MAGIC_KEYS.complete:
      return 'complete';
    default:
      return 'pending';
  }
}
