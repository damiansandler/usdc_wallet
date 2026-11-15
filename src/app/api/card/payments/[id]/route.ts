import { cardDeps } from '@/server/cards/deps';
import { handleError, requireCardUser, toPublicPayment } from '@/server/cards/http';
import { getCardPayment } from '@/server/cards/payments';

/** Un pago de prueba del usuario, actualizado contra la red. */
export async function GET(request: Request, ctx: RouteContext<'/api/card/payments/[id]'>) {
  try {
    const user = await requireCardUser(request);
    const { id } = await ctx.params;
    return Response.json({ payment: toPublicPayment(await getCardPayment(user, id, cardDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
