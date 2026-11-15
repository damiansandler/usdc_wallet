import { cardDeps } from '@/server/cards/deps';
import { handleError, requireCardUser, toPublicPayment } from '@/server/cards/http';
import { refundPayment } from '@/server/cards/payments';

/** Devuelve un pago de prueba cobrado (una sola vez). */
export async function POST(request: Request, ctx: RouteContext<'/api/card/payments/[id]/refund'>) {
  try {
    const user = await requireCardUser(request);
    const { id } = await ctx.params;
    return Response.json({ payment: toPublicPayment(await refundPayment(user, id, cardDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
