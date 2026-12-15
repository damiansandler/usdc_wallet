import { withdrawalDeps } from '@/server/co-withdrawals/deps';
import { getUserWithdrawal } from '@/server/co-withdrawals/flow';
import { handleError, requireWithdrawalUser, toPublic } from '@/server/co-withdrawals/http';

/** Withdrawal status (advanced against the chain and the provider on every request). */
export async function GET(request: Request, ctx: RouteContext<'/api/withdrawals/[id]'>) {
  try {
    const user = await requireWithdrawalUser(request);
    const { id } = await ctx.params;
    return Response.json({ withdrawal: toPublic(await getUserWithdrawal(user, id, await withdrawalDeps()), user) });
  } catch (e) {
    return handleError(e);
  }
}
