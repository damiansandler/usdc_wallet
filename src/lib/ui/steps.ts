/**
 * Pasos que ve el usuario mientras se mueve su plata (spec 006, regla 6): siempre 3, en palabras simples,
 * aunque por dentro la operación tenga más pasos técnicos. Sin React, para poder probarlo.
 */

export type UserStepState = 'done' | 'active' | 'todo' | 'failed';
export type UserStep = { label: string; state: UserStepState };

/** Estados del retiro a Colombia (API `/api/withdrawals`). */
export type CashStatus = 'quoted' | 'payout_created' | 'awaiting_deposit' | 'deposit_confirmed' | 'executed_pending' | 'completed' | 'failed';
/** Paso técnico donde se cortó un retiro fallido (lo informa el servidor). */
export type CashFailedStep = 'payout' | 'deposit' | 'confirmed' | 'executed' | 'sent' | null;

// [hecho, en curso, pendiente] para cada paso del usuario.
const CASH: [string, string, string][] = [
  ['Dollars sent', 'Sending your dollars', 'Send your dollars'],
  ['Converted to pesos', 'Converting to pesos', 'Convert to pesos'],
  ['Delivered via Bre-B', 'Sending via Bre-B', 'Deliver via Bre-B'],
];

/** Paso del usuario en curso según el estado técnico (3 = todo hecho). */
function cashIndex(status: CashStatus): number {
  if (status === 'completed') return 3;
  if (status === 'executed_pending') return 2;
  if (status === 'deposit_confirmed') return 1;
  return 0; // creando el pago, esperando o confirmando el depósito
}

/** Paso del usuario donde falló: el pago, el envío y la confirmación del depósito son "enviar tus dólares". */
function cashFailedIndex(step: CashFailedStep): number {
  if (step === 'sent') return 2;
  if (step === 'executed') return 1;
  return 0;
}

export function cashSteps(status: CashStatus, failedStep: CashFailedStep): UserStep[] {
  const failed = status === 'failed';
  const at = failed ? cashFailedIndex(failedStep) : cashIndex(status);
  return CASH.map(([done, active, todo], i) => {
    if (i < at) return { label: done, state: 'done' };
    if (i === at) return failed ? { label: active, state: 'failed' } : { label: active, state: 'active' };
    return { label: todo, state: 'todo' };
  });
}
