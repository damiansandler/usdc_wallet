import 'server-only';
import { randomUUID } from 'node:crypto';
import { withAdvisoryLock, withAdvisoryTryLock } from '@/server/db';
import { logEvent } from '@/server/logs';
import type { Address, Hash, Hex } from 'viem';
import { AmountError, onchainUnitsToUsdc, toScaled, usdcToOnchainUnits, fromScaled } from '@/server/offramp/amounts';
import {
  AgreementRequiredError,
  AmountBelowMinimumError,
  InsufficientFundsError,
  InvalidPayoutStateError,
  OffRampError,
  ProviderUnavailableError,
  SupportingDetailsRequiredError,
} from '@/server/offramp/errors';
import type { OffRampProvider, Recipient, SimulatedOffRampProvider } from '@/server/offramp/types';
import type { SendResult } from '@/server/treasury';
import { isCertainRejection } from '@/server/tx-rejection';
import { isValidAuthorizationSignature, newAuthorization, typedDataFor, type TransferAuthorization } from './deposit';
import { outcomeFromPayout, TERMINAL } from './status';
import { findByClientKey, getWithdrawal, insertWithdrawal, listWithdrawals, updateWithdrawal, type Withdrawal } from './store';

export class WithdrawalError extends Error {
  constructor(
    public readonly code:
      | 'invalid_request'
      | 'idempotency_conflict'
      | 'invalid_amount'
      | 'invalid_key'
      | 'quote_unavailable'
      | 'below_minimum'
      | 'insufficient_balance'
      | 'provider_rejected'
      | 'not_found'
      | 'invalid_state'
      | 'authorization_expired'
      | 'invalid_signature'
      | 'deposit_rejected',
    message: string,
    public readonly httpStatus = 400,
  ) {
    super(message);
  }
}

export type WithdrawalDeps = {
  provider: OffRampProvider;
  chain: {
    usdcBalanceOf(address: Address): Promise<bigint>;
    submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
    /** true si el contrato ya consumió esa autorización (o fue cancelada). */
    authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean>;
  };
  /** Solo testnet: el sandbox nunca completa el fiat, así que "pending" se muestra como enviado. */
  pendingIsSuccess: boolean;
  /** Validez de la firma del depósito. */
  authorizationTtlSeconds: number;
  now: () => number;
};

export type SessionUser = { id: string; email: string | null; walletAddress: Address };

// Un depósito que no aparece en la red se da por descartado recién cuando su autorización venció (más un
// margen por relojes y bloques) y el contrato confirma que no se usó: antes todavía puede minarse, y
// decir "no se movió nada" invita al usuario a mandar la plata dos veces (ADR 0009).
const DROP_MARGIN_MS = 2 * 60 * 1000;
// An authorization about to expire isn't broadcast: it would revert and the treasury would pay the gas.
const MIN_VALIDITY_MS = 60 * 1000;

// --------------------------------------------------------------------------- inicio

/**
 * Valida destinatario y monto, cotiza y crea el payout en el proveedor (sin ejecutar).
 * Devuelve la autorización EIP-3009 que el usuario debe firmar para depositar.
 * The same `idempotencyKey` returns the same cash-out (double tap, lost response): without it, pressing
 * Confirm again would send the money twice.
 */
export async function startWithdrawal(
  user: SessionUser,
  input: { amountUsdc: string; keyValue: string; idempotencyKey: string },
  deps: WithdrawalDeps,
) {
  const amountUsdc = normalizeAmount(input.amountUsdc);
  const keyValue = input.keyValue.trim();
  const clientKey = input.idempotencyKey.trim();
  if (!clientKey || clientKey.length > 100) throw new WithdrawalError('invalid_request', 'idempotencyKey is required');

  return withAdvisoryLock(`withdrawal-start:${user.id}:${clientKey}`, async () => {
    const previous = await findByClientKey(user.id, clientKey);
    if (!previous) return authorizeDeposit(await quoteWithdrawal(user, { amountUsdc, keyValue, clientKey }, deps), deps);
    if (previous.amountUsdc !== amountUsdc || previous.keyValue !== keyValue) {
      throw new WithdrawalError('idempotency_conflict', 'This transfer was already started with different details', 409);
    }
    const w = await advanceWithdrawal(previous.id, deps);
    if (w.authorization) return { withdrawal: w, typedData: typedDataFor(w.authorization) };
    if (w.status === 'failed') throw new WithdrawalError('provider_rejected', w.failureReason ?? 'The transfer could not be started.', 422);
    return authorizeDeposit(w, deps); // the first attempt was cut off before the payout was saved
  });
}

