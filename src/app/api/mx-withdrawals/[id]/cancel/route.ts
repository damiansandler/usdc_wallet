import { cancelWithdrawal } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, requireMxUser, toPublic } from '@/server/mx-withdrawals/http';
import { jsonBody } from '@/server/http';

/** Cancels before any money moves. Body: { reason: 'closed' | 'not_signed' } */
export async function POST(request: Request, ctx: RouteContext<'/api/mx-withdrawals/[id]/cancel'>) {
  try {
    const user = await requireMxUser(request);
    const { id } = await ctx.params;
    const { reason = 'closed' } = await jsonBody(request);
    if (reason !== 'closed' && reason !== 'not_signed') return Response.json({ error: 'reason must be closed or not_signed', code: 'invalid_request' }, { status: 400 });
    return Response.json({ withdrawal: toPublic(await cancelWithdrawal(user, id, reason, mxWithdrawalDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
