import { cardDeps } from '@/server/cards/deps';
import { createCard } from '@/server/cards/flow';
import { bad, handleError, requireCardUser } from '@/server/cards/http';
import { jsonBody } from '@/server/http';

/** Creates the user's only card (repeating returns the same one). Body: { phone, nickname? } */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    const { phone, nickname } = await jsonBody(request);
    if (typeof phone !== 'string' || (nickname !== undefined && typeof nickname !== 'string')) return bad('phone is required');
    return Response.json({ state: await createCard(user, { phone, nickname: (nickname as string | undefined) ?? '' }, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}