/** Validates the recipient, the amount and the balance, and stores the quoted cash-out. */
async function quoteWithdrawal(
  user: SessionUser,
  { amountUsdc, keyValue, clientKey }: { amountUsdc: string; keyValue: string; clientKey: string },
  deps: WithdrawalDeps,
): Promise<Withdrawal> {
  const key = await deps.provider.validateRecipientKey(keyValue);
  if (!key.valid) throw new WithdrawalError('invalid_key', 'The Bre-B key was not found');
  // Bre-B no le pide datos al usuario: el destinatario es el titular registrado de la llave.
  const recipient = recipientFromHolder(key.holderName);

  const quote = await deps.provider.getQuote({ amountUsdc, rail: 'bre-b' });
  if (!quote.ok) throw new WithdrawalError('quote_unavailable', quote.message, 503);
  if (quote.minAmountUsdc && toScaled(amountUsdc, 6) < toScaled(quote.minAmountUsdc, 6)) {
    throw new WithdrawalError('below_minimum', `The minimum is ${quote.minAmountUsdc} USDC`);
  }

  const balance = await deps.chain.usdcBalanceOf(user.walletAddress);
  if (balance < usdcToOnchainUnits(amountUsdc)) {
    throw new WithdrawalError('insufficient_balance', `Your balance is ${onchainUnitsToUsdc(balance)} USDC`);
  }

  const account = await deps.provider.getAccount();
  const now = deps.now();
  const withdrawal: Withdrawal = {
    id: randomUUID(),
    userId: user.id,
    email: user.email,
    walletAddress: user.walletAddress,
    amountUsdc,
    rail: 'bre-b',
    keyValue,
    holderName: key.holderName,
    recipient,
    quote,
    status: 'quoted',
    providerPayoutId: null,
    idempotencyKey: randomUUID(),
    clientKey,
    depositAddress: account.walletAddress,
    authorization: null,
    depositTxHash: null,
    depositSubmittedAt: null,
    depositCredited: false,
    providerBalanceBefore: null,
    fiatStatus: null,
    copAmount: null,
    exchangeRate: null,
    sandbox: false,
    notice: null,
    failureReason: null,
    createdAt: now,
    updatedAt: now,
  };
  await insertWithdrawal(withdrawal);
  return withdrawal;
}

/** Creates the payout at the provider and the authorization the user has to sign. */
async function authorizeDeposit(withdrawal: Withdrawal, deps: WithdrawalDeps) {
  // El payout se crea antes del depósito: si el proveedor lo rechaza, el usuario no movió fondos.
  let payout;
  try {
    payout = await deps.provider.createPayout({
      idempotencyKey: withdrawal.idempotencyKey,
      amountUsdc: withdrawal.amountUsdc,
      recipient: withdrawal.recipient,
      destination: { rail: 'bre-b', keyValue: withdrawal.keyValue },
      reference: withdrawal.id,
    });
  } catch (e) {
    const reason = providerErrorMessage(e);
    await updateWithdrawal(withdrawal.id, { status: 'failed', failureReason: reason });
    throw new WithdrawalError('provider_rejected', reason, 422);
  }

  const authorization = newAuthorization({
    from: withdrawal.walletAddress as Address,
    to: withdrawal.depositAddress as Address,
    valueUnits: usdcToOnchainUnits(withdrawal.amountUsdc),
    ttlSeconds: deps.authorizationTtlSeconds,
    nowMs: deps.now(),
  });
  const updated = await updateWithdrawal(withdrawal.id, {
    status: 'payout_created',
    providerPayoutId: payout.id,
    authorization,
    exchangeRate: payout.payouts[0]?.exchangeRate ?? null,
    copAmount: payout.payouts[0]?.copAmount ?? null,
  });
  return { withdrawal: updated, typedData: typedDataFor(authorization) };
}

