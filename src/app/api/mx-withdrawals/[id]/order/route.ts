import { attachOrder } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, jsonBody, requireMxUser, toPublic } from '@/server/mx-withdrawals/http';

/**
 * El navegador avisa qué orden confirmó el usuario en Transak. Body: { orderId }. El servidor la lee
 * de Transak, la verifica y devuelve la autorización a firmar (el destino sale de la orden).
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
