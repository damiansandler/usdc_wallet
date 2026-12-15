import { getUserMxWithdrawal } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, requireMxUser, toPublic } from '@/server/mx-withdrawals/http';

/** State of one of the user's withdrawals (refreshed against the chain and Transak). */
export async function GET(request: Request, ctx: RouteContext<'/api/mx-withdrawals/[id]'>) {
  try {
    const user = await requireMxUser(request);
    const { id } = await ctx.params;
    return Response.json({ withdrawal: toPublic(await getUserMxWithdrawal(user, id, mxWithdrawalDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