// --------------------------------------------------------------------------- depósito

/** Recibe la firma del usuario, la verifica y la envía a la red desde la tesorería. */
export async function submitDeposit(user: SessionUser, id: string, signature: Hex, deps: WithdrawalDeps) {
  return withLock(id, async () => {
    const w = await getOwned(user, id);
    if (w.status !== 'payout_created' || !w.authorization) {
      throw new WithdrawalError('invalid_state', `This withdrawal is ${w.status.replace(/_/g, ' ')}`, 409);
    }
    if (Number(w.authorization.validBefore) * 1000 - MIN_VALIDITY_MS <= deps.now()) {
      await updateWithdrawal(id, { status: 'failed', failureReason: 'The deposit authorization expired before it was signed' });
      throw new WithdrawalError('authorization_expired', 'The authorization expired. Start a new withdrawal.', 410);
    }
    if (!(await isValidAuthorizationSignature(w.authorization, signature))) {
      throw new WithdrawalError('invalid_signature', 'The signature does not match your wallet');
    }

    const before = await deps.provider.getAccount();
    await updateWithdrawal(id, { providerBalanceBefore: before.balanceUsdc });

    const result = await deps.chain.submitAuthorization(w.authorization, signature, async (hash) => {
      // Igual que el faucet: el hash se guarda antes de transmitir.
      await updateWithdrawal(id, { status: 'awaiting_deposit', depositTxHash: hash, depositSubmittedAt: deps.now() });
    });
    await logEvent('withdrawals', { event: 'deposit', withdrawalId: id, state: result.state, hash: result.hash, error: 'error' in result ? result.error : undefined });
    if (result.state === 'rejected' && (!result.hash || isCertainRejection(result.error))) {
      // Con certeza no salió nada. El motivo va a la pantalla: el texto del nodo queda en el log.
      await updateWithdrawal(id, { status: 'failed', depositTxHash: null, failureReason: 'The deposit could not be sent.' });
      throw new WithdrawalError('deposit_rejected', 'The deposit could not be sent. No funds were moved.', 502);
    }
    // Transmitido, o sin certeza de que no salió: queda esperando y lo decide la red.
    return advanceLocked(id, deps);
  });
}

// --------------------------------------------------------------------------- avance

/** Avanza un retiro todo lo posible según el estado de la red y del proveedor. Idempotente. */
export function advanceWithdrawal(id: string, deps: WithdrawalDeps): Promise<Withdrawal> {
  return withLock(id, () => advanceLocked(id, deps));
}

async function advanceLocked(id: string, deps: WithdrawalDeps): Promise<Withdrawal> {
  let w = (await getWithdrawal(id))!;
  for (let i = 0; i < 5 && !TERMINAL.includes(w.status); i++) {
    const next = await step(w, deps);
    if (next.status === w.status && next.notice === w.notice && next.fiatStatus === w.fiatStatus) return next;
    w = next;
  }
  return w;
}

