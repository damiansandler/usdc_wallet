import { startWithdrawal } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, requireMxUser, toPublic, userIp } from '@/server/mx-withdrawals/http';
import { jsonBody } from '@/server/http';

/**
 * Starts a Mexico withdrawal and returns the one-time link to the Transak widget.
 * Body: { amountUsdc, idempotencyKey, details? }. The details are passed to Transak and not stored.
 */
export async function POST(request: Request) {
  try {
    const user = await requireMxUser(request);
    const body = await jsonBody(request);
    if (typeof body.amountUsdc !== 'string' || typeof body.idempotencyKey !== 'string') {
      return Response.json({ error: 'amountUsdc and idempotencyKey are required', code: 'invalid_request' }, { status: 400 });
    }
    const { withdrawal, widgetUrl } = await startWithdrawal(
      user,
      { amountUsdc: body.amountUsdc, idempotencyKey: body.idempotencyKey, details: body.details, userIp: await userIp(request) },
      mxWithdrawalDeps(),
    );
    return Response.json({ withdrawal: toPublic(withdrawal), widgetUrl }, { status: 201 });
  } catch (e) {
    return handleError(e);
  }
}
