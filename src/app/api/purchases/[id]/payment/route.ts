import { purchaseDeps } from '@/server/purchases/deps';
import { bindPayment } from '@/server/purchases/flow';
import { handleError, requirePurchaseUser, toPublic } from '@/server/purchases/http';

/** The browser reports Coinflow's paymentId; it is verified against Coinflow. Body: { paymentId } */
export async function POST(request: Request, ctx: RouteContext<'/api/purchases/[id]/payment'>) {
  try {
    const user = await requirePurchaseUser(request);
    const { id } = await ctx.params;
    const body = ((await request.json().catch(() => null)) ?? {}) as { paymentId?: unknown };
    if (typeof body.paymentId !== 'string' || !body.paymentId.trim() || body.paymentId.length > 200) {
      return Response.json({ error: 'paymentId is required' }, { status: 400 });
    }
    return Response.json({ purchase: toPublic(await bindPayment(user, id, body.paymentId.trim(), purchaseDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