async function step(w: Withdrawal, deps: WithdrawalDeps): Promise<Withdrawal> {
  switch (w.status) {
    case 'quoted':
    case 'payout_created': {
      // Never signed, so nothing was broadcast (the status changes before that). Closing it keeps abandoned
      // cash-outs from being checked on every read forever.
      const expiresAt = w.authorization ? Number(w.authorization.validBefore) * 1000 : w.createdAt + deps.authorizationTtlSeconds * 1000;
      if (deps.now() < expiresAt) return w;
      return updateWithdrawal(w.id, { status: 'failed', failureReason: 'The deposit authorization expired before it was signed' });
    }

    case 'awaiting_deposit': {
      if (!w.depositTxHash) return w;
      let tx;
      try {
        tx = await deps.chain.txStatus(w.depositTxHash as Hash);
      } catch {
        return w; // RPC caído: se reintenta en la próxima consulta
      }
      if (tx === 'reverted') return updateWithdrawal(w.id, { status: 'failed', failureReason: 'The deposit transaction reverted. No funds were moved.' });
      const auth = w.authorization!;
      if (tx === 'not_found' && deps.now() > Number(auth.validBefore) * 1000 + DROP_MARGIN_MS) {
        let used: boolean;
        try {
          used = await deps.chain.authorizationUsed(auth.from, auth.nonce);
        } catch {
          return w; // sin poder confirmarlo, sigue esperando
        }
        if (!used) return updateWithdrawal(w.id, { status: 'failed', failureReason: 'The deposit transaction was dropped by the network. No funds were moved.' });
        tx = 'confirmed'; // autorización usada: los dólares salieron, aunque este nodo no vea la transacción
      }
      if (tx !== 'confirmed') return w;

      // En el simulador, el depósito on-chain se "acredita" en la cuenta simulada.
      if (isSimulated(deps.provider) && !w.depositCredited) {
        await deps.provider.simulateDeposit(w.amountUsdc);
        w = await updateWithdrawal(w.id, { depositCredited: true });
      }
      // El proveedor tiene que reflejar el depósito: se compara contra el saldo de ANTES del envío,
      // no "saldo ≥ monto" (el sandbox regala 100 USDC y daría un falso positivo).
      const after = await deps.provider.getAccount();
      const credited =
        usdcToOnchainUnits(after.balanceUsdc) - usdcToOnchainUnits(w.providerBalanceBefore ?? '0') >= usdcToOnchainUnits(w.amountUsdc);
      if (!credited) return updateWithdrawal(w.id, { notice: 'Waiting for the provider to credit the deposit' });
      return updateWithdrawal(w.id, { status: 'deposit_confirmed', notice: null });
    }

    case 'deposit_confirmed': {
      try {
        const executed = await deps.provider.executePayout(w.providerPayoutId!, { rateTolerance: 'flexible' });
        return applyPayout(w, executed, deps);
      } catch (e) {
        if (e instanceof InvalidPayoutStateError) {
          // Ya estaba ejecutado (ej. dos consultas simultáneas): seguimos desde el estado real.
          return applyPayout(w, await deps.provider.getPayout(w.providerPayoutId!), deps);
        }
        if (e instanceof InsufficientFundsError) {
          return updateWithdrawal(w.id, { notice: 'Waiting for the provider balance to cover the payout' });
        }
        if (!(e instanceof OffRampError) || e instanceof ProviderUnavailableError) {
          // Timeout, 5xx or a failure of ours: the payout may have gone out. Calling it failed would ask for a
          // manual refund and pay twice (ADR 0009). The next read asks again: a payout runs only once.
          await logEvent('withdrawals', { event: 'payout_unclear', withdrawalId: w.id, error: e instanceof Error ? e.message : String(e) });
          return updateWithdrawal(w.id, { notice: 'Waiting for the provider to confirm the payout' });
        }
        return updateWithdrawal(w.id, {
          status: 'failed',
          failureReason: `${providerErrorMessage(e)} Your deposit was received; it needs a manual refund.`,
        });
      }
    }

    case 'executed_pending': {
      try {
        return applyPayout(w, await deps.provider.getPayout(w.providerPayoutId!), deps);
      } catch {
        return w;
      }
    }

    default:
      return w;
  }
}

