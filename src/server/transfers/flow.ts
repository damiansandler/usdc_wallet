import 'server-only';
import { randomUUID } from 'node:crypto';
import { formatUnits, type Address, type Hash, type Hex } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { withAdvisoryLock, withTransaction } from '@/server/db';
import { toScaled } from '@/server/offramp/amounts';
import type { SendResult } from '@/server/treasury';
import { isValidAuthorizationSignature, newAuthorization, typedDataFor, type TransferAuthorization } from '@/server/withdrawals/deposit';
import { listWithdrawals } from '@/server/withdrawals/store';
import {
  findByIdempotencyKey,
  getTransfer,
  insertTransfer,
  listForUser,
  pendingOfSender,
  pendingTransfers,
  releaseTimeFor,
  senderUsage,
  sentWithHash,
  transition,
  type Transfer,
} from './store';

/**
 * Envío de USDC entre usuarios de la app (specs/002-send-usdc/spec.md, Send → USDC).
 * El usuario firma una autorización EIP-3009 que arma el servidor (desde su wallet, hacia la wallet
 * de Privy del destinatario, por el monto exacto) y la tesorería la envía pagando el gas.
 */

export class TransferError extends Error {
  constructor(
    public readonly code:
      | 'invalid_email'
      | 'wallet_address_not_accepted'
      | 'recipient_not_found'
      | 'recipient_self'
      | 'recipient_cannot_receive'
      | 'invalid_amount'
      | 'below_minimum'
      | 'insufficient_balance'
      | 'daily_limit'
      | 'idempotency_conflict'
      | 'not_found'
      | 'authorization_expired'
      | 'invalid_signature'
      | 'invalid_request'
      | 'balance_unavailable',
    message: string,
    public readonly httpStatus = 400,
    public readonly details?: Record<string, string | number | null>,
  ) {
    super(message);
  }
}

/** Usuario registrado según el directorio (Privy), buscado siempre desde el servidor. */
export type DirectoryUser = { id: string; email: string; walletAddress: Address | null; isAdmin: boolean };

export type TransferDeps = {
  directory: { findByEmail(email: string): Promise<DirectoryUser | null> };
  chain: {
    usdcBalanceOf(address: Address): Promise<bigint>;
    submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult>;
    txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'>;
    /** true si el contrato de USDC ya consumió la autorización (nonce usado). */
    authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean>;
  };
  /** Unidades on-chain (6 decimales). Se leen en cada pedido para que un cambio de variable aplique sin reiniciar código. */
  limits: () => { min: bigint; maxPerDay: bigint };
  authorizationTtlSeconds: number;
  now: () => number;
};

export type Sender = { id: string; email: string | null; walletAddress: Address };

export type LookupStatus = 'found' | 'not_found' | 'self' | 'cannot_receive';

// Un envío que no aparece en la red se da por descartado recién cuando su autorización venció (más
// un margen por relojes y bloques) y el contrato confirma que el nonce no se usó: antes de eso todavía
// podría minarse, y marcarlo fallido habilitaría un segundo envío (pago doble).
const DROP_MARGIN_MS = 2 * 60 * 1000;
// No se transmite una autorización a punto de vencer: se revertiría y la tesorería pagaría el gas.
const MIN_VALIDITY_MS = 60 * 1000;
// Errores de validación del nodo: la transacción no entró a ningún mempool (otro nodo la rechazaría igual).
const DETERMINISTIC_REJECTION = /insufficient funds|intrinsic gas|exceeds block gas limit|execution reverted|invalid signature|invalid sender/i;

const NETWORK_REJECTED = 'The network rejected the transfer.';
const EXPIRED = 'The authorization expired before it was signed.';

export const fmtUsdc = (units: bigint) => formatUnits(units, USDC_DECIMALS);

// --------------------------------------------------------------------------- destinatario

export function normalizeEmail(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, '').toLowerCase();
}

