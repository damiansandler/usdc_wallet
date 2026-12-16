import { withdrawalDeps } from '@/server/co-withdrawals/deps';
import { listUserWithdrawals, startWithdrawal } from '@/server/co-withdrawals/flow';
import { handleError, requireWithdrawalUser, toPublic } from '@/server/co-withdrawals/http';
import { limitRequests } from '@/server/rate-limit';

/** The user's withdrawals (active ones are updated against the chain and the provider). */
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
 * Starts a withdrawal: validates, quotes and creates the payout. Returns the authorization to sign.
 * Body: { amountUsdc, keyValue, idempotencyKey }
 * Bre-B does not ask for recipient details: the key's registered holder is used.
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

    // It also returns the holder of the key.
    await limitRequests(user.id, 'lookup');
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
