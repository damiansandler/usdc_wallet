import { withdrawalDeps } from '@/server/withdrawals/deps';
import { listUserWithdrawals, startWithdrawal } from '@/server/withdrawals/flow';
import { handleError, requireWithdrawalUser, toPublic } from '@/server/withdrawals/http';

/** Retiros del usuario (los activos se actualizan contra la red y el proveedor). */
export async function GET(request: Request) {
  try {
    const user = await requireWithdrawalUser(request);
    const list = await listUserWithdrawals(user, await withdrawalDeps());
    return Response.json({ withdrawals: list.map((w) => toPublic(w, user)) });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * Inicia un retiro: valida, cotiza y crea el payout. Devuelve la autorización a firmar.
 * Body: { amountUsdc, keyValue, idempotencyKey }
 * Bre-B no pide datos del destinatario: se usa el titular registrado de la llave.
 */
export async function POST(request: Request) {
  try {
    const user = await requireWithdrawalUser(request);
    const body = ((await request.json().catch(() => null)) ?? {}) as { amountUsdc?: unknown; keyValue?: unknown; idempotencyKey?: unknown };
    if (typeof body.amountUsdc !== 'string' || typeof body.keyValue !== 'string' || !body.keyValue.trim()) {
      return Response.json({ error: 'amountUsdc and keyValue are required' }, { status: 400 });
    }

    if (typeof body.idempotencyKey !== 'string' || !body.idempotencyKey.trim()) {
      return Response.json({ error: 'idempotencyKey is required', code: 'invalid_request' }, { status: 400 });
    }

    const { withdrawal, typedData } = await startWithdrawal(
      user,
      { amountUsdc: body.amountUsdc, keyValue: body.keyValue, idempotencyKey: body.idempotencyKey },
      await withdrawalDeps(),
    );
    return Response.json({ withdrawal: toPublic(withdrawal, user), typedData }, { status: 201 });
  } catch (e) {
    return handleError(e);
  }
}
