import { cardDeps } from '@/server/cards/deps';
import { setFrozen } from '@/server/cards/flow';
import { bad, handleError, jsonBody, requireCardUser } from '@/server/cards/http';

/** Congela o descongela la tarjeta. Body: { frozen } */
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
