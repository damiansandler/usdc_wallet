import { cardDeps } from '@/server/cards/deps';
import { setFrozen } from '@/server/cards/flow';
import { bad, handleError, requireCardUser } from '@/server/cards/http';
import { jsonBody } from '@/server/http';

/** Freezes or unfreezes the card. Body: { frozen } */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    const { frozen } = await jsonBody(request);
    if (typeof frozen !== 'boolean') return bad('frozen must be true or false');
    return Response.json({ state: await setFrozen(user, frozen, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}
