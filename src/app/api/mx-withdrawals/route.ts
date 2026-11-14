import { startWithdrawal } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, jsonBody, requireMxUser, toPublic, userIp } from '@/server/mx-withdrawals/http';

/**
 * Inicia un retiro a México y devuelve el link de un solo uso al widget de Transak.
 * Body: { amountUsdc, idempotencyKey, details? }. Los datos se pasan a Transak y no se guardan.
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
