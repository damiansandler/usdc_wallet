import { transferDeps } from '@/server/transfers/deps';
import { transferLimits } from '@/server/transfers/flow';
import { handleError, requireTransferUser } from '@/server/transfers/http';

/** Límites vigentes y cupo restante del usuario en las últimas 24 h. */
export async function GET(request: Request) {
  try {
    const user = await requireTransferUser(request);
    return Response.json(await transferLimits(user, transferDeps()));
  } catch (e) {
    return handleError(e);
  }
}
