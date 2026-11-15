import 'server-only';
import { randomUUID } from 'node:crypto';
import { getAddress, type Address, type Hash, type Hex } from 'viem';
import { withAdvisoryLock, withTransaction } from '@/server/db';
import { logEvent } from '@/server/logs';
import { toScaled } from '@/server/offramp/amounts';
import type { SendResult } from '@/server/treasury';
import { isValidAuthorizationSignature, newAuthorization, typedDataFor, type TransferAuthorization } from '@/server/withdrawals/deposit';
import {
  activeOfUser,
  findByKey,
  getMxWithdrawal,
  hasDeliveredBefore,
  inProgress,
  insertMxWithdrawal,
  listSent,
  transition,
  usageOf,
  type CancelReason,
  type MxWithdrawal,
} from './store';
import { MxProviderError, type MxDetails, type MxOrder, type MxProvider, type MxQuote } from './types';

/**
 * Withdraw → México (specs/003-cash-out-mexico-transak). El usuario vende sus USDC con Transak y cobra
 * pesos en su propia tarjeta. La app elige y valida el monto, abre el widget de Transak con el monto
 * bloqueado, lee la orden en el servidor, y el usuario firma una autorización EIP-3009 que la
 * tesorería transmite (paga el gas). Con el puente de testnet (ADR 0011) el USDC va a la tesorería y la
 * tesorería manda TRNSK a Transak.
 */

