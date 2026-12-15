import { withdrawalDeps } from '@/server/withdrawals/deps';
import { getUserWithdrawal } from '@/server/withdrawals/flow';
import { handleError, requireWithdrawalUser, toPublic } from '@/server/withdrawals/http';

/** Estado de un retiro (se avanza contra la red y el proveedor en cada consulta). */
export async function GET(request: Request, ctx: RouteContext<'/api/withdrawals/[id]'>) {
  try {
    const user = await requireWithdrawalUser(request);
    const { id } = await ctx.params;
    return Response.json({ withdrawal: toPublic(await getUserWithdrawal(user, id, await withdrawalDeps()), user) });
  } catch (e) {
    return handleError(e);
  }
}
