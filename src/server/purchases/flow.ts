import 'server-only';
import { config } from '@/server/config';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { parseUnits, type Address, type Hash } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { pool, withAdvisoryLock, withAdvisoryTryLock, withTransaction } from '@/server/db';
import { logEvent } from '@/server/logs';
import type { CoinflowApi } from '@/server/onramp/coinflow/api';
import { CoinflowHttpError } from '@/server/onramp/coinflow/http';
import {
  ERROR_MESSAGES,
  errorCategory,
  parseWebhook,
  stageFromPaymentStatus,
  stageFromWebhook,
  type CoinflowPayment,
  type ErrorCategory,
  type PaymentStage,
} from '@/server/onramp/coinflow/mapping';
import type { SendResult } from '@/server/treasury';
import { isCertainRejection } from '@/server/tx-rejection';
import {
  bindPaymentId,
  claimForward,
  deleteUnpaidPurchase,
  saveForwardHash,
  getPurchase,
  getPurchaseByPaymentId,
  insertPurchase,
  listUserPurchases as listStored,
  openUserPurchases,
  recordWebhookEvent,
  updatePurchase,
  usedLast24h,
  type Purchase,
  type PurchaseStatus,
} from './store';

/**
 * Add funds: compra de USDC con tarjeta vía Coinflow (specs/001-add-funds/spec.md).
 *
 * Coinflow liquida en la tesorería (la cuenta sandbox no permite liquidar en la wallet del
 * usuario) y la app reenvía exactamente el monto comprado, una sola vez, y solo después de
 * verificar en Coinflow y en la red que esos USDC llegaron.
 */

export const MIN_USDC = '5';
export const MAX_USDC_PER_DAY = '200';
/** A los 10 minutos de pagado sin depósito confirmado, la compra se muestra `delayed`. */
export const DELAY_AFTER_MS = 10 * 60 * 1000;
/**
 * Si el reenvío no aparece en la red en este tiempo, se marca para revisión manual. NO se reenvía:
 * "un RPC no la ve" no es certeza de que no salió (otro nodo puede tenerla y confirmarla).
 */
const FORWARD_UNSEEN_AFTER_MS = 10 * 60 * 1000;
/** El link de pago vence a los 30 minutos (`expiresIn`). */
export const LINK_TTL_MS = 30 * 60 * 1000;
/**
 * Una compra `created` cuenta para el tope mientras su link pudo usarse, con margen: un pago que
 * empezó a los 29 minutos puede terminar después, y `expiresIn` no está verificado en el sandbox.
 */
export const LINK_COUNTS_MS = LINK_TTL_MS + 15 * 60 * 1000;
/** Compras sin vincular: se buscan en Coinflow en cada consulta al principio, después cada tanto. */
const SEARCH_EVERY_MS = 5 * 60 * 1000;
/** Si un reenvío reservado no tiene hash después de esto, el intento anterior no transmitió. */
const UNHASHED_RELEASE_MS = 3 * 60 * 1000;
const MIN_CONFIRMATIONS = 2;

export type SessionUser = { id: string; email: string | null; walletAddress: Address };

export class PurchaseError extends Error {
  constructor(
    public code: 'invalid_amount' | 'limit' | 'not_found' | 'invalid_state' | 'payment_mismatch' | 'provider',
    message: string,
    public httpStatus: 400 | 404 | 409 | 502 = 400,
  ) {
    super(message);
  }
}

export type TransferCheck =
  | { state: 'confirmed'; amount: bigint; confirmations: number }
  | { state: 'pending' | 'not_found' | 'reverted' };