function applyPayout(w: Withdrawal, payout: Awaited<ReturnType<OffRampProvider['getPayout']>>, deps: WithdrawalDeps) {
  const outcome = outcomeFromPayout(payout, { pendingIsSuccess: deps.pendingIsSuccess });
  const fiat = payout.payouts[0];
  return updateWithdrawal(w.id, {
    status: outcome.status,
    sandbox: outcome.sandbox,
    notice: outcome.notice,
    failureReason: outcome.failureReason,
    fiatStatus: fiat?.status ?? null,
    copAmount: fiat?.copAmount ?? w.copAmount,
    exchangeRate: fiat?.exchangeRate ?? w.exchangeRate,
  });
}

// --------------------------------------------------------------------------- consultas

export async function getUserWithdrawal(user: SessionUser, id: string, deps: WithdrawalDeps) {
  await getOwned(user, id);
  return advanceWithdrawal(id, deps);
}

export async function listUserWithdrawals(user: SessionUser, deps: WithdrawalDeps) {
  const list = await listWithdrawals(user.id);
  const updated: Withdrawal[] = [];
  // One at a time: each update holds one database connection for the lock and asks for another, so doing
  // them all at once could use up the pool. If someone else is updating one, or it fails, it's shown as stored.
  for (const w of list) {
    const next = TERMINAL.includes(w.status)
      ? w
      : await withAdvisoryTryLock(lockKey(w.id), () => advanceLocked(w.id, deps)).catch(async (e: unknown) => {
          await logEvent('withdrawals', { event: 'advance_error', withdrawalId: w.id, error: e instanceof Error ? e.message : String(e) });
          return null;
        });
    updated.push(next ?? w);
  }
  return updated;
}

// --------------------------------------------------------------------------- helpers

async function getOwned(user: SessionUser, id: string): Promise<Withdrawal> {
  const w = await getWithdrawal(id);
  if (!w || w.userId !== user.id) throw new WithdrawalError('not_found', 'Withdrawal not found', 404);
  return w;
}

/**
 * Nombre y apellido a partir del titular que devuelve la validación Bre-B.
 * El proveedor exige ambos por separado; si el titular viene en una sola palabra, se repite.
 * UNVERIFIED: cómo separa Mural nombres compuestos y si acepta este formato.
 */
export function recipientFromHolder(holderName: string): Recipient {
  const parts = holderName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: 'Bre-B', lastName: 'Holder' };
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  // Colombia: suele ser "Nombre(s) Apellido Apellido". Tomamos la primera palabra como nombre.
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

function normalizeAmount(raw: string): string {
  try {
    const cents = toScaled(String(raw ?? '').trim(), 2, 'reject');
    if (cents <= 0n) throw new AmountError('must be positive');
    return fromScaled(cents, 2);
  } catch {
    throw new WithdrawalError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  }
}

function providerErrorMessage(e: unknown): string {
  if (e instanceof AmountBelowMinimumError) return `The minimum payout is ${e.minAmountUsdc} USDC.`;
  if (e instanceof AgreementRequiredError) return 'The payout provider requires accepting its terms of service.';
  if (e instanceof SupportingDetailsRequiredError) return 'The payout provider requires supporting documents for this payout.';
  if (e instanceof InsufficientFundsError) return 'The payout provider account has insufficient funds.';
  if (e instanceof OffRampError) return e.message;
  // Error inesperado (bug o respuesta rara): el usuario ve un mensaje genérico, pero queda en el log.
  console.error('Unexpected offramp provider error', e);
  return 'The payout provider returned an unexpected error.';
}

function isSimulated(p: OffRampProvider): p is SimulatedOffRampProvider {
  return typeof (p as Partial<SimulatedOffRampProvider>).simulateDeposit === 'function';
}

/**
 * Evita que dos consultas simultáneas avancen el mismo retiro a la vez (ej. ejecutar dos veces),
 * incluso entre procesos o instancias distintas: lock de Postgres por retiro.
 */
function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  return withAdvisoryLock(lockKey(id), fn);
}

const lockKey = (id: string) => `withdrawal:${id}`;
