/**
 * Steps the user sees while their money moves (spec 006, rule 6): always 3, in plain words,
 * even if the operation has more technical steps inside. No React, so it can be tested.
 */

export type UserStepState = 'done' | 'active' | 'todo' | 'failed';
export type UserStep = { label: string; state: UserStepState };

/** Colombia withdrawal states (API `/api/withdrawals`). */
export type CashStatus = 'quoted' | 'payout_created' | 'awaiting_deposit' | 'deposit_confirmed' | 'executed_pending' | 'completed' | 'failed';
/** Technical step where a failed withdrawal stopped (reported by the server). */
export type CashFailedStep = 'payout' | 'deposit' | 'confirmed' | 'executed' | 'sent' | null;

// [done, in progress, pending] for each user step.
const CASH: [string, string, string][] = [
  ['Dollars sent', 'Sending your dollars', 'Sending your dollars'],
  ['Converted to pesos', 'Converting to pesos', 'Converting to pesos'],
  ['Delivered via Bre-B', 'Sending via Bre-B', 'Sending via Bre-B'],
];

/** User step in progress according to the technical state (3 = all done). */
function cashIndex(status: CashStatus): number {
  if (status === 'completed') return 3;
  if (status === 'executed_pending') return 2;
  if (status === 'deposit_confirmed') return 1;
  return 0; // creating the payout, waiting for or confirming the deposit
}

/** User step where it failed: the payout, the send and the deposit confirmation are "send your dollars". */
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

/** Card purchase states (API `/api/purchases`). */
export type AddStatus = 'created' | 'processing' | 'in_review' | 'paid' | 'forwarding' | 'deposited' | 'failed' | 'delayed' | 'refunded' | 'charged_back';

const ADD: [string, string, string][] = [
  ['Payment approved', 'Processing your card', 'Processing your card'],
  ['USDC received from Coinflow', 'Waiting for the USDC', 'Waiting for the USDC'],
  ['In your wallet', 'Sending to your wallet', 'Sending to your wallet'],
];

/**
 * Card purchase: card → Coinflow's USDC arrives → it is forwarded to the wallet.
 * `delayed` = already paid but the USDC didn't arrive; refund and chargeback have no steps (their own screen).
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

/** Screen pattern for each purchase state (spec 006, rule 8). */
export type Pattern = 'waiting' | 'delayed' | 'failed' | 'cancelled' | 'done';

/**
 * Card purchase → pattern. Refund and chargeback are "canceled": the card was returned or the bank
 * reversed the charge, and nothing can be claimed about a forward that was in progress.
 */
export function addPattern(status: AddStatus): Pattern {
  if (status === 'deposited') return 'done';
  if (status === 'failed') return 'failed';
  if (status === 'refunded' || status === 'charged_back') return 'cancelled';
  if (status === 'delayed' || status === 'in_review') return 'delayed';
  return 'waiting';
}

/** In-progress or finished states of a Mexico withdrawal (API `/api/mx-withdrawals`) that show steps. */
export type MxProgressStatus = 'sending' | 'processing' | 'on_hold' | 'completed';

// [finished, in progress, pending]: pending uses the same form as in progress (canvas: "Sending via Bre-B"),
// so the three steps read evenly instead of mixing past, gerund and imperative.
const MX: [string, string, string][] = [
  ['Dollars sent to Transak', 'Sending your dollars', 'Sending your dollars'],
  ['Transak processed it', 'Transak is processing', 'Transak is processing'],
  ['Pesos sent to your card', 'Sending pesos to your card', 'Sending pesos to your card'],
];

/**
 * Withdrawal to Mexico: the USDC goes to Transak → Transak processes it (or reviews it: on_hold) → pesos to the card.
 * Failed, refunded or canceled show no steps: the server's reason explains what happened to the money.
 */
export function mxSteps(status: MxProgressStatus): UserStep[] {
  const at = status === 'completed' ? 3 : status === 'sending' ? 0 : 1;
  return MX.map(([done, active, todo], i) => {
    if (i < at) return { label: done, state: 'done' };
    if (i === at) return { label: active, state: 'active' };
    return { label: todo, state: 'todo' };
  });
}
