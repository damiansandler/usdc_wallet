import { transferDeps } from '@/server/transfers/deps';
import { transferLimits } from '@/server/transfers/flow';
import { handleError, requireTransferUser } from '@/server/transfers/http';

/** Current limits and the user's remaining allowance in the last 24 h. */
export async function GET(request: Request) {
  try {
    const user = await requireTransferUser(request);
    return Response.json(await transferLimits(user, transferDeps()));
  } catch (e) {
    return handleError(e);
  }
}