/** Valida el email y lo busca en el directorio. No revela la wallet del destinatario. */
export async function lookupRecipient(sender: Sender, rawEmail: string, deps: TransferDeps): Promise<{ status: LookupStatus; email: string }> {
  const { status, email } = await resolveRecipient(sender, rawEmail, deps);
  return { status, email };
}

async function resolveRecipient(sender: Sender, rawEmail: string, deps: TransferDeps) {
  const email = normalizeEmail(rawEmail);
  // Solo se envía a personas registradas: una dirección pegada no se acepta ni se intenta resolver.
  if (/^0x[0-9a-f]{40}$/i.test(email)) {
    throw new TransferError('wallet_address_not_accepted', "Wallet addresses aren't accepted. Enter the recipient's email.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TransferError('invalid_email', 'Enter a valid email');
  if (sender.email && email === sender.email.toLowerCase()) return { status: 'self' as const, email, user: null };

  const user = await deps.directory.findByEmail(email);
  // Sin wallet no hay a dónde enviar: para el emisor es lo mismo que no tener cuenta.
  if (!user || !user.walletAddress) return { status: 'not_found' as const, email, user: null };
  if (user.id === sender.id) return { status: 'self' as const, email, user: null };
  // La cuenta admin es la tesorería: no recibe envíos de usuarios.
  if (user.isAdmin) return { status: 'cannot_receive' as const, email, user: null };
  return { status: 'found' as const, email, user: user as DirectoryUser & { walletAddress: Address } };
}

// --------------------------------------------------------------------------- inicio

/**
 * Valida monto, destinatario, saldo y límite diario, reserva el envío y devuelve la autorización a firmar.
 * La misma `idempotencyKey` devuelve el mismo envío (doble toque, reintento de red).
 */
export async function startTransfer(
  sender: Sender,
  input: { email: string; amountUsdc: string; idempotencyKey: string },
  deps: TransferDeps,
) {
  const amount = parseAmount(input.amountUsdc);
  const key = String(input.idempotencyKey ?? '').trim();
  if (!key || key.length > 100) throw new TransferError('invalid_request', 'idempotencyKey is required');

  // Un reintento con la misma clave devuelve el envío ya creado, aunque desde entonces haya
  // cambiado el saldo, el mínimo o no responda Privy.
  const previous = await withTransaction((tx) => findByIdempotencyKey(tx, sender.id, key));
  if (previous) return { transfer: sameRequest(previous, amount, input.email), typedData: typedDataFor(previous.authorization) };

  const { min, maxPerDay } = deps.limits();
  if (amount < min) throw new TransferError('below_minimum', `The minimum is ${fmtUsdc(min)} USDC`);

  const r = await resolveRecipient(sender, input.email, deps);
  if (r.status === 'not_found') throw new TransferError('recipient_not_found', 'No USDC Wallet account with this email', 422);
  if (r.status === 'self') throw new TransferError('recipient_self', "That's your own email. Enter someone else's.", 422);
  if (r.status === 'cannot_receive') throw new TransferError('recipient_cannot_receive', "This account can't receive transfers.", 422);
  const recipient = r.user!;

  const balance = await deps.chain.usdcBalanceOf(sender.walletAddress);
  if (balance < amount) throw new TransferError('insufficient_balance', 'More than your balance', 422, { balanceUsdc: fmtUsdc(balance) });

  const transfer = await withTransaction(async (tx) => {
    // Chequeo de límite y reserva juntos, con un lock por emisor (como el faucet): dos pedidos
    // simultáneos, incluso en instancias distintas, no pueden superar el máximo.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`transfer-start:${sender.id}`]);

    const existing = await findByIdempotencyKey(tx, sender.id, key);
    if (existing) return sameRequest(existing, amount, r.email);

    const now = deps.now();
    const usage = await senderUsage(tx, sender.id, now);
    const { used } = usage;
    if (used + amount > maxPerDay) {
      const remaining = maxPerDay > used ? maxPerDay - used : 0n;
      const retryAt = releaseTimeFor(usage, amount, maxPerDay);
      throw new TransferError(
        'daily_limit',
        remaining > 0n ? `You can send up to ${fmtUsdc(remaining)} USDC more today` : `You reached the daily limit of ${fmtUsdc(maxPerDay)} USDC`,
        429,
        { remainingUsdc: fmtUsdc(remaining), retryAt },
      );
    }

    const authorization = newAuthorization({
      from: sender.walletAddress,
      to: recipient.walletAddress,
      valueUnits: amount,
      ttlSeconds: deps.authorizationTtlSeconds,
      nowMs: now,
    });
    const t: Transfer = {
      id: randomUUID(),
      senderId: sender.id,
      senderEmail: sender.email,
      senderWallet: sender.walletAddress,
      recipientId: recipient.id,
      recipientEmail: r.email,
      recipientWallet: recipient.walletAddress,
      amount,
      status: 'created',
      idempotencyKey: key,
      authorization,
      expiresAt: Number(authorization.validBefore) * 1000,
      txHash: null,
      submittedAt: null,
      failureReason: null,
      createdAt: now,
      updatedAt: now,
    };
    await insertTransfer(tx, t);
    return t;
  });

  return { transfer, typedData: typedDataFor(transfer.authorization) };
}

// --------------------------------------------------------------------------- firma y envío

/**
 * Recibe la firma, la verifica y la tesorería transmite el envío. Repetir el pedido no transmite
 * dos veces: un envío que ya no está `created` se devuelve tal cual (actualizado contra la red).
 */
export async function submitTransfer(sender: Sender, id: string, signature: Hex, deps: TransferDeps): Promise<Transfer> {
  // Lock por emisor: serializa sus envíos para que el chequeo de saldo vea los pendientes anteriores.
  return withAdvisoryLock(`transfer-submit:${sender.id}`, async () => {
    const t = await getTransfer(id);
    if (!t || t.senderId !== sender.id) throw new TransferError('not_found', 'Transfer not found', 404);
    if (t.status !== 'created') return advance(t, deps);

    if (t.expiresAt - MIN_VALIDITY_MS <= deps.now()) {
      await transition(t.id, 'created', { status: 'failed', failureReason: EXPIRED }, deps.now());
      throw new TransferError('authorization_expired', 'The authorization expired. Start a new transfer.', 410);
    }
    if (!(await isValidAuthorizationSignature(t.authorization, signature))) {
      throw new TransferError('invalid_signature', 'The signature does not match your wallet');
    }

    // El saldo on-chain todavía no refleja los envíos en vuelo: se descuentan para no transmitir
    // algo que el contrato va a rechazar (y que la tesorería pagaría en gas).
    const inFlight = await Promise.all((await pendingOfSender(sender.id)).map((p) => advance(p, deps)));
    const reserved = inFlight.filter((p) => p.status === 'pending').reduce((sum, p) => sum + p.amount, 0n);
    let balance: bigint;
    try {
      balance = await deps.chain.usdcBalanceOf(sender.walletAddress);
    } catch {
      balance = -1n; // sin poder leer el saldo no se transmite
    }
    if (balance < 0n) throw new TransferError('balance_unavailable', 'Could not check your balance. Try again.', 503);
    if (balance - reserved < t.amount) {
      return (await transition(t.id, 'created', { status: 'failed', failureReason: 'Not enough balance' }, deps.now())) ?? (await getTransfer(t.id))!;
    }

    let result: SendResult;
    try {
      result = await deps.chain.submitAuthorization(t.authorization, signature, async (hash) => {
        // El hash se guarda ANTES de transmitir. Si el envío cambió de estado mientras tanto, se aborta.
        const saved = await transition(t.id, 'created', { status: 'pending', txHash: hash, submittedAt: deps.now() }, deps.now());
        if (!saved) throw new Error(`Transfer ${t.id} is no longer awaiting signature`);
      });
    } catch (e) {
      const current = (await getTransfer(t.id))!;
      if (current.status !== 'created') return current;
      throw e;
    }

    if (result.state === 'rejected') {
      const reason = rejectionReason(result.error);
      if (!result.hash) {
        // Falló al preparar la transacción (estimar gas, nonce): nunca se firmó ni salió.
        const failed = await transition(t.id, 'created', { status: 'failed', failureReason: reason }, deps.now());
        return failed ?? (await getTransfer(t.id))!;
      }
      if (DETERMINISTIC_REJECTION.test(result.error)) {
        // El nodo la rechazó al validarla: no entró a la red. Se conserva el hash como rastro.
        const failed = await transition(t.id, 'pending', { status: 'failed', failureReason: reason }, deps.now());
        return failed ?? (await getTransfer(t.id))!;
      }
      // Rechazo de otro tipo: no hay certeza de que no haya salido; queda pendiente y decide la red.
    }
    // broadcast o unknown: queda pendiente y se decide contra la red, nunca por timeout.
    return advance((await getTransfer(t.id))!, deps);
  });
}

// --------------------------------------------------------------------------- avance

/** Actualiza un envío contra la red. Idempotente; nunca lo marca fallido por una demora. */
export async function advanceTransfer(id: string, deps: TransferDeps): Promise<Transfer> {
  const t = await getTransfer(id);
  if (!t) throw new TransferError('not_found', 'Transfer not found', 404);
  return advance(t, deps);
}

async function advance(t: Transfer, deps: TransferDeps): Promise<Transfer> {
  const now = deps.now();
  if (t.status === 'created' && t.expiresAt <= now) {
    return (await transition(t.id, 'created', { status: 'failed', failureReason: EXPIRED }, now)) ?? (await getTransfer(t.id))!;
  }
  if (t.status !== 'pending' || !t.txHash) return t;

  let state: Awaited<ReturnType<TransferDeps['chain']['txStatus']>>;
  try {
    state = await deps.chain.txStatus(t.txHash as Hash);
  } catch {
    return t; // RPC caído: se reintenta en la próxima consulta
  }
  let next: Transfer | null = null;
  if (state === 'confirmed') next = await transition(t.id, 'pending', { status: 'confirmed' }, now);
  else if (state === 'reverted') next = await transition(t.id, 'pending', { status: 'failed', failureReason: NETWORK_REJECTED }, now);
  else if (state === 'not_found' && now > t.expiresAt + DROP_MARGIN_MS) {
    let used: boolean;
    try {
      used = await deps.chain.authorizationUsed(t.authorization.from, t.authorization.nonce);
    } catch {
      return t; // sin poder confirmarlo, sigue pendiente
    }
    // Nonce usado: la autorización (destino y monto fijos) ya movió los fondos.
    next = used
      ? await transition(t.id, 'pending', { status: 'confirmed' }, now)
      : await transition(t.id, 'pending', { status: 'failed', failureReason: 'The transfer was dropped by the network.' }, now);
  } else return t;
  return next ?? (await getTransfer(t.id))!;
}

// --------------------------------------------------------------------------- consultas

/** Verifica contra la red los envíos pendientes (de un usuario o de todos). Nunca lanza. */
export async function reconcileTransfers(userId: string | null, deps: TransferDeps): Promise<void> {
  try {
    const pending = await pendingTransfers(userId);
    await Promise.all(pending.map((t) => advance(t, deps).catch(() => t)));
  } catch {
    // base o RPC caídos: se reintenta en la próxima consulta
  }
}

/** Un envío del emisor, actualizado contra la red. */
export async function getSenderTransfer(sender: Sender, id: string, deps: TransferDeps): Promise<Transfer> {
  const t = await getTransfer(id);
  if (!t || t.senderId !== sender.id) throw new TransferError('not_found', 'Transfer not found', 404);
  return advance(t, deps);
}

/** Envíos donde el usuario es emisor o destinatario; los que siguen en curso se actualizan. */
export async function listUserTransfers(userId: string, deps: TransferDeps, limit = 20): Promise<Transfer[]> {
  const list = await listForUser(userId, limit);
  return Promise.all(list.map((t) => (t.status === 'created' || t.status === 'pending' ? advance(t, deps) : t)));
}

/** Límites vigentes y cuánto le queda al usuario en las últimas 24 h. */
export async function transferLimits(sender: Sender, deps: TransferDeps) {
  const { min, maxPerDay } = deps.limits();
  const now = deps.now();
  const usage = await withTransaction((tx) => senderUsage(tx, sender.id, now));
  const remaining = maxPerDay > usage.used ? maxPerDay - usage.used : 0n;
  return {
    minUsdc: fmtUsdc(min),
    maxPerDayUsdc: fmtUsdc(maxPerDay),
    usedUsdc: fmtUsdc(usage.used),
    remainingUsdc: fmtUsdc(remaining),
    // Cuándo se libera cupo para al menos el mínimo (null si ya alcanza).
    retryAt: releaseTimeFor(usage, min, maxPerDay),
  };
}

export type RecentRecipient =
  | { kind: 'usdc'; email: string; lastAmountUsdc: string; lastAt: number }
  | { kind: 'bre-b'; keyValue: string; holderName: string | null; lastAmountUsdc: string; lastAt: number };

/** Últimos destinatarios del usuario (USDC y Bre-B), sin repetir, del más nuevo al más viejo. */
export async function recentRecipients(userId: string, limit = 5): Promise<RecentRecipient[]> {
  const [transfers, withdrawals] = await Promise.all([sentWithHash(userId, 30), listWithdrawals(userId, 30)]);
  const all: RecentRecipient[] = [
    ...transfers.map((t) => ({ kind: 'usdc' as const, email: t.recipientEmail, lastAmountUsdc: fmtUsdc(t.amount), lastAt: t.createdAt })),
    ...withdrawals
      // Solo los que salieron de la wallet: un retiro sin depósito no tuvo destinatario real.
      .filter((w) => w.depositTxHash)
      .map((w) => ({ kind: 'bre-b' as const, keyValue: w.keyValue, holderName: w.holderName, lastAmountUsdc: w.amountUsdc, lastAt: w.createdAt })),
  ].sort((a, b) => b.lastAt - a.lastAt);

  const seen = new Set<string>();
  const out: RecentRecipient[] = [];
  for (const r of all) {
    const key = r.kind === 'usdc' ? `usdc:${r.email}` : `bre-b:${r.keyValue.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.length === limit) break;
  }
  return out;
}

// --------------------------------------------------------------------------- helpers

/** Un reintento con la misma clave tiene que ser el mismo pedido (monto y destinatario). */
function sameRequest(existing: Transfer, amount: bigint, rawEmail: string): Transfer {
  if (existing.amount !== amount || existing.recipientEmail !== normalizeEmail(rawEmail)) {
    throw new TransferError('idempotency_conflict', 'This transfer was already started with different details', 409);
  }
  return existing;
}

function rejectionReason(error: string): string {
  // Sin POL para el gas (u otro problema de la tesorería): no es culpa del usuario.
  if (/insufficient funds/i.test(error)) return 'Transfers are temporarily unavailable.';
  return NETWORK_REJECTED;
}

/** Monto positivo con hasta 2 decimales, en unidades on-chain. */
function parseAmount(raw: string): bigint {
  let cents: bigint;
  try {
    cents = toScaled(String(raw ?? '').trim(), 2, 'reject');
  } catch {
    throw new TransferError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  }
  if (cents <= 0n) throw new TransferError('invalid_amount', 'Enter a positive amount with at most 2 decimals');
  return cents * 10n ** BigInt(USDC_DECIMALS - 2);
}