export type PurchaseDeps = {
  coinflow: CoinflowApi;
  chain: {
    treasuryAddress(): Address;
    /** USDC transferidos a `to` dentro de la transacción `hash`, con sus confirmaciones. */
    usdcTransferTo(hash: Hash, to: Address): Promise<TransferCheck>;
    sendUsdc(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
  };
  now: () => number;
};

// ============================================================================ montos

/** Valida el monto (mínimo 5, hasta 2 decimales) y lo devuelve en centavos y en unidades on-chain. */
export function parseAmount(amountUsdc: string) {
  const s = amountUsdc.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new PurchaseError('invalid_amount', 'Enter an amount with up to 2 decimals');
  const amount = parseUnits(s, USDC_DECIMALS);
  if (amount < parseUnits(MIN_USDC, USDC_DECIMALS)) throw new PurchaseError('invalid_amount', `The minimum is ${MIN_USDC} USDC`);
  // Se frena antes de abrir Coinflow: un monto que Coinflow rechaza no tiene que reservar cupo.
  const { maxPerPurchase } = config.purchases();
  if (amount > maxPerPurchase) throw new PurchaseError('invalid_amount', `The maximum per purchase is ${fmtUsdc(maxPerPurchase)} USDC`);
  // 1 centavo = 10^4 unidades de USDC (6 decimales).
  return { amount, cents: Number(amount / 10_000n) };
}

const fmtUsd = (cents: number) => (cents / 100).toFixed(2);
const fmtUsdc = (units: bigint) => {
  const cents = units / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
};

async function remainingToday(db: Parameters<typeof usedLast24h>[0], userId: string, now: number) {
  const max = parseUnits(MAX_USDC_PER_DAY, USDC_DECIMALS);
  const used = await usedLast24h(db, userId, now, LINK_COUNTS_MS);
  return used >= max ? 0n : max - used;
}

function assertWithinLimit(amount: bigint, remaining: bigint) {
  if (amount > remaining) {
    throw new PurchaseError(
      'limit',
      remaining === 0n ? `You reached the ${MAX_USDC_PER_DAY} USDC daily limit` : `You can add up to ${fmtUsdc(remaining)} USDC more today`,
    );
  }
}

/** Errores de Coinflow con mensaje propio (specs/001-add-funds/spec.md, Errores). */
function providerError(e: CoinflowHttpError) {
  if (e.status === 429) return new PurchaseError('provider', 'Too many attempts. Please wait a few minutes.', 409);
  if (e.status === 423) return new PurchaseError('provider', 'Your account has been restricted.', 409);
  if (e.status === 451) return new PurchaseError('provider', 'Additional verification is required.', 409);
  return new PurchaseError('provider', 'The card processor is not responding. Try again in a moment.', 502);
}

async function totals(deps: PurchaseDeps, cents: number, wallet: string) {
  try {
    return await deps.coinflow.getTotals({ subtotalCents: cents, wallet });
  } catch (e) {
    if (e instanceof CoinflowHttpError) throw providerError(e);
    throw e;
  }
}

export async function quotePurchase(user: SessionUser, amountUsdc: string, deps: PurchaseDeps) {
  const { amount, cents } = parseAmount(amountUsdc);
  const remaining = await remainingToday(pool(), user.id, deps.now());
  assertWithinLimit(amount, remaining);
  const t = await totals(deps, cents, user.walletAddress);
  const fees = feesFrom(t);
  return {
    amountUsdc: fmtUsdc(amount),
    fees: publicFees(fees),
    totalUsd: fmtUsd(t.totalCents),
    remainingTodayUsdc: fmtUsdc(remaining),
    maxPerPurchaseUsdc: fmtUsdc(config.purchases().maxPerPurchase),
  };
}

function feesFrom(t: Awaited<ReturnType<CoinflowApi['getTotals']>>) {
  return {
    cardCents: t.cardCents,
    chargebackProtectionCents: t.chargebackProtectionCents,
    gasCents: t.gasCents,
    networkCents: t.networkCents,
    fxCents: t.fxCents,
    totalFeesCents: t.totalCents - t.subtotalCents,
  };
}

export function publicFees(f: Purchase['fees']) {
  return {
    card: fmtUsd(f.cardCents),
    chargebackProtection: fmtUsd(f.chargebackProtectionCents),
    gas: fmtUsd(f.gasCents),
    network: fmtUsd(f.networkCents),
    fx: fmtUsd(f.fxCents),
    total: fmtUsd(f.totalFeesCents),
  };
}

// ============================================================================ inicio

/**
 * Crea la compra y el link de pago. La wallet de destino es siempre la de Privy del usuario
 * (`user.walletAddress`, leída en el servidor): no hay forma de pasarla desde el navegador.
 */
export async function startPurchase(user: SessionUser, amountUsdc: string, deps: PurchaseDeps) {
  const { amount, cents } = parseAmount(amountUsdc);
  // Chequeo previo (sin lock) para no consultar a Coinflow por un monto que no entra.
  assertWithinLimit(amount, await remainingToday(pool(), user.id, deps.now()));
  const t = await totals(deps, cents, user.walletAddress);
  if (t.subtotalCents !== cents) throw new PurchaseError('provider', 'The card processor returned an unexpected amount', 502);

  const now = deps.now();
  const purchase: Purchase = {
    id: randomUUID(),
    userId: user.id,
    email: user.email,
    walletAddress: user.walletAddress,
    amount,
    totalCents: t.totalCents,
    fees: feesFrom(t),
    status: 'created',
    coinflowPaymentId: null,
    settleTxHash: null,
    forwardStatus: 'none',
    forwardTxHash: null,
    forwardStartedAt: null,
    forwardAttempts: 0,
    failureCategory: null,
    failureMessage: null,
    notice: null,
    paidAt: null,
    depositedAt: null,
    coinflowCheckedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  // El tope se chequea y la compra se guarda bajo un lock por usuario.
  await withTransaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`purchase-limit:${user.id}`]);
    assertWithinLimit(amount, await remainingToday(tx, user.id, now));
    await insertPurchase(tx, purchase);
  });

  let checkoutUrl: string;
  try {
    checkoutUrl = await deps.coinflow.createCheckoutLink({
      purchaseId: purchase.id,
      userId: user.id,
      email: user.email,
      wallet: user.walletAddress,
      subtotalCents: cents,
    });
  } catch (e) {
    // Sin link no hay pago posible: la compra se borra para que no ocupe cupo.
    await deleteUnpaidPurchase(purchase.id).catch(() => undefined);
    if (e instanceof CoinflowHttpError) throw providerError(e);
    throw e;
  }
  await logEvent('purchases', { event: 'created', purchaseId: purchase.id, cents });
  return { purchase, checkoutUrl };
}

