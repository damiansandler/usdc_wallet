import { attachOrder } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, requireMxUser, toPublic } from '@/server/mx-withdrawals/http';
import { jsonBody } from '@/server/http';

/**
 * The browser reports which order the user confirmed in Transak. Body: { orderId }. The server reads it
 * from Transak, verifies it and returns the authorization to sign (the destination comes from the order).
 */
export async function POST(request: Request, ctx: RouteContext<'/api/mx-withdrawals/[id]/order'>) {
  try {
    const user = await requireMxUser(request);
    const { id } = await ctx.params;
    const { orderId } = await jsonBody(request);
    if (typeof orderId !== 'string' || !orderId.trim()) return Response.json({ error: 'orderId is required', code: 'invalid_request' }, { status: 400 });
    const { withdrawal, typedData } = await attachOrder(user, id, orderId, mxWithdrawalDeps());
    return Response.json({ withdrawal: toPublic(withdrawal), typedData });
  } catch (e) {
    return handleError(e);
  }
}
