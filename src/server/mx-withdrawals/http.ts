import 'server-only';
import { isIP } from 'node:net';
import { AuthError, requireUser } from '@/server/auth';
import { handleError as baseHandleError } from '@/server/http';
import { ASSUMED_PAID_TESTNET, fmt, MxError, type MxUser } from './flow';
import type { MxWithdrawal } from './store';

/** Signed-in user who can withdraw (not admin: the admin account is the treasury). */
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

/** Public view for the owner: no wallets, deposit addresses, authorization or personal data. */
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
    // Completed by the testnet rule (Transak staging did not detect the payment).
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
 * IP of whoever is using the app (Transak ties the widget session to that IP). Behind Railway's proxy it comes
 * in `x-forwarded-for`. In local development there is no proxy: the browser and the server reach the internet
 * with the same public IP, so the server's is used.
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
