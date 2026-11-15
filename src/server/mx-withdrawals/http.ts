import 'server-only';
import { isIP } from 'node:net';
import { AuthError, requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { ASSUMED_PAID_TESTNET, fmt, MxError, type MxUser } from './flow';
import type { MxWithdrawal } from './store';

/** Usuario logueado que puede retirar (no admin: la cuenta admin es la tesorería). */
export async function requireMxUser(request: Request): Promise<MxUser> {
  const user = await requireUser(request);
  if (user.isAdmin) throw new AuthError(403, 'The treasury account cannot withdraw');
  if (!user.walletAddress) throw new MxError('invalid_request', 'Your Privy wallet is not ready yet', 409);
  return { id: user.id, email: user.email, walletAddress: user.walletAddress };
}

export function handleError(e: unknown): Response {
  if (e instanceof MxError) return Response.json({ error: e.message, code: e.code, ...e.details }, { status: e.httpStatus });
  return baseHandleError(e);
}

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

const mxn = (cents: bigint | null) => (cents === null ? null : `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`);

/** Vista pública para el dueño: sin wallets, direcciones de depósito, autorización ni datos personales. */
export function toPublic(w: MxWithdrawal) {
  const amountUsdc = fmt(w.amount);
  return {
    id: w.id,
    status: w.status,
    amountUsdc,
    quote: w.quoteReceiveCents !== null ? { amountUsdc, rateMxn: w.quoteRate, feeMxn: mxn(w.quoteFeeCents), receiveMxn: mxn(w.quoteReceiveCents) } : null,
    final: w.finalReceiveCents !== null ? { amountUsdc, rateMxn: w.finalRate, feeMxn: mxn(w.finalFeeCents), receiveMxn: mxn(w.finalReceiveCents) } : null,
    transakOrderId: w.transakOrderId,
    cardLast4: w.cardLast4,
    depositTxHash: w.depositTxHash,
    bridgeTxHash: w.bridgeTxHash,
    failureReason: w.failureReason,
    cancelReason: w.cancelReason,
    notice: w.notice,
    // Completado por la regla de testnet (Transak staging no detectó el pago).
    testnetAssumed: w.providerStatus === ASSUMED_PAID_TESTNET,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
    completedAt: w.completedAt,
  };
}

export const quoteToPublic = (q: { amountUnits: bigint; rateMxn: string; feeCents: bigint; receiveCents: bigint }) => ({
  amountUsdc: fmt(q.amountUnits),
  rateMxn: q.rateMxn,
  feeMxn: mxn(q.feeCents),
  receiveMxn: mxn(q.receiveCents),
});

let publicIp: Promise<string | null> | null = null;

/**
 * IP de quien usa la app (Transak ata la sesión del widget a esa IP). Detrás del proxy de Railway viene
 * en `x-forwarded-for`. En desarrollo local no hay proxy: el navegador y el servidor salen a internet
 * con la misma IP pública, así que se usa la del servidor.
 */
export async function userIp(request: Request): Promise<string> {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip')?.trim() || '';
  if (isIP(forwarded) && !isPrivate(forwarded)) return forwarded;
  publicIp ??= fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000) })
    .then((r) => r.text())
    .then((t) => (isIP(t.trim()) ? t.trim() : null))
    .catch(() => null);
  const ip = await publicIp;
  if (!ip) {
    publicIp = null;
    throw new MxError('unavailable', 'Withdrawals are temporarily unavailable. Try again in a few minutes.', 503);
  }
  return ip;
}

function isPrivate(ip: string) {
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc|fd|fe80)/i.test(ip);
}
