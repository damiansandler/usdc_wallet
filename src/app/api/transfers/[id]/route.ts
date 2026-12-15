import { transferDeps } from '@/server/transfers/deps';
import { getSenderTransfer } from '@/server/transfers/flow';
import { handleError, requireTransferUser, toPublic } from '@/server/transfers/http';

/** Estado de un envío del usuario (se actualiza contra la red). */
export async function GET(request: Request, ctx: RouteContext<'/api/transfers/[id]'>) {
  try {
    const user = await requireTransferUser(request);
    const { id } = await ctx.params;
    return Response.json({ transfer: toPublic(await getSenderTransfer(user, id, transferDeps()), user) });
  } catch (e) {
    return handleError(e);
  }
}
