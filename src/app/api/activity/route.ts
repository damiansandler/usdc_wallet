import { activityFor } from '@/server/activity';
import { requireUser } from '@/server/auth';
import { handleError } from '@/server/http';

/** Últimos movimientos de la wallet (deposits y transfers). Query: ?limit=3 */
export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    const limit = Math.min(Math.max(Number(new URL(request.url).searchParams.get('limit')) || 3, 1), 50);
    return Response.json({ items: await activityFor(user, limit) });
  } catch (e) {
    return handleError(e);
  }
}
