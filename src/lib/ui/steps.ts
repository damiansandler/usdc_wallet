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
  ['Dollars sent', 'Sending your dollars', 'Sending your dollars'],
  ['Converted to pesos', 'Converting to pesos', 'Converting to pesos'],
  ['Delivered via Bre-B', 'Sending via Bre-B', 'Sending via Bre-B'],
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

/** Estados de una compra con tarjeta (API `/api/purchases`). */
export type AddStatus = 'created' | 'processing' | 'in_review' | 'paid' | 'forwarding' | 'deposited' | 'failed' | 'delayed' | 'refunded' | 'charged_back';

const ADD: [string, string, string][] = [
  ['Payment approved', 'Processing your card', 'Processing your card'],
  ['USDC received from Coinflow', 'Waiting for the USDC', 'Waiting for the USDC'],
  ['In your wallet', 'Sending to your wallet', 'Sending to your wallet'],
];

/**
 * Compra con tarjeta: tarjeta → llega el USDC de Coinflow → se reenvía a la wallet.
 * `delayed` = ya se pagó pero el USDC no llegó; reembolso y contracargo no tienen pasos (pantalla propia).
 */
export function addSteps(status: AddStatus): UserStep[] {
  const at =
    status === 'deposited' ? 3 : status === 'forwarding' ? 2 : status === 'paid' || status === 'delayed' ? 1 : 0;
  const failed = status === 'failed';
  return ADD.map(([done, active, todo], i) => {
    if (i < at) return { label: done, state: 'done' };
    if (i === at) return { label: active, state: failed ? 'failed' : 'active' };
    return { label: todo, state: 'todo' };
  });
}

/** Patrón de pantalla para cada estado de una compra (spec 006, regla 8). */
export type Pattern = 'waiting' | 'delayed' | 'failed' | 'cancelled' | 'done';

/**
 * Compra con tarjeta → patrón. Reembolso y contracargo son "cancelado": la tarjeta se devolvió o el banco
 * revirtió el cobro, y no se puede afirmar qué pasó con un reenvío que estaba en curso.
 */
export function addPattern(status: AddStatus): Pattern {
  if (status === 'deposited') return 'done';
  if (status === 'failed') return 'failed';
  if (status === 'refunded' || status === 'charged_back') return 'cancelled';
  if (status === 'delayed' || status === 'in_review') return 'delayed';
  return 'waiting';
}

/** Estados en curso o terminados de un retiro a México (API `/api/mx-withdrawals`) que muestran pasos. */
export type MxProgressStatus = 'sending' | 'processing' | 'on_hold' | 'completed';

// [terminado, en curso, pendiente]: el pendiente usa la misma forma que el en curso (lienzo: "Sending via Bre-B"),
// así los tres pasos se leen parejos en vez de mezclar pasado, gerundio e imperativo.
const MX: [string, string, string][] = [
  ['Dollars sent to Transak', 'Sending your dollars', 'Sending your dollars'],
  ['Transak processed it', 'Transak is processing', 'Transak is processing'],
  ['Pesos sent to your card', 'Sending pesos to your card', 'Sending pesos to your card'],
];

/**
 * Retiro a México: el USDC va a Transak → Transak lo procesa (o lo revisa: on_hold) → pesos a la tarjeta.
 * Fallado, reembolsado o cancelado no muestran pasos: el servidor explica en su motivo qué pasó con la plata.
 */
export function mxSteps(status: MxProgressStatus): UserStep[] {
  const at = status === 'completed' ? 3 : status === 'sending' ? 0 : 1;
  return MX.map(([done, active, todo], i) => {
    if (i < at) return { label: done, state: 'done' };
    if (i === at) return { label: active, state: 'active' };
    return { label: todo, state: 'todo' };
  });
}