export class MxError extends Error {
  constructor(
    public readonly code:
      | 'invalid_request'
      | 'invalid_amount'
      | 'below_minimum'
      | 'insufficient_balance'
      | 'daily_limit'
      | 'withdrawal_in_progress'
      | 'invalid_details'
      | 'idempotency_conflict'
      | 'not_found'
      | 'invalid_state'
      | 'order_mismatch'
      | 'authorization_expired'
      | 'invalid_signature'
      | 'balance_unavailable'
      | 'unavailable',
    message: string,
    public readonly httpStatus = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export type MxUser = { id: string; email: string | null; walletAddress: Address };

export type MxDeps = {
  provider: MxProvider;
  chain: {
    usdcBalanceOf(address: Address): Promise<bigint>;
    submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
    authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean>;
    treasuryAddress(): Address;
    polBalance(): Promise<bigint>;
    testTokenBalance(): Promise<bigint>;
    sendTestToken(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
  };
  /** Puente de testnet (ADR 0011). */
  bridge: () => boolean;
  /** Unidades on-chain (6 decimales). */
  limits: () => { min: bigint; maxPerDay: bigint };
  authorizationTtlSeconds: number;
  /** Cuánto puede quedar un retiro en `created` (Transak abierto sin confirmar) antes de vencer. */
  createdTtlMs: number;
  /**
   * Solo testnet con el puente (PM, 2026-11-14): Transak staging no detecta depósitos de TRNSK. Si nuestro
   * TRNSK ya está confirmado en la dirección de la orden y Transak sigue "esperando pago" pasado este
   * tiempo, el retiro se da por completado con los montos de la cotización. Nunca aplica sin el puente.
   */
  testnetAssumePaidMs?: number | null;
  now: () => number;
};

// La tesorería necesita POL para el gas (envío del usuario y, en testnet, el TRNSK). 0.01 POL alcanza
// para varias transacciones en Amoy.
const MIN_POL = 10n ** 16n;
// USDC (6 decimales) → TRNSK (18 decimales): mismo monto, exacto.
const TO_TEST_TOKEN = 10n ** 12n;
// Igual que en los envíos de USDC (ADR 0009): un depósito que no aparece se da por descartado recién
// cuando su autorización venció (más un margen) y el contrato confirma que el nonce no se usó.
const DROP_MARGIN_MS = 2 * 60 * 1000;
const MIN_VALIDITY_MS = 60 * 1000;
// Una transacción de TRNSK que no aparece después de esto se avisa al admin (nunca se reenvía sola:
// podría seguir en el mempool y minarse después, y Transak recibiría el doble).
const BRIDGE_STUCK_MS = 10 * 60 * 1000;
const DETERMINISTIC_REJECTION = /insufficient funds|intrinsic gas|exceeds block gas limit|execution reverted|invalid signature|invalid sender/i;

/** Marca de un retiro completado por la regla de testnet (Transak staging no detectó el pago). */
export const ASSUMED_PAID_TESTNET = 'assumed_paid_testnet';

const UNAVAILABLE = 'Withdrawals are temporarily unavailable. Try again in a few minutes.';
const SLOW = 'Your withdrawal is taking longer than usual. It is still on its way — no need to do anything.';
const ON_HOLD = 'Transak is reviewing the payout to your card. This can take a while; this screen will update.';
const FAILED_AFTER_DEPOSIT = "Transak couldn't complete the order. Your USDC was delivered to Transak; if it doesn't come back to your wallet, contact support with the order number.";
const CLOSED_BEFORE_BRIDGE = 'Transak closed the order before your USDC reached it. Your USDC is safe; contact support to get it back.';
const CLOSED_AFTER_DEPOSIT = 'Transak closed the order after receiving your USDC. Contact support with the order number.';

// --------------------------------------------------------------------------- datos personales

export const MX_STATES = [
  'Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua', 'Ciudad de México',
  'Coahuila', 'Colima', 'Durango', 'Estado de México', 'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco', 'Michoacán',
  'Morelos', 'Nayarit', 'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro', 'Quintana Roo', 'San Luis Potosí', 'Sinaloa',
  'Sonora', 'Tabasco', 'Tamaulipas', 'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas',
];

/** Valida los datos para Transak. Los errores nombran campos, nunca repiten los valores. */
export function validateDetails(raw: unknown, now: number): MxDetails {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (k: string, max: number) => (typeof d[k] === 'string' ? (d[k] as string).trim().replace(/\s+/g, ' ').slice(0, max + 1) : '');
  const out = {
    firstName: text('firstName', 60),
    lastName: text('lastName', 60),
    mobile: text('mobile', 20).replace(/\D/g, ''),
    dob: text('dob', 10),
    addressLine1: text('addressLine1', 120),
    addressLine2: text('addressLine2', 120),
    city: text('city', 60),
    state: text('state', 40),
    postCode: text('postCode', 5),
  };
  const fields: Record<string, string> = {};
  if (!out.firstName || out.firstName.length > 60) fields.firstName = 'Enter your first name (as on your ID)';
  if (!out.lastName || out.lastName.length > 60) fields.lastName = 'Enter your last name (as on your ID)';
  if (!/^\d{10}$/.test(out.mobile)) fields.mobile = '10 digits, e.g. 33 1234 5678';
  if (!isRealDate(out.dob)) fields.dob = 'Enter your date of birth';
  else if (!isAdult(out.dob, now)) fields.dob = 'You must be 18 or older';
  if (!out.addressLine1 || out.addressLine1.length > 120) fields.addressLine1 = 'Enter your street and number';
  if (out.addressLine2.length > 120) fields.addressLine2 = 'Too long';
  if (!out.city || out.city.length > 60) fields.city = 'Enter your city';
  if (!MX_STATES.includes(out.state)) fields.state = 'Choose your state';
  if (!/^\d{5}$/.test(out.postCode)) fields.postCode = '5 digits';
  if (Object.keys(fields).length) throw new MxError('invalid_details', 'Please fix the highlighted fields', 400, { fields });
  return { ...out, addressLine2: out.addressLine2 || undefined };
}

/** YYYY-MM-DD que existe en el calendario (2023-02-31 no). */
function isRealDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function isAdult(dob: string, now: number) {
  const [y, m, day] = dob.split('-').map(Number);
  const today = new Date(now);
  const age = today.getUTCFullYear() - y - (today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < day) ? 1 : 0);
  return age >= 18 && age < 120;
}

// --------------------------------------------------------------------------- cotización

/** Valida el monto (mínimo, máximo de 24 h, saldo) y cotiza con Transak. */
export async function quoteWithdrawal(user: MxUser, amountUsdc: string, deps: MxDeps): Promise<{ quote: MxQuote; remaining: bigint }> {
  const amount = parseAmount(amountUsdc);
  const remaining = await checkAmount(user, amount, deps);
  return { quote: await providerCall(() => deps.provider.quote(amount)), remaining };
}

async function checkAmount(user: MxUser, amount: bigint, deps: MxDeps): Promise<bigint> {
  const { min, maxPerDay } = deps.limits();
  if (amount < min) throw new MxError('below_minimum', `The minimum withdrawal is ${fmt(min)} USDC`);
  const used = await withTransaction((tx) => usageOf(tx, user.id, deps.now()));
  const remaining = maxPerDay > used ? maxPerDay - used : 0n;
  if (amount > remaining) {
    throw new MxError(
      'daily_limit',
      remaining > 0n ? `You can withdraw up to ${fmt(remaining)} USDC more in the next 24 h` : `You reached the limit of ${fmt(maxPerDay)} USDC in 24 h`,
      429,
      { remainingUsdc: fmt(remaining) },
    );
  }
  const balance = await readBalance(user, deps);
  if (balance < amount) throw new MxError('insufficient_balance', `You only have ${fmt(balance)} USDC`, 422, { balanceUsdc: fmt(balance) });
  return remaining;
}

// --------------------------------------------------------------------------- inicio

/**
 * Reserva el retiro y abre la sesión del widget de Transak con el monto bloqueado. Los datos
 * personales se pasan a Transak y no se guardan. Un retiro anterior que quedó en `created` (Transak
 * abierto sin confirmar) se cancela; cualquier otro en curso bloquea.
 */
export async function startWithdrawal(
  user: MxUser,
  input: { amountUsdc: string; idempotencyKey: string; details?: unknown; userIp: string },
  deps: MxDeps,
): Promise<{ withdrawal: MxWithdrawal; widgetUrl: string }> {
  const amount = parseAmount(input.amountUsdc);
  const key = String(input.idempotencyKey ?? '').trim();
  if (!key || key.length > 100) throw new MxError('invalid_request', 'idempotencyKey is required');

  const previous = await withTransaction((tx) => findByKey(tx, user.id, key));
  if (previous) {
    if (previous.amount !== amount) throw new MxError('idempotency_conflict', 'This withdrawal was already started with a different amount', 409);
    if (previous.status !== 'created') throw new MxError('invalid_state', 'This withdrawal already moved on', 409);
  }

  const needsDetails = !(await hasDeliveredBefore(user.id));
  const details = input.details !== undefined && input.details !== null ? validateDetails(input.details, deps.now()) : null;
  if (needsDetails && !details) throw new MxError('invalid_details', 'Your details are needed the first time', 400, { fields: {} });

  let withdrawal = previous;
  if (!withdrawal) {
    // Lo que ya está en curso se actualiza primero: un retiro vencido no tiene que bloquear.
    await reconcileMxWithdrawals(user.id, deps);
    await checkAmount(user, amount, deps);
    await ensureTreasuryReady(amount, deps);
    const id = randomUUID();
    withdrawal = await withTransaction(async (tx) => {
      // Chequeo de límite, de "uno a la vez" y reserva juntos, con lock por usuario.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`mx-withdrawal-start:${user.id}`]);
      const existing = await findByKey(tx, user.id, key);
      if (existing) return existing;
      const active = await activeOfUser(tx, user.id);
      if (active?.status === 'created') {
        await tx.query(`UPDATE mx_withdrawals SET status = 'cancelled', cancel_reason = 'closed', updated_at = $2 WHERE id = $1 AND status = 'created'`, [active.id, new Date(deps.now())]);
      } else if (active) {
        throw new MxError('withdrawal_in_progress', 'You already have a withdrawal in progress', 409, { id: active.id });
      }
      const { maxPerDay } = deps.limits();
      const used = await usageOf(tx, user.id, deps.now());
      if (used + amount > maxPerDay) throw new MxError('daily_limit', `You can withdraw up to ${fmt(maxPerDay > used ? maxPerDay - used : 0n)} USDC more in the next 24 h`, 429);
      await insertMxWithdrawal(tx, { id, userId: user.id, userWallet: user.walletAddress, amount, idempotencyKey: key, bridge: deps.bridge(), now: deps.now() });
      return (await findByKey(tx, user.id, key))!;
    });
  }

  let widgetUrl: string;
  try {
    widgetUrl = await deps.provider.createWidgetUrl({
      withdrawalId: withdrawal.id,
      userId: user.id,
      email: user.email,
      amountUnits: amount,
      details,
      userIp: input.userIp,
    });
  } catch (e) {
    // Sin pantalla de Transak no hay retiro: se libera (no cuenta para el límite ni bloquea).
    await transition(withdrawal.id, 'created', { status: 'cancelled', failureReason: 'Transak was unavailable' }, deps.now());
    throw toMxError(e);
  }
  return { withdrawal, widgetUrl };
}

// --------------------------------------------------------------------------- orden de Transak

/**
 * El navegador avisa qué orden confirmó el usuario en Transak. El servidor la lee de Transak y solo la
 * acepta si coincide exactamente con el retiro. El destino de la autorización sale de esa orden (o de
 * la tesorería, con el puente de testnet): nunca del navegador.
 */
export async function attachOrder(user: MxUser, id: string, orderId: string, deps: MxDeps): Promise<{ withdrawal: MxWithdrawal; typedData: ReturnType<typeof typedDataFor> }> {
  const w = await owned(user, id);
  const cleanId = String(orderId ?? '').trim();
  if (!cleanId || cleanId.length > 100) throw new MxError('invalid_request', 'orderId is required');
  if (w.status === 'awaiting_signature' && w.transakOrderId === cleanId && w.authorization) {
    return { withdrawal: w, typedData: typedDataFor(w.authorization) };
  }
  if (w.status !== 'created') throw new MxError('invalid_state', 'This withdrawal is not waiting for a Transak order', 409);

  let order: MxOrder;
  try {
    order = await deps.provider.getOrder(cleanId);
  } catch (e) {
    if (e instanceof MxProviderError && e.kind !== 'unavailable') throw mismatch();
    throw toMxError(e);
  }
  const checks = {
    sell: order.isSell,
    reference: order.reference === w.id,
    amount: order.cryptoUnits === w.amount,
    crypto: order.crypto === 'USDC',
    network: order.network === 'polygon',
    fiat: order.fiat === 'MXN',
    status: order.status === 'awaiting_payment',
    depositAddress: order.depositAddress !== null,
  };
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  if (failed.length) {
    // Solo nombres de controles y valores no personales, para diagnosticar.
    await logEvent('mx-withdrawals', { event: 'order_mismatch', withdrawal: w.id, failed, orderStatus: order.status, network: order.network, crypto: order.crypto, fiat: order.fiat, hasReference: order.reference !== null });
    throw mismatch();
  }

  await ensureTreasuryReady(w.amount, deps, w.bridge);
  const to = w.bridge ? deps.chain.treasuryAddress() : getAddress(order.depositAddress!);
  const authorization = newAuthorization({ from: w.userWallet as Address, to, valueUnits: w.amount, ttlSeconds: deps.authorizationTtlSeconds, nowMs: deps.now() });
  let next: MxWithdrawal | null;
  try {
    next = await transition(
      w.id,
      'created',
      {
        status: 'awaiting_signature',
        transakOrderId: cleanId,
        depositAddress: getAddress(order.depositAddress!),
        authorization,
        authExpiresAt: Number(authorization.validBefore) * 1000,
        quoteRate: order.rateMxn,
        quoteFeeCents: order.feeCents,
        quoteReceiveCents: order.receiveCents,
        providerStatus: order.status,
      },
      deps.now(),
    );
  } catch {
    // Índice único: esa orden ya pertenece a otro retiro.
    throw mismatch();
  }
  if (!next) {
    const current = (await getMxWithdrawal(w.id))!;
    if (current.status === 'awaiting_signature' && current.transakOrderId === cleanId && current.authorization) {
      return { withdrawal: current, typedData: typedDataFor(current.authorization) };
    }
    throw new MxError('invalid_state', 'This withdrawal is not waiting for a Transak order', 409);
  }
  return { withdrawal: next, typedData: typedDataFor(authorization) };
}

const mismatch = () => new MxError('order_mismatch', "The Transak order doesn't match this withdrawal. Nothing was moved.", 422);

// --------------------------------------------------------------------------- firma y envío

/** Recibe la firma y la tesorería transmite el envío del usuario. Repetirlo no transmite dos veces. */
export async function submitWithdrawal(user: MxUser, id: string, signature: Hex, deps: MxDeps): Promise<MxWithdrawal> {
  await owned(user, id);
  return withAdvisoryLock(`mx-withdrawal:${id}`, async () => {
    const w = (await getMxWithdrawal(id))!;
    if (w.status !== 'awaiting_signature') {
      if (w.depositTxHash) return advanceLocked(w, deps);
      throw new MxError('invalid_state', 'This withdrawal is not waiting for a signature', 409);
    }
    const auth = w.authorization!;
    if ((w.authExpiresAt ?? 0) - MIN_VALIDITY_MS <= deps.now()) {
      await transition(w.id, 'awaiting_signature', { status: 'cancelled', cancelReason: 'expired' }, deps.now());
      throw new MxError('authorization_expired', 'The withdrawal expired. Start a new one. Nothing was moved.', 410);
    }
    if (!(await isValidAuthorizationSignature(auth, signature))) throw new MxError('invalid_signature', 'The signature does not match your wallet');

    const balance = await readBalance(user, deps);
    if (balance < w.amount) throw new MxError('insufficient_balance', 'Insufficient balance: your balance changed since you started. Nothing was moved.', 422, { balanceUsdc: fmt(balance) });
    await ensureTreasuryReady(w.amount, deps, w.bridge);
    // La orden de Transak puede haber vencido mientras el usuario firmaba.
    const order = await providerCall(() => deps.provider.getOrder(w.transakOrderId!));
    if (order.status !== 'awaiting_payment') {
      await transition(w.id, 'awaiting_signature', { status: 'cancelled', cancelReason: 'expired', providerStatus: order.status }, deps.now());
      throw new MxError('authorization_expired', 'Transak closed this order. Start a new withdrawal. Nothing was moved.', 410);
    }

    let result: SendResult;
    try {
      result = await deps.chain.submitAuthorization(auth, signature, async (hash) => {
        // El hash se guarda ANTES de transmitir; si el retiro cambió (por ejemplo, se canceló), se aborta.
        const saved = await transition(w.id, 'awaiting_signature', { status: 'sending', depositTxHash: hash, depositSubmittedAt: deps.now() }, deps.now());
        if (!saved) throw new Error(`Withdrawal ${w.id} is no longer awaiting signature`);
      });
    } catch (e) {
      const current = (await getMxWithdrawal(w.id))!;
      if (current.status !== 'awaiting_signature') {
        if (current.depositTxHash) return current;
        throw new MxError('invalid_state', 'This withdrawal is not waiting for a signature', 409);
      }
      throw e;
    }
    if (result.state === 'rejected') {
      if (!result.hash) throw new MxError('unavailable', UNAVAILABLE, 503); // no se firmó: puede reintentar
      if (DETERMINISTIC_REJECTION.test(result.error)) {
        const reason = /insufficient funds/i.test(result.error) ? `${UNAVAILABLE.split('.')[0]}. Nothing was moved.` : 'The network rejected the transfer. No money moved.';
        return (await transition(w.id, 'sending', { status: 'failed', failureReason: reason }, deps.now())) ?? (await getMxWithdrawal(w.id))!;
      }
    }
    return advanceLocked((await getMxWithdrawal(w.id))!, deps);
  });
}

// --------------------------------------------------------------------------- avance

/** Actualiza un retiro contra la red y Transak. Idempotente; nunca lo marca fallido por demora. */
export async function advanceMxWithdrawal(id: string, deps: MxDeps): Promise<MxWithdrawal> {
  const w = await getMxWithdrawal(id);
  if (!w) throw new MxError('not_found', 'Withdrawal not found', 404);
  return advance(w, deps);
}

/** Fallido por Transak después del depósito: Transak todavía puede devolver la cripto. */
const mayBeRefunded = (w: MxWithdrawal) => w.status === 'failed' && !!w.depositTxHash && ['failed', 'cancelled', 'expired'].includes(w.providerStatus ?? '');

async function advance(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal> {
  if (!['created', 'awaiting_signature', 'sending', 'processing', 'on_hold'].includes(w.status) && !mayBeRefunded(w)) return w;
  return withAdvisoryLock(`mx-withdrawal:${w.id}`, async () => advanceLocked((await getMxWithdrawal(w.id))!, deps));
}

/** Avanza los pasos que se puedan en esta consulta. Debe correr con el lock del retiro. */
async function advanceLocked(start: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal> {
  let w = start;
  for (let i = 0; i < 4; i++) {
    const next = await step(w, deps);
    if (!next || (next.status === w.status && next.bridgeTxHash === w.bridgeTxHash)) return next ?? w;
    w = next;
  }
  return w;
}

async function step(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal | null> {
  const now = deps.now();
  const reread = async () => (await getMxWithdrawal(w.id))!;

  if (w.status === 'created') {
    if (now <= w.createdAt + deps.createdTtlMs) return w;
    return (await transition(w.id, 'created', { status: 'cancelled', cancelReason: 'expired' }, now)) ?? reread();
  }

  if (w.status === 'awaiting_signature') {
    if (now <= (w.authExpiresAt ?? 0)) return w;
    return (await transition(w.id, 'awaiting_signature', { status: 'cancelled', cancelReason: 'not_signed' }, now)) ?? reread();
  }

  if (w.status === 'sending') return sendingStep(w, deps);
  if (mayBeRefunded(w)) {
    const o = await deps.provider.getOrder(w.transakOrderId!).catch(() => null);
    if (o?.status !== 'refunded') return w;
    return (await transition(w.id, 'failed', { status: 'refunded', providerStatus: o.status }, now)) ?? reread();
  }
  // Estados finales: nada más que hacer (un estado final nunca vuelve atrás).
  if (w.status !== 'processing' && w.status !== 'on_hold') return w;

  // processing / on_hold: se consulta la orden en Transak.
  let order: MxOrder;
  try {
    order = await deps.provider.getOrder(w.transakOrderId!);
  } catch {
    return w; // Transak caído: se reintenta en la próxima consulta
  }
  const from = w.status;
  switch (order.status) {
    case 'completed':
      return (
        (await transition(
          w.id,
          from,
          {
            status: 'completed',
            finalRate: order.rateMxn,
            finalFeeCents: order.feeCents,
            finalReceiveCents: order.receiveCents,
            cardLast4: order.cardLast4,
            providerStatus: order.status,
            notice: null,
            completedAt: now,
          },
          now,
        )) ?? reread()
      );
    case 'on_hold':
      return from === 'on_hold' ? w : ((await transition(w.id, from, { status: 'on_hold', notice: ON_HOLD, providerStatus: order.status }, now)) ?? reread());
    case 'awaiting_payment':
      if (
        order.status === 'awaiting_payment' &&
        from === 'processing' &&
        w.bridge &&
        deps.bridge() &&
        w.bridgeTxHash &&
        deps.testnetAssumePaidMs &&
        now - w.updatedAt >= deps.testnetAssumePaidMs
      ) {
        await logEvent('mx-withdrawals', { event: 'assumed_paid_testnet', withdrawal: w.id });
        return (
          (await transition(
            w.id,
            'processing',
            {
              status: 'completed',
              finalRate: w.quoteRate,
              finalFeeCents: w.quoteFeeCents,
              finalReceiveCents: w.quoteReceiveCents,
              cardLast4: order.cardLast4,
              providerStatus: ASSUMED_PAID_TESTNET,
              notice: null,
              completedAt: now,
            },
            now,
          )) ?? reread()
        );
      }
    // falls through
    case 'payment_sent':
    case 'processing':
      return from === 'processing' ? w : ((await transition(w.id, from, { status: 'processing', notice: null, providerStatus: order.status }, now)) ?? reread());
    case 'failed':
      return (await transition(w.id, from, { status: 'failed', failureReason: FAILED_AFTER_DEPOSIT, providerStatus: order.status, notice: null }, now)) ?? reread();
    case 'refunded':
      return (await transition(w.id, from, { status: 'refunded', providerStatus: order.status, notice: null }, now)) ?? reread();
    case 'cancelled':
    case 'expired':
      // Después del depósito nunca es "cancelado sin mover plata" (edge 12).
      return (await transition(w.id, from, { status: 'failed', failureReason: CLOSED_AFTER_DEPOSIT, providerStatus: order.status, notice: null }, now)) ?? reread();
    default:
      return w;
  }
}

async function sendingStep(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal | null> {
  const now = deps.now();
  const reread = async () => (await getMxWithdrawal(w.id))!;
  const depositState = await deps.chain.txStatus(w.depositTxHash as Hash).catch(() => null);
  if (depositState === null || depositState === 'pending') return w;
  if (depositState === 'reverted') {
    return (await transition(w.id, 'sending', { status: 'failed', failureReason: 'The network rejected the transfer. No money moved.' }, now)) ?? reread();
  }
  if (depositState === 'not_found') {
    if (now <= (w.authExpiresAt ?? 0) + DROP_MARGIN_MS) return w;
    const used = await deps.chain.authorizationUsed(w.authorization!.from, w.authorization!.nonce).catch(() => null);
    if (used === null) return w;
    if (!used) return (await transition(w.id, 'sending', { status: 'failed', failureReason: 'The transfer was dropped by the network. No money moved.' }, now)) ?? reread();
    // Nonce usado: la autorización (destino y monto fijos) ya movió los fondos.
  }

  // El USDC del usuario llegó a destino.
  if (!w.bridge) return (await transition(w.id, 'sending', { status: 'processing', notice: null }, now)) ?? reread();
  return bridgeStep(w, deps);
}

/** Testnet (ADR 0011): la tesorería manda el mismo monto en TRNSK a la dirección de la orden, una sola vez. */
async function bridgeStep(w: MxWithdrawal, deps: MxDeps): Promise<MxWithdrawal | null> {
  const now = deps.now();
  const reread = async () => (await getMxWithdrawal(w.id))!;
  if (w.bridgeTxHash) {
    const state = await deps.chain.txStatus(w.bridgeTxHash as Hash).catch(() => null);
    if (state === 'confirmed') return (await transition(w.id, 'sending', { status: 'processing', notice: null }, now)) ?? reread();
    if (state === 'reverted') {
      // Revertida: con certeza no movió TRNSK. Se libera para reintentar en la próxima consulta.
      await logEvent('mx-withdrawals', { event: 'bridge_retry', withdrawal: w.id });
      return (await transition(w.id, 'sending', { bridgeTxHash: null, bridgeSentAt: null, notice: SLOW }, now, { bridgeTxHash: w.bridgeTxHash })) ?? reread();
    }
    if (state === 'not_found' && now - (w.bridgeSentAt ?? now) > BRIDGE_STUCK_MS) {
      // Sin certeza: queda en curso con aviso; el admin decide (runbook), nunca un reenvío automático.
      await logEvent('mx-withdrawals', { event: 'bridge_stuck', withdrawal: w.id });
      return w.notice === SLOW ? w : ((await transition(w.id, 'sending', { notice: SLOW }, now)) ?? reread());
    }
    return w;
  }

  // La orden puede haber vencido mientras tanto: no se manda TRNSK a una orden muerta.
  let order: MxOrder;
  try {
    order = await deps.provider.getOrder(w.transakOrderId!);
  } catch {
    return w; // Transak caído: se reintenta en la próxima consulta
  }
  if (order.status !== 'awaiting_payment') {
    if (order.status === 'cancelled' || order.status === 'expired' || order.status === 'failed') {
      // El USDC del usuario ya está en la tesorería (puente): se devuelve a mano (runbook).
      await logEvent('mx-withdrawals', { event: 'order_closed_before_bridge', withdrawal: w.id, order: order.status });
      return (await transition(w.id, 'sending', { status: 'failed', failureReason: CLOSED_BEFORE_BRIDGE, providerStatus: order.status, notice: null }, now)) ?? reread();
    }
    return w;
  }

  const need = w.amount * TO_TEST_TOKEN;
  const [token, pol] = await Promise.all([deps.chain.testTokenBalance().catch(() => -1n), deps.chain.polBalance().catch(() => -1n)]);
  if (token < need || pol < MIN_POL) {
    // Falta stock en la tesorería: alerta para el admin; el retiro sigue en curso, nunca falla por esto.
    await logEvent('mx-withdrawals', { event: 'treasury_short', withdrawal: w.id, testTokenOk: token >= need, polOk: pol >= MIN_POL });
    return w.notice === SLOW ? w : ((await transition(w.id, 'sending', { notice: SLOW }, now)) ?? reread());
  }
  const result = await deps.chain.sendTestToken(getAddress(w.depositAddress!), need, async (hash) => {
    // Hash guardado antes de transmitir; si otro proceso ya mandó el TRNSK, se aborta.
    const saved = await transition(w.id, 'sending', { bridgeTxHash: hash, bridgeSentAt: deps.now(), notice: null }, deps.now(), { bridgeTxHash: null });
    if (!saved) throw new Error(`Withdrawal ${w.id} bridge already sent`);
  }).catch(() => null);
  if (result?.state === 'rejected' && result.hash && DETERMINISTIC_REJECTION.test(result.error)) {
    return (await transition(w.id, 'sending', { bridgeTxHash: null, bridgeSentAt: null, notice: SLOW }, now, { bridgeTxHash: result.hash })) ?? reread();
  }
  return reread();
}

// --------------------------------------------------------------------------- consultas

/** Cancela antes de que se mueva plata (cerró Transak o eligió no firmar). */
export async function cancelWithdrawal(user: MxUser, id: string, reason: CancelReason, deps: MxDeps): Promise<MxWithdrawal> {
  const w = await owned(user, id);
  if (w.status === 'cancelled') return w;
  if (w.status !== 'created' && w.status !== 'awaiting_signature') throw new MxError('invalid_state', 'The withdrawal already started; it can no longer be cancelled', 409);
  const next = await transition(w.id, w.status, { status: 'cancelled', cancelReason: reason }, deps.now());
  if (next) return next;
  const current = (await getMxWithdrawal(w.id))!;
  if (current.status === 'cancelled') return current;
  throw new MxError('invalid_state', 'The withdrawal already started; it can no longer be cancelled', 409);
}

/** Un retiro del usuario, actualizado contra la red y Transak. */
export async function getUserMxWithdrawal(user: MxUser, id: string, deps: MxDeps): Promise<MxWithdrawal> {
  return advance(await owned(user, id), deps);
}

/** Límites, si hacen falta los datos y el retiro en curso. */
export async function mxLimits(user: MxUser, deps: MxDeps) {
  await reconcileMxWithdrawals(user.id, deps);
  const { min, maxPerDay } = deps.limits();
  const used = await withTransaction((tx) => usageOf(tx, user.id, deps.now()));
  const active = await withTransaction((tx) => activeOfUser(tx, user.id));
  return {
    min,
    maxPerDay,
    usedUsdc: used,
    remainingUsdc: maxPerDay > used ? maxPerDay - used : 0n,
    needsDetails: !(await hasDeliveredBefore(user.id)),
    active,
  };
}

/** Retiros cuyo USDC salió de la wallet (movimientos), los en curso actualizados. */
export async function listUserMxWithdrawals(userId: string, deps: MxDeps, limit = 20): Promise<MxWithdrawal[]> {
  const list = await listSent(userId, limit);
  return Promise.all(list.map((w) => advance(w, deps).catch(() => w)));
}

/** Actualiza los retiros en curso (de un usuario o de todos). Nunca lanza. */
export async function reconcileMxWithdrawals(userId: string | null, deps: MxDeps): Promise<void> {
  try {
    const list = await inProgress(userId);
    await Promise.all(list.map((w) => advance(w, deps).catch(() => w)));
  } catch {
    // base o red caídas: se reintenta en la próxima consulta
  }
}

// --------------------------------------------------------------------------- helpers

async function owned(user: MxUser, id: string): Promise<MxWithdrawal> {
  const w = await getMxWithdrawal(id);
  if (!w || w.userId !== user.id) throw new MxError('not_found', 'Withdrawal not found', 404);
  return w;
}

async function readBalance(user: MxUser, deps: MxDeps): Promise<bigint> {
  try {
    return await deps.chain.usdcBalanceOf(user.walletAddress);
  } catch {
    throw new MxError('balance_unavailable', 'Could not check your balance. Try again.', 503);
  }
}

/** La tesorería tiene POL para el gas y, con el puente, TRNSK para este monto. */
async function ensureTreasuryReady(amount: bigint, deps: MxDeps, bridge = deps.bridge()): Promise<void> {
  try {
    const pol = await deps.chain.polBalance();
    if (pol < MIN_POL) throw new Error('low gas');
    if (bridge && (await deps.chain.testTokenBalance()) < amount * TO_TEST_TOKEN) throw new Error('low test token');
  } catch (e) {
    await logEvent('mx-withdrawals', { event: 'treasury_not_ready', reason: e instanceof Error ? e.message : 'unknown' });
    throw new MxError('unavailable', UNAVAILABLE, 503);
  }
}

async function providerCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toMxError(e);
  }
}

function toMxError(e: unknown): MxError {
  if (e instanceof MxError) return e;
  if (e instanceof MxProviderError && e.kind === 'rejected') return new MxError('unavailable', "Transak can't process this withdrawal right now. Try another amount or try again later.", 503);
  return new MxError('unavailable', UNAVAILABLE, 503);
}

/** Monto positivo con hasta 2 decimales, en unidades on-chain. */
function parseAmount(raw: string): bigint {
  let cents: bigint;
  try {
    cents = toScaled(String(raw ?? '').trim(), 2, 'reject');
  } catch {
    throw new MxError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  }
  if (cents <= 0n) throw new MxError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  return cents * 10_000n;
}

export const fmt = (units: bigint) => {
  const cents = units / 10_000n;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
};
