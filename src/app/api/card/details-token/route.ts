import { cardDeps } from '@/server/cards/deps';
import { detailsUrl } from '@/server/cards/flow';
import { handleError, requireCardUser } from '@/server/cards/http';

/** One-time link the browser opens to read the card details from Immersve. */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json({ url: await detailsUrl(user, cardDeps()) }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return handleError(e);
  }
}