// ============================================================================ pago informado

/**
 * El navegador informa el `paymentId` que devolvió la pantalla de Coinflow. No se confía en él:
 * se busca el pago en Coinflow y tiene que ser de esta compra y por este monto.
 */
export async function bindPayment(user: SessionUser, id: string, paymentId: string, deps: PurchaseDeps) {
  const p = await getUserPurchase(user, id, deps, { advance: false });
  if (p.coinflowPaymentId === paymentId) return advancePurchase(id, deps);
  if (p.coinflowPaymentId) throw new PurchaseError('payment_mismatch', 'This purchase already has a payment', 409);

  const payment = await deps.coinflow.getPayment(paymentId);
  if (!payment || !paymentMatches(p, payment)) {
    throw new PurchaseError('payment_mismatch', 'The payment does not belong to this purchase', 409);
  }
  if (!(await bindPaymentId(id, paymentId, deps.now()))) {
    throw new PurchaseError('payment_mismatch', 'The payment does not belong to this purchase', 409);
  }
  return advancePurchase(id, deps);
}

function paymentMatches(p: Purchase, payment: CoinflowPayment) {
  return payment.purchaseId === p.id && payment.subtotalCents === Number(p.amount / 10_000n);
}

// ============================================================================ webhook

/** Compara la clave del header con la configurada, en tiempo constante. */
export function webhookAuthorized(header: string | null, key: string | null): boolean {
  if (!key || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WebhookResult = 'processed' | 'duplicate' | 'ignored' | 'invalid';

/** Procesa un webhook ya autenticado. Los repetidos (mismo pago y evento) se ignoran. */
export async function applyWebhook(body: unknown, deps: PurchaseDeps): Promise<WebhookResult> {
  const event = parseWebhook(body);
  if (!event) return 'invalid';

  const isNew = await recordWebhookEvent({
    dedupeKey: `${event.paymentId}:${event.eventType}`,
    eventType: event.eventType,
    paymentId: event.paymentId,
    purchaseId: event.purchaseId,
  });
  if (!isNew) return 'duplicate';

  let p = (await getPurchaseByPaymentId(event.paymentId)) ?? (event.purchaseId ? await getPurchase(event.purchaseId) : null);
  if (!p) {
    await logEvent('coinflow-webhook', { result: 'unknown_purchase', eventType: event.eventType, paymentId: event.paymentId });
    return 'ignored';
  }
  if (!p.coinflowPaymentId) {
    // El webhook trae el id de la compra en `webhookInfo`; el monto tiene que coincidir.
    // Si el webhook no trae el monto y es un cobro, se verifica el pago en Coinflow. Un rechazo o una
    // revisión no mueven plata; igual, nada se reenvía sin ver el monto exacto en la red.
    const amountOk =
      event.subtotalCents !== null
        ? event.subtotalCents === Number(p.amount / 10_000n)
        : stageFromWebhook(event.eventType) !== 'paid' ||
          (await deps.coinflow.getPayment(event.paymentId).then((pay) => !!pay && paymentMatches(p!, pay)));
    if (!amountOk) {
      await logEvent('coinflow-webhook', { result: 'amount_mismatch', purchaseId: p.id, paymentId: event.paymentId });
      return 'ignored';
    }
    await bindPaymentId(p.id, event.paymentId, deps.now());
    p = (await getPurchase(p.id))!;
  }
  if (p.coinflowPaymentId !== event.paymentId) return 'ignored';

  const stage = stageFromWebhook(event.eventType);
  await withPurchaseLock(p.id, async () => {
    const fresh = (await getPurchase(p!.id))!;
    await applyStage(fresh, stage, deps, {
      signature: event.signature,
      category: stage === 'failed' ? errorCategory(event.declineCode, event.declineDescription) : undefined,
    });
  });
  await logEvent('coinflow-webhook', { result: 'processed', eventType: event.eventType, purchaseId: p.id });
  await advancePurchase(p.id, deps);
  return 'processed';
}

// ============================================================================ avance

const TERMINAL: PurchaseStatus[] = ['deposited', 'failed', 'refunded', 'charged_back'];
const BEFORE_PAID: PurchaseStatus[] = ['created', 'processing', 'in_review'];

function withPurchaseLock<T>(id: string, fn: () => Promise<T>) {
  return withAdvisoryLock(`purchase:${id}`, fn);
}

/** Aplica lo que informó Coinflow (por webhook o consulta). Respeta el orden de los estados. */
async function applyStage(
  p: Purchase,
  stage: PaymentStage,
  deps: PurchaseDeps,
  extra: { signature?: string | null; category?: ErrorCategory },
) {
  const now = deps.now();
  switch (stage) {
    case 'processing':
      // "Autorizado" no pisa "en revisión": Coinflow informa AUTHORIZED también mientras revisa.
      if (p.status === 'created') await updatePurchase(p.id, { status: 'processing' }, now);
      return;
    case 'in_review':
      if (p.status === 'created' || p.status === 'processing') await updatePurchase(p.id, { status: 'in_review' }, now);
      return;
    case 'paid':
      if (BEFORE_PAID.includes(p.status)) await updatePurchase(p.id, { status: 'paid', paidAt: now }, now);
      // Solo se guarda si es un hash de transacción: en el webhook, `signature` puede ser un id interno
      // de Coinflow (ej. un UUID). El hash real lo da la API de pagos.
      if (isTxHash(extra.signature) && !isTxHash(p.settleTxHash) && !TERMINAL.includes(p.status)) await saveSettleHash(p.id, extra.signature, now);
      return;
    case 'failed':
      if (BEFORE_PAID.includes(p.status)) {
        const category = extra.category ?? 'card_declined';
        await updatePurchase(p.id, { status: 'failed', failureCategory: category, failureMessage: ERROR_MESSAGES[category] }, now);
      }
      return;
    case 'refunded':
    case 'charged_back':
      // Se registra y se muestra; el saldo del usuario no se toca (specs/001-add-funds/spec.md).
      if (p.status !== stage && p.status !== 'failed') await updatePurchase(p.id, { status: stage }, now);
      return;
    default:
      return;
  }
}

/** ¿Es un hash de transacción EVM (0x + 64 hex)? */
function isTxHash(v: string | null | undefined): v is string {
  return typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);
}

/** Guarda el hash de la liquidación. El índice único impide que dos compras usen la misma. */
async function saveSettleHash(id: string, hash: string, now: number) {
  try {
    await updatePurchase(id, { settleTxHash: hash }, now);
  } catch (e) {
    if ((e as { code?: string }).code !== '23505') throw e;
    await updatePurchase(id, { notice: 'Mismatch: this settlement was already used by another purchase' }, now);
  }
}

/**
 * Lleva la compra tan lejos como se pueda: consulta a Coinflow si hace falta (recupera webhooks
 * perdidos), valida el depósito en la tesorería, reenvía una sola vez y confirma el reenvío.
 * Nunca lanza por fallas de Coinflow o de la red: se reintenta en la próxima consulta.
 */
export async function advancePurchase(id: string, deps: PurchaseDeps): Promise<Purchase> {
  // Si otro pedido ya está avanzando esta compra, no se espera: se devuelve el estado actual.
  // Así las consultas frecuentes de la UI no se apilan ocupando conexiones del pool.
  const result = await withAdvisoryTryLock(`purchase:${id}`, () => advanceLocked(id, deps));
  if (result !== null) return result;
  const p = await getPurchase(id);
  if (!p) throw new PurchaseError('not_found', 'Purchase not found', 404);
  return p;
}

async function advanceLocked(id: string, deps: PurchaseDeps): Promise<Purchase> {
  let p = await getPurchase(id);
  if (!p) throw new PurchaseError('not_found', 'Purchase not found', 404);
  if (TERMINAL.includes(p.status)) return trackTerminalForward(p, deps);

  try {
    p = await syncWithCoinflow(p, deps);
    if (TERMINAL.includes(p.status)) return p;
    p = await settleAndForward(p, deps);
  } catch (e) {
    await logEvent('purchases', { event: 'advance_error', purchaseId: id, error: e instanceof Error ? e.message : String(e) });
    p = (await getPurchase(id))!;
  }
  return markDelayed(p, deps);
}

/** Reembolso o contracargo con un reenvío ya en camino: se sigue registrando si se confirmó. */
async function trackTerminalForward(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  if (p.forwardStatus !== 'pending' || !p.forwardTxHash || p.status === 'deposited') return p;
  try {
    const status = await deps.chain.txStatus(p.forwardTxHash as Hash);
    if (status === 'confirmed') return updatePurchase(p.id, { forwardStatus: 'confirmed' }, deps.now());
    if (status === 'reverted') return updatePurchase(p.id, { forwardStatus: 'failed' }, deps.now());
  } catch {
    // se reintenta en la próxima consulta
  }
  return p;
}

async function syncWithCoinflow(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  // Ya sabemos todo lo que necesitamos de Coinflow.
  if (isTxHash(p.settleTxHash) && !BEFORE_PAID.includes(p.status)) return p;
  // Un valor guardado que no es un hash (versiones anteriores lo tomaban del webhook) se descarta.
  if (p.settleTxHash && !isTxHash(p.settleTxHash)) p = await updatePurchase(p.id, { settleTxHash: null }, deps.now());

  let payment: CoinflowPayment | null = null;
  if (p.coinflowPaymentId) {
    payment = await deps.coinflow.getPayment(p.coinflowPaymentId);
  } else if (p.status === 'created' && shouldSearch(p, deps.now())) {
    // Sin webhook ni aviso del navegador: se busca entre los pagos recientes por el id de compra.
    // Mientras el link puede usarse, en cada consulta; después, cada 5 minutos hasta las 24 h.
    await updatePurchase(p.id, { coinflowCheckedAt: deps.now() }, deps.now());
    const recent = await deps.coinflow.listRecentPayments(26 * 60 * 60 * 1000);
    payment = recent.find((x) => paymentMatches(p, x)) ?? null;
    if (payment && !(await bindPaymentId(p.id, payment.paymentId, deps.now()))) payment = null;
  }
  if (!payment) return (await getPurchase(p.id))!;

  await applyStage((await getPurchase(p.id))!, stageFromPaymentStatus(payment.status), deps, { signature: payment.signature });
  return (await getPurchase(p.id))!;
}

function shouldSearch(p: Purchase, now: number) {
  const age = now - p.createdAt;
  if (age > 24 * 60 * 60 * 1000) return false;
  if (age < LINK_COUNTS_MS) return true;
  return !p.coinflowCheckedAt || now - p.coinflowCheckedAt >= SEARCH_EVERY_MS;
}

async function settleAndForward(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  const now = deps.now();
  const treasury = deps.chain.treasuryAddress();

  // 1) Reenvío en curso: confirmar contra la red.
  if (p.forwardStatus === 'pending' && p.forwardTxHash) {
    const status = await deps.chain.txStatus(p.forwardTxHash as Hash);
    if (status === 'confirmed') {
      await logEvent('purchases', { event: 'deposited', purchaseId: p.id });
      return updatePurchase(p.id, { status: 'deposited', forwardStatus: 'confirmed', depositedAt: now, notice: null }, now);
    }
    if (status === 'reverted') {
      return updatePurchase(p.id, { forwardStatus: 'failed', notice: 'The transfer to your wallet failed on the network. Retrying.' }, now);
    }
    if (status === 'not_found' && p.forwardStartedAt && now - p.forwardStartedAt > FORWARD_UNSEEN_AFTER_MS && !p.notice?.startsWith('Review')) {
      await logEvent('purchases', { event: 'forward_unseen', purchaseId: p.id, hash: p.forwardTxHash });
      return updatePurchase(p.id, { status: 'delayed', notice: 'Review: the transfer to your wallet is not visible on the network yet.' }, now);
    }
    return p;
  }
  // Reservado pero sin hash: el hash se guarda ANTES de transmitir y solo si el intento sigue siendo
  // el reservado (`saveForwardHash`). Pasado un rato, el intento anterior terminó sin transmitir
  // (se cayó o falló al guardar); si todavía siguiera vivo, al liberarlo ya no podrá guardar su hash
  // y por lo tanto no transmitirá. Se puede reintentar.
  if (p.forwardStatus === 'pending' && !p.forwardTxHash) {
    if (!p.forwardStartedAt || now - p.forwardStartedAt < UNHASHED_RELEASE_MS) return p;
    return updatePurchase(p.id, { forwardStatus: 'failed', notice: 'The transfer to your wallet did not start. Retrying.' }, now);
  }
  if (p.forwardStatus === 'pending' || p.forwardStatus === 'confirmed') return p;

  // 2) Pagado: ¿llegaron a la tesorería los USDC de esta compra?
  if (!['paid', 'forwarding', 'delayed'].includes(p.status) || !isTxHash(p.settleTxHash) || !p.paidAt) return p;
  if (isHeld(p)) return p; // diferencia registrada: no se reenvía nunca
  const check = await deps.chain.usdcTransferTo(p.settleTxHash as Hash, treasury);
  if (check.state !== 'confirmed' || check.confirmations < MIN_CONFIRMATIONS) return p;
  if (check.amount !== p.amount) {
    await logEvent('purchases', { event: 'settlement_mismatch', purchaseId: p.id, expected: p.amount.toString(), received: check.amount.toString() });
    return updatePurchase(p.id, { status: 'delayed', notice: `Mismatch: the treasury received ${fmtUsdc(check.amount)} USDC instead of ${fmtUsdc(p.amount)}` }, now);
  }

  // 3) Reenvío: se reserva con una sentencia condicional (uno solo por compra) y se envía.
  const claimed = await claimForward(p.id, now);
  if (!claimed) return (await getPurchase(p.id))!;
  const result = await deps.chain.sendUsdc(claimed.walletAddress as Address, claimed.amount, async (hash) => {
    // Si este intento ya no es el reservado, se lanza: `sendTreasuryTx` no transmite.
    if (!(await saveForwardHash(p.id, claimed.forwardAttempts, hash, deps.now()))) {
      throw new Error('Forward attempt superseded; not broadcasting');
    }
  });
  await logEvent('purchases', { event: 'forward', purchaseId: p.id, state: result.state, hash: result.hash, error: 'error' in result ? result.error : undefined });
  if (result.state === 'rejected' && (!result.hash || isCertainRejection(result.error))) {
    // Con certeza no salió nada: se puede reintentar.
    return updatePurchase(p.id, { forwardStatus: 'failed', notice: 'The transfer to your wallet could not be sent yet. Retrying.' }, deps.now());
  }
  // Transmitido, o sin certeza de que no salió: sigue `pending` con su hash y lo decide la red.
  return (await getPurchase(p.id))!;
}

/** What arrived doesn't match the purchase: it's never forwarded until a person reviews it. */
export const isHeld = (p: Purchase) => !!p.notice?.startsWith('Mismatch');

async function markDelayed(p: Purchase, deps: PurchaseDeps): Promise<Purchase> {
  const now = deps.now();
  if ((p.status === 'paid' || p.status === 'forwarding') && p.paidAt && now - p.paidAt > DELAY_AFTER_MS) {
    return updatePurchase(p.id, { status: 'delayed' }, now);
  }
  return p;
}

// ============================================================================ lectura

export async function getUserPurchase(user: SessionUser, id: string, deps: PurchaseDeps, opts = { advance: true }) {
  const p = await getPurchase(id);
  if (!p || p.userId !== user.id) throw new PurchaseError('not_found', 'Purchase not found', 404);
  return opts.advance ? advancePurchase(id, deps) : p;
}

/** Compras del usuario (sin las `created`). Antes se reconcilian las abiertas. */
export async function listUserPurchases(user: SessionUser, deps: PurchaseDeps, limit = 20) {
  for (const p of await openUserPurchases(user.id, deps.now())) {
    await advancePurchase(p.id, deps).catch(() => undefined);
  }
  return listStored(user.id, limit);
}

export { fmtUsd, fmtUsdc };
