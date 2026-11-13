import { purchaseDeps } from '@/server/purchases/deps';
import { getUserPurchase } from '@/server/purchases/flow';
import { handleError, requirePurchaseUser, toPublic } from '@/server/purchases/http';

/** Estado de una compra (se reconcilia contra Coinflow y la red). */
export async function GET(request: Request, ctx: RouteContext<'/api/purchases/[id]'>) {
  try {
    const user = await requirePurchaseUser(request);
    const { id } = await ctx.params;
    return Response.json({ purchase: toPublic(await getUserPurchase(user, id, purchaseDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
